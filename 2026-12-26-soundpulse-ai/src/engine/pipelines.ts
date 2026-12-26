import { FFT, hannWindow } from "./fft";
import {
  FFT_SIZE, HOP, SAMPLE_RATE as SR, EVENT_CLASSES,
  type DetectedEvent, type EventClass, type Features, type HopResult,
} from "./types";

const BINS = FFT_SIZE / 2 + 1;
const BIN_HZ = SR / FFT_SIZE;
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

const binOf = (hz: number) => Math.max(0, Math.min(BINS - 1, Math.round(hz / BIN_HZ)));

export interface SoundPulseOptions {
  onsetRatio?: number; // flux must exceed onsetRatio × median flux
  onsetAbs?: number;
  minRmsDb?: number;
}

/**
 * SoundPulse AI — 4-stage real-time acoustic event detector.
 * Stage 1: pre-emphasis + 512-pt FFT + spectral-flux onset detection
 * Stage 2: multi-band spectral & temporal features
 * Stage 3: multi-class scoring + hysteresis state machine
 * Stage 4: refractory debouncer + false-alarm gate
 */
export class SoundPulseDetector {
  private fft = new FFT(FFT_SIZE);
  private win = hannWindow(FFT_SIZE);
  private re = new Float64Array(FFT_SIZE);
  private im = new Float64Array(FFT_SIZE);
  private buf = new Float32Array(FFT_SIZE); // sliding analysis window (raw)
  private mag = new Float32Array(BINS);
  private rawMag = new Float32Array(BINS);
  private prevLog = new Float32Array(BINS);
  private prevPrevLog = new Float32Array(BINS);
  private fluxHist: number[] = [];
  private prevSample = 0;
  private hopIndex = 0;
  private opts: Required<SoundPulseOptions>;

  // onset candidate awaiting a short look-ahead (decay / sustain analysis)
  private pending: { hop: number; flux: number; rmsDb: number; peak: number } | null = null;
  private postOnset: { rmsDb: number[]; hf: number[]; flat: number[]; centroid: number[]; period: number[]; peakHz: number[] } | null = null;
  private postCount = 0;

  // siren state machine
  private sirenScore = 0;
  private sirenActive = false;
  private sirenOnHops = 0;
  private sirenOffHops = 0;
  private tonalHist: { peakHz: number; tonal: boolean; band: number }[] = [];

  // refractory
  private lastEmitHop: Record<EventClass, number> = { clap: -1e9, glass: -1e9, siren: -1e9, knock: -1e9 };
  private lastClapHop = -1e9;
  private noiseFloorDb = -60;
  private recentRms: number[] = [];
  private rmsHist: number[] = []; // per-hop RMS dB history (for attack-rise / rebound checks)
  private deferredKnock: { cls: EventClass; hop: number; event: DetectedEvent } | null = null;
  private lastGlassHop = -1e9;

  constructor(opts: SoundPulseOptions = {}) {
    this.opts = { onsetRatio: 3.2, onsetAbs: 0.9, minRmsDb: -42, ...opts };
  }

  reset() {
    this.buf.fill(0); this.prevLog.fill(0); this.prevPrevLog.fill(0);
    this.fluxHist = []; this.prevSample = 0; this.hopIndex = 0;
    this.pending = null; this.postOnset = null; this.postCount = 0;
    this.sirenScore = 0; this.sirenActive = false; this.sirenOnHops = 0; this.sirenOffHops = 0; this.tonalHist = [];
    this.lastEmitHop = { clap: -1e9, glass: -1e9, siren: -1e9, knock: -1e9 };
    this.lastClapHop = -1e9; this.noiseFloorDb = -60; this.recentRms = [];
    this.rmsHist = []; this.deferredKnock = null; this.lastGlassHop = -1e9;
  }

  get activeSiren() { return this.sirenActive; }

  /** Feed one hop of HOP new samples. */
  processHop(hop: Float32Array): HopResult {
    const t0 = now();
    const idx = this.hopIndex;
    // slide buffer
    this.buf.copyWithin(0, HOP);
    this.buf.set(hop.subarray(0, HOP), FFT_SIZE - HOP);

    // ---- Stage 1: pre-emphasis + FFT + spectral flux onset ----
    const re = this.re, im = this.im;
    let prev = this.buf[0];
    re[0] = this.buf[0] * this.win[0];
    for (let i = 1; i < FFT_SIZE; i++) {
      const s = this.buf[i];
      re[i] = (s - 0.97 * prev) * this.win[i];
      prev = s;
    }
    im.fill(0);
    this.fft.transform(re, im);
    const mag = this.mag;
    // second FFT on the un-emphasised window: spectral shape features (centroid, flatness, band ratios)
    for (let i = 0; i < FFT_SIZE; i++) { re[i] = this.buf[i] * this.win[i]; }
    im.fill(0);
    this.fft.transform(re, im);
    for (let k = 0; k < BINS; k++) this.rawMag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    let flux = 0;
    for (let k = 0; k < BINS; k++) {
      const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      mag[k] = m;
      const lg = Math.log1p(10 * m);
      const d = lg - this.prevLog[k];
      if (d > 0 && k >= 2) flux += d;
      this.prevPrevLog[k] = this.prevLog[k];
      this.prevLog[k] = lg;
    }
    flux /= 64;
    // adaptive threshold from recent flux median
    const hist = this.fluxHist;
    let med = 0;
    if (hist.length >= 8) {
      const s = hist.slice().sort((a, b) => a - b);
      med = s[s.length >> 1];
    }
    hist.push(flux);
    if (hist.length > 60) hist.shift();
    const t1 = now();

    // ---- Stage 2: features (time-domain on raw samples, spectral on magnitude) ----
    const f = this.features(flux);
    this.rmsHist.push(f.rmsDb);
    const t2 = now();

    // ---- Stage 3: scoring + hysteresis ----
    const events: DetectedEvent[] = [];
    const time = (idx * HOP) / SR;
    // noise floor tracking (slow minimum follower on RMS dB)
    this.recentRms.push(f.rmsDb);
    if (this.recentRms.length > 90) this.recentRms.shift();
    const sorted = this.recentRms.slice().sort((a, b) => a - b);
    this.noiseFloorDb = sorted[Math.floor(sorted.length * 0.2)];

    // onset decision: flux peak above adaptive threshold, loud enough above noise floor
    const onsetCond = flux > Math.max(this.opts.onsetAbs, this.opts.onsetRatio * med) && f.rmsDb > Math.max(this.opts.minRmsDb, this.noiseFloorDb + 9);
    let onset = false;
    if (onsetCond && !this.pending && idx > 4) {
      // local peak check is done on the next hop; start candidate
      this.pending = { hop: idx, flux, rmsDb: f.rmsDb, peak: f.crest };
      this.postOnset = { rmsDb: [], hf: [], flat: [], centroid: [], period: [], peakHz: [] };
      this.postCount = 0;
      onset = true;
    }
    if (this.pending && this.postOnset && idx > this.pending.hop) {
      this.postOnset.rmsDb.push(f.rmsDb);
      this.postOnset.hf.push(f.hfRatio);
      this.postOnset.flat.push(f.flatness);
      this.postOnset.centroid.push(f.centroid);
      this.postOnset.period.push(f.periodicity);
      this.postOnset.peakHz.push(f.peakHz);
      this.postCount++;
    }

    // siren / alarm hysteresis state machine (runs every hop)
    const sirenEvent = this.updateSiren(f, idx);
    const t3 = now();

    // ---- Stage 4: classify pending onset after look-ahead, refractory + false-alarm gate ----
    const LOOKAHEAD = 7; // 7 hops ≈ 112 ms after onset
    const emit = (ev: { cls: EventClass; hop: number; event: DetectedEvent }) => {
      const ref = ev.cls === "knock" ? 14 : ev.cls === "glass" ? 45 : 9; // hops (glass sparkle tail ~0.7 s)
      // shard impacts inside a glass-break tail are part of that glass break, not new claps
      if (ev.cls !== "glass" && ev.hop - this.lastGlassHop < 50) return;
      if (ev.cls === "glass" && ev.hop - this.lastGlassHop < 50) return;
      if (idx - this.lastEmitHop[ev.cls] >= ref) {
        if (ev.cls === "clap") {
          const gap = ev.hop - this.lastClapHop;
          if (gap >= 8 && gap <= 32) ev.event.double = true; // 128–512 ms → double clap
          this.lastClapHop = ev.hop;
        }
        if (ev.cls === "glass") this.lastGlassHop = ev.hop;
        this.lastEmitHop[ev.cls] = idx;
        ev.event.time = (idx * HOP) / SR; // report time = decision time (after look-ahead)
        events.push(ev.event);
      }
    };
    if (this.pending && this.postOnset && this.postCount >= LOOKAHEAD) {
      const ev = this.classifyImpulsive(this.pending, this.postOnset, f);
      this.pending = null; this.postOnset = null;
      if (ev) {
        if (ev.cls === "knock") this.deferredKnock = ev; // knock: wait for rebound check (≈256 ms)
        else emit(ev);
      }
    }
    // Door-knock confirmation: a real knock rises sharply out of quiet and decays monotonically;
    // voiced speech onsets rise out of ongoing speech and rebound as the syllable continues.
    if (this.deferredKnock && idx >= this.deferredKnock.hop + 16) {
      const k = this.deferredKnock;
      this.deferredKnock = null;
      const h0 = k.hop;
      const at = (h: number) => this.rmsHist[h] ?? -120;
      let preMax = -120;
      for (let h = Math.max(0, h0 - 12); h <= h0 - 3; h++) preMax = Math.max(preMax, at(h));
      const on = Math.max(at(h0), at(h0 + 1));
      let dip = Infinity;
      for (let h = h0 + 3; h <= h0 + 8; h++) dip = Math.min(dip, at(h));
      let later = -Infinity;
      for (let h = h0 + 8; h <= h0 + 16; h++) later = Math.max(later, at(h));
      const rise = on - preMax;
      const rebound = later - dip;
      if (process.env.DBG) console.log("KNOCKCHK", h0, "rise", rise.toFixed(1), "rebound", rebound.toFixed(1));
      if (rise >= 8 && rebound < 0.8) emit(k);
    }
    if (sirenEvent) {
      if (idx - this.lastEmitHop.siren >= 20) {
        this.lastEmitHop.siren = idx;
        events.push(sirenEvent);
      }
    }
    const t4 = now();
    this.hopIndex++;
    return {
      index: idx, time, features: f, spectrum: mag.slice(), events, activeSiren: this.sirenActive, onset,
      timings: { stage1: t1 - t0, stage2: t2 - t1, stage3: t3 - t2, stage4: t4 - t3, total: t4 - t0 },
    };
  }

  private features(flux: number): Features {
    const buf = this.buf;
    let sum = 0, peak = 0, zc = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const s = buf[i];
      sum += s * s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
      if (i > 0 && ((s >= 0) !== (buf[i - 1] >= 0))) zc++;
    }
    const rms = Math.sqrt(sum / FFT_SIZE);
    const rmsDb = 20 * Math.log10(rms + 1e-9);
    const crest = peak / (rms + 1e-9);
    const zcr = zc / (FFT_SIZE - 1);

    const mag = this.rawMag;
    let tot = 0, wsum = 0, logsum = 0, hf = 0, low = 0, mid = 0, cnt = 0;
    const kHf = binOf(3500), kLow = binOf(250), kMid = binOf(1500), kMax = binOf(7800);
    let peakMag = 0, peakBin = 0;
    for (let k = 1; k <= kMax; k++) {
      const p = mag[k] * mag[k];
      tot += p;
      wsum += p * k * BIN_HZ;
      logsum += Math.log(p + 1e-12);
      cnt++;
      if (k >= kHf) hf += p;
      if (k < kLow) low += p;
      else if (k < kMid) mid += p;
      if (p > peakMag && k >= 2) { peakMag = p; peakBin = k; }
    }
    const centroid = tot > 0 ? wsum / tot : 0;
    const arith = tot / Math.max(1, cnt);
    const geo = Math.exp(logsum / Math.max(1, cnt));
    const flatness = arith > 0 ? geo / arith : 0;

    // harmonic periodicity: normalized autocorrelation over lags for 80–1000 Hz
    let period = 0;
    if (rms > 1e-4) {
      const minLag = Math.floor(SR / 1000), maxLag = Math.floor(SR / 80);
      let best = 0;
      for (let lag = minLag; lag <= maxLag; lag += 1) {
        let c = 0, e1 = 0, e2 = 0;
        for (let i = 0; i + lag < FFT_SIZE; i += 2) {
          c += buf[i] * buf[i + lag];
          e1 += buf[i] * buf[i];
          e2 += buf[i + lag] * buf[i + lag];
        }
        const nc = c / (Math.sqrt(e1 * e2) + 1e-12);
        if (nc > best) best = nc;
      }
      period = best;
    }
    return {
      rms, rmsDb, crest, zcr, centroid, flatness,
      hfRatio: tot > 0 ? hf / tot : 0,
      lowRatio: tot > 0 ? low / tot : 0,
      midRatio: tot > 0 ? mid / tot : 0,
      flux, fluxNorm: flux, periodicity: period, peakHz: peakBin * BIN_HZ,
    };
  }

  private classifyImpulsive(
    cand: { hop: number; flux: number; rmsDb: number; peak: number },
    post: { rmsDb: number[]; hf: number[]; flat: number[]; centroid: number[]; period: number[]; peakHz: number[] },
    _cur: Features,
  ): { cls: EventClass; hop: number; event: DetectedEvent } | null {
    // Decay: how far RMS falls within the look-ahead window relative to the onset level
    const onsetDb = Math.max(cand.rmsDb, post.rmsDb[0] ?? cand.rmsDb);
    const tail = post.rmsDb.slice(3); // 48–112 ms after onset
    const tailDb = tail.length ? tail.reduce((a, b) => a + b, 0) / tail.length : onsetDb;
    const decay = onsetDb - tailDb;
    const endDb = post.rmsDb[post.rmsDb.length - 1];
    const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
    const hfEarly = mean(post.hf.slice(0, 4));
    const hfTail = mean(post.hf.slice(2));
    const flatEarly = mean(post.flat.slice(0, 3));
    const centEarly = mean(post.centroid.slice(0, 3));
    const periodTail = mean(post.period.slice(2));
    const periodAll = mean(post.period);

    // Sustained tonal content (siren/alarm) is handled by the siren state machine.
    if (this.sirenActive) { if (process.env.DBG) console.log("  reject sirenActive"); return null; }
    const tailFlat = mean(post.flat.slice(2));
    // glass sparkle = persistent high-frequency tail that is tonal (ringing shards), unlike a noisy clap tail
    const glassTail = hfTail > 0.6 && centEarly > 3500 && tailFlat < 0.35; // glass sparkle keeps the tail high-frequency
    if (!glassTail && decay < 4 && periodTail > 0.55) { if (process.env.DBG) console.log("CLS", cand.hop, "reject sustained tonal decay", decay.toFixed(1), "perTail", periodTail.toFixed(2), "cent", centEarly.toFixed(0), "hfT", hfTail.toFixed(2)); return null; }

    if (process.env.DBG) console.log("CLS", cand.hop, "decay", decay.toFixed(1), "end", (onsetDb-endDb).toFixed(1), "hfE", hfEarly.toFixed(2), "hfT", hfTail.toFixed(2), "flat", flatEarly.toFixed(3), "cent", centEarly.toFixed(0), "perAll", periodAll.toFixed(2), "perTail", periodTail.toFixed(2), "siren", this.sirenActive);
    const scores: Record<EventClass, number> = { clap: 0, glass: 0, siren: 0, knock: 0 };
    // Clap: broadband (flat, high ZCR-ish centroid), fast decay, not dominated by very-high-frequency sparkle tail
    scores.clap = 0.35 * flatEarly + 0.25 * Math.min(1, decay / 15) + 0.2 * (1 - Math.min(1, Math.max(0, hfTail - 0.35) / 0.4)) + 0.2 * (centEarly > 1200 && centEarly < 6000 ? 1 : 0.3);
    // Glass: HF energy dominant, sparkle tail stays high-frequency
    scores.glass = 0.45 * Math.min(1, hfEarly / 0.6) + 0.35 * Math.min(1, hfTail / 0.5) + 0.2 * Math.min(1, centEarly / 5000);
    // Knock: low-frequency woody modes, strong periodicity at low pitch in the decay, low HF
    const lowKnock = 1 - Math.min(1, Math.max(0, centEarly - 900) / 1500);
    scores.knock = 0.45 * lowKnock + 0.3 * (1 - Math.min(1, hfEarly / 0.25)) + 0.25 * Math.min(1, periodAll / 0.7);

    // Clap vs glass is decided by whether the high-frequency energy persists into the tail:
    // a clap is a short broadband impulse, a glass break keeps sparkling shards at 3.5-7 kHz.
    let best: EventClass = scores.knock > Math.max(scores.clap, scores.glass) && centEarly < 1200 ? "knock" : glassTail ? "glass" : "clap";
    if (best !== "knock" && centEarly < 1200 && scores.knock > 0.6) best = "knock";

    // False-alarm gate: impulsive events must actually decay (speech syllables / sustained sounds do not)
    const impulsive = glassTail || decay >= 4.5 || onsetDb - endDb >= 6;
    if (!impulsive) { if (process.env.DBG) console.log("  reject not impulsive"); return null; }
    // Speech-like: strong harmonic periodicity with mid centroid and little decay → reject
    if (periodAll > 0.8 && centEarly < 2500 && decay < 5) return null;
    if (process.env.DBG) console.log("  scores", JSON.stringify(scores), best);
    if (scores[best] < 0.45) return null;

    const onsetTime = (cand.hop * HOP) / SR;
    return {
      cls: best, hop: cand.hop,
      event: { time: onsetTime, onsetTime, cls: best, confidence: Math.min(1, scores[best]), source: "soundpulse" },
    };
  }

  private updateSiren(f: Features, idx: number): DetectedEvent | null {
    // tonal = low flatness, strong periodicity or narrow peak, audible
    const loud = f.rmsDb > Math.max(-45, this.noiseFloorDb + 8);
    const tonal = loud && f.flatness < 0.08 && f.periodicity > 0.5;
    // siren fundamentals sweep ~600–1200 Hz (harmonics above); smoke alarm sits at 3.1 kHz.
    // Voiced speech fundamentals / first formants below ~560 Hz are excluded.
    const band = f.peakHz >= 2600 && f.peakHz <= 3700 ? 2 : f.peakHz >= 560 && f.peakHz <= 2600 ? 1 : 0;
    this.tonalHist.push({ peakHz: f.peakHz, tonal: tonal && band > 0, band });
    if (this.tonalHist.length > 40) this.tonalHist.shift();
    const recent = this.tonalHist.slice(-25);
    const tonalFrac = recent.filter((r) => r.tonal).length / Math.max(1, recent.length);
    // frequency movement (siren sweep) or steady alarm tone
    const tonalPeaks = recent.filter((r) => r.tonal).map((r) => r.peakHz);
    let movement = 0;
    if (tonalPeaks.length > 3) movement = Math.max(...tonalPeaks) - Math.min(...tonalPeaks);

    const sirenLike = tonalFrac > 0.55 && (movement > 120 || tonalPeaks.length >= 12);
    // accumulate evidence with hysteresis
    if (sirenLike) { this.sirenOnHops++; this.sirenOffHops = 0; }
    else { this.sirenOffHops++; if (!tonal) this.sirenOnHops = Math.max(0, this.sirenOnHops - 1); }

    let ev: DetectedEvent | null = null;
    if (!this.sirenActive && this.sirenOnHops >= 8) {
      this.sirenActive = true;
      const onsetHop = Math.max(0, idx - this.sirenOnHops);
      const onsetTime = (onsetHop * HOP) / SR;
      ev = { time: (idx * HOP) / SR, onsetTime, cls: "siren", confidence: Math.min(1, tonalFrac + 0.2), source: "soundpulse" };
    } else if (this.sirenActive && this.sirenOffHops >= 14) {
      this.sirenActive = false;
      this.sirenOnHops = 0;
    }
    void idx;
    return ev;
  }
}

/**
 * Naive baseline: RMS amplitude threshold with a simple rising-edge trigger and fixed refractory.
 * Class is guessed from the dominant band of the triggering frame.
 */
export class NaiveRmsDetector {
  private buf = new Float32Array(FFT_SIZE);
  private fft = new FFT(FFT_SIZE);
  private re = new Float64Array(FFT_SIZE);
  private im = new Float64Array(FFT_SIZE);
  private hopIndex = 0;
  private prevAbove = false;
  private lastEmit = -1e9;
  constructor(public thresholdDb = -26, public refractoryHops = 12) {}

  reset() { this.buf.fill(0); this.hopIndex = 0; this.prevAbove = false; this.lastEmit = -1e9; }

  processHop(hop: Float32Array): HopResult {
    const t0 = now();
    const idx = this.hopIndex;
    this.buf.copyWithin(0, HOP);
    this.buf.set(hop.subarray(0, HOP), FFT_SIZE - HOP);
    let sum = 0, peak = 0;
    for (let i = 0; i < FFT_SIZE; i++) { const s = this.buf[i]; sum += s * s; peak = Math.max(peak, Math.abs(s)); }
    const rms = Math.sqrt(sum / FFT_SIZE);
    const rmsDb = 20 * Math.log10(rms + 1e-9);
    const t1 = now();
    const above = rmsDb > this.thresholdDb;
    const t2 = now();
    const events: DetectedEvent[] = [];
    const rising = above && !this.prevAbove;
    this.prevAbove = above;
    const t3 = now();
    if (rising && idx - this.lastEmit >= this.refractoryHops) {
      this.lastEmit = idx;
      // crude class guess by dominant band
      const re = this.re, im = this.im;
      for (let i = 0; i < FFT_SIZE; i++) { re[i] = this.buf[i]; im[i] = 0; }
      this.fft.transform(re, im);
      let low = 0, mid = 0, hf = 0, all = 0;
      for (let k = 1; k < BINS; k++) {
        const p = re[k] * re[k] + im[k] * im[k];
        const hz = k * BIN_HZ;
        all += p;
        if (hz < 1000) low += p; else if (hz < 3500) mid += p; else hf += p;
      }
      let cls: EventClass = "clap";
      if (hf / all > 0.45) cls = "glass";
      else if (low / all > 0.6) cls = "knock";
      else if (mid / all > 0.6) cls = "siren";
      const time = (idx * HOP) / SR;
      events.push({ time, onsetTime: time, cls, confidence: Math.min(1, rms * 3), source: "naive" });
    }
    const t4 = now();
    this.hopIndex++;
    const features: Features = {
      rms, rmsDb, crest: peak / (rms + 1e-9), zcr: 0, centroid: 0, flatness: 0, hfRatio: 0, lowRatio: 0, midRatio: 0,
      flux: 0, fluxNorm: 0, periodicity: 0, peakHz: 0,
    };
    return {
      index: idx, time: (idx * HOP) / SR, features, spectrum: new Float32Array(0), events, activeSiren: false, onset: rising,
      timings: { stage1: t1 - t0, stage2: t2 - t1, stage3: t3 - t2, stage4: t4 - t3, total: t4 - t0 },
    };
  }
}

export interface HopDetector {
  processHop(hop: Float32Array): HopResult;
  reset(): void;
}

/** Split a signal into hops and run a detector over all of them. */
export function runDetector(det: HopDetector, samples: Float32Array): HopResult[] {
  const out: HopResult[] = [];
  const hops = Math.floor(samples.length / HOP);
  const buf = new Float32Array(HOP);
  for (let h = 0; h < hops; h++) {
    buf.set(samples.subarray(h * HOP, h * HOP + HOP));
    out.push(det.processHop(buf));
  }
  return out;
}
