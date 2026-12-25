/**
 * CafeClear AI — pure-TypeScript real-time audio DSP engine.
 *
 * 16 kHz · 512-point radix-2 Cooley–Tukey FFT · 256-sample hop (16.0 ms) ·
 * 50 % overlap-add with a periodic Hann analysis window (COLA sum = 1).
 *
 * Baseline : NaiveHardGateEngine — fixed 100 Hz high-pass + hard RMS amplitude gate.
 * CafeClear: 4-stage pipeline
 *   S1  Biquad high-pass (85 Hz) + 50 Hz & 60 Hz AC-hum notch filters
 *   S2  Minima-controlled noise PSD estimator + energy / spectral-flux VAD with hangover
 *   S3  Decision-directed Wiener filter + oversubtraction spectral subtraction,
 *       soft gain floor (beta) and spectral (frequency + time) smoothing
 *   S4  Adaptive dynamic gate (VAD-driven soft attenuation of non-speech frames)
 *
 * Zero dependencies; runs identically in the browser and in Node (tsx).
 */

export const SAMPLE_RATE = 16000;
export const FFT_SIZE = 512;
export const HOP_SIZE = 256;
export const FRAME_MS = (HOP_SIZE / SAMPLE_RATE) * 1000; // 16 ms
export const NUM_BINS = FFT_SIZE / 2 + 1;
/** Algorithmic delay of the overlap-add path in samples (one hop). */
export const OLA_DELAY = HOP_SIZE;
const EPS = 1e-12;

// ---------------------------------------------------------------------------
// Radix-2 Cooley–Tukey FFT
// ---------------------------------------------------------------------------

export class FFT {
  readonly n: number;
  private readonly rev: Uint32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;

  constructor(n: number) {
    if ((n & (n - 1)) !== 0) throw new Error("FFT size must be a power of two");
    this.n = n;
    const bits = Math.log2(n);
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((-2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((-2 * Math.PI * i) / n);
    }
  }

  /** In-place complex FFT; inverse includes 1/N scaling. */
  transform(re: Float64Array, im: Float64Array, inverse: boolean): void {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    const sign = inverse ? -1 : 1;
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const tw = k * step;
          const wr = this.cos[tw];
          const wi = sign * this.sin[tw];
          const a = start + k;
          const b = a + half;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
}

// ---------------------------------------------------------------------------
// RBJ biquads (transposed direct form II)
// ---------------------------------------------------------------------------

export class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private z1 = 0; private z2 = 0;

  static highpass(fc: number, q = Math.SQRT1_2, fs = SAMPLE_RATE): Biquad {
    const f = new Biquad();
    const w0 = (2 * Math.PI * fc) / fs, cw = Math.cos(w0), sw = Math.sin(w0);
    const al = sw / (2 * q), a0 = 1 + al;
    f.b0 = ((1 + cw) / 2) / a0; f.b1 = (-(1 + cw)) / a0; f.b2 = ((1 + cw) / 2) / a0;
    f.a1 = (-2 * cw) / a0; f.a2 = (1 - al) / a0;
    return f;
  }

  static notch(fc: number, q: number, fs = SAMPLE_RATE): Biquad {
    const f = new Biquad();
    const w0 = (2 * Math.PI * fc) / fs, cw = Math.cos(w0), sw = Math.sin(w0);
    const al = sw / (2 * q), a0 = 1 + al;
    f.b0 = 1 / a0; f.b1 = (-2 * cw) / a0; f.b2 = 1 / a0;
    f.a1 = (-2 * cw) / a0; f.a2 = (1 - al) / a0;
    return f;
  }

  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }

  reset(): void { this.z1 = 0; this.z2 = 0; }
}

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

export interface StageTimings {
  stage1Ms: number;
  stage2Ms: number;
  stage3Ms: number;
  stage4Ms: number;
  totalMs: number;
}

export interface FrameOutput {
  /** Processed hop (HOP_SIZE samples), delayed by OLA_DELAY samples. */
  outputHop: Float32Array;
  /** Stage-1 filtered input hop aligned with outputHop (for visualisation). */
  inputHop: Float32Array;
  inputSpectrumDb: Float32Array;
  outputSpectrumDb: Float32Array;
  noiseSpectrumDb: Float32Array;
  gain: Float32Array;
  vad: boolean;
  vadProb: number;
  frameSnrDb: number;
  gateGain: number;
  timing: StageTimings;
}

export interface DenoiseEngine {
  readonly name: string;
  processHop(hop: Float32Array): FrameOutput;
  reset(): void;
}

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

function hannWindow(): Float64Array {
  const w = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE);
  return w;
}

function toDb(p: number): number { return 10 * Math.log10(p + EPS); }

// ---------------------------------------------------------------------------
// Baseline — Naive hard RMS gate
// ---------------------------------------------------------------------------

export interface NaiveParams {
  hpfCutoffHz: number;
  /** Fixed RMS threshold (linear amplitude). Frames below it are attenuated. */
  rmsThreshold: number;
  /** Attenuation applied to gated frames (linear). */
  gateAttenuation: number;
}

export const DEFAULT_NAIVE_PARAMS: NaiveParams = {
  hpfCutoffHz: 100,
  rmsThreshold: 0.035,
  gateAttenuation: 0.0,
};

/**
 * Fixed 100 Hz high-pass + hard RMS amplitude gate. Frames whose RMS is below a
 * fixed threshold are zeroed (or heavily attenuated). Stationary noise that is
 * louder than the threshold passes untouched during speech, and quiet speech
 * syllables below the threshold are clipped.
 */
export class NaiveHardGateEngine implements DenoiseEngine {
  readonly name = "Naive Hard Gate";
  readonly params: NaiveParams;
  private readonly hpf: Biquad;
  private readonly fft = new FFT(FFT_SIZE);
  private readonly window = hannWindow();
  private readonly inBuf = new Float64Array(FFT_SIZE);
  private readonly filtBuf = new Float64Array(FFT_SIZE);
  private readonly ola = new Float64Array(FFT_SIZE);
  private readonly re = new Float64Array(FFT_SIZE);
  private readonly im = new Float64Array(FFT_SIZE);
  private readonly tmp = new Float64Array(FFT_SIZE);
  private gate = 1;
  private readonly out: FrameOutput;

  constructor(params: Partial<NaiveParams> = {}) {
    this.params = { ...DEFAULT_NAIVE_PARAMS, ...params };
    this.hpf = Biquad.highpass(this.params.hpfCutoffHz);
    this.out = {
      outputHop: new Float32Array(HOP_SIZE),
      inputHop: new Float32Array(HOP_SIZE),
      inputSpectrumDb: new Float32Array(NUM_BINS),
      outputSpectrumDb: new Float32Array(NUM_BINS),
      noiseSpectrumDb: new Float32Array(NUM_BINS),
      gain: new Float32Array(NUM_BINS),
      vad: false, vadProb: 0, frameSnrDb: 0, gateGain: 1,
      timing: { stage1Ms: 0, stage2Ms: 0, stage3Ms: 0, stage4Ms: 0, totalMs: 0 },
    };
  }

  reset(): void {
    this.hpf.reset(); this.inBuf.fill(0); this.filtBuf.fill(0); this.ola.fill(0); this.gate = 1;
  }

  processHop(hop: Float32Array): FrameOutput {
    const t0 = now();
    // Stage 1: fixed 100 Hz high-pass
    this.inBuf.copyWithin(0, HOP_SIZE);
    this.filtBuf.copyWithin(0, HOP_SIZE);
    let sumSq = 0;
    for (let i = 0; i < HOP_SIZE; i++) {
      const x = hop[i] ?? 0;
      const y = this.hpf.process(x);
      this.inBuf[HOP_SIZE + i] = x;
      this.filtBuf[HOP_SIZE + i] = y;
      sumSq += y * y;
    }
    const t1 = now();
    // Hard RMS gate decision on the newest hop
    const rms = Math.sqrt(sumSq / HOP_SIZE);
    const open = rms >= this.params.rmsThreshold;
    const target = open ? 1 : this.params.gateAttenuation;
    const t2 = now();
    // Apply gate in STFT domain (same WOLA framing as CafeClear) so both engines share the delay
    for (let i = 0; i < FFT_SIZE; i++) this.tmp[i] = this.filtBuf[i] * this.window[i];
    this.fft.transform(this.tmp, this.im.fill(0), false);
    for (let k = 0; k < NUM_BINS; k++) {
      const p = this.tmp[k] * this.tmp[k] + this.im[k] * this.im[k];
      this.out.inputSpectrumDb[k] = toDb(p);
    }
    // reconstruct conjugate symmetric spectrum, apply gate, IFFT
    const g = target;
    for (let k = 0; k < FFT_SIZE; k++) { this.tmp[k] *= g; this.im[k] *= g; }
    this.fft.transform(this.tmp, this.im, true);
    for (let i = 0; i < FFT_SIZE; i++) this.ola[i] += this.tmp[i];
    for (let i = 0; i < HOP_SIZE; i++) {
      this.out.outputHop[i] = this.ola[i];
      this.out.inputHop[i] = this.filtBuf[i];
    }
    this.ola.copyWithin(0, HOP_SIZE);
    this.ola.fill(0, HOP_SIZE);
    for (let k = 0; k < NUM_BINS; k++) {
      this.out.outputSpectrumDb[k] = this.out.inputSpectrumDb[k] + 20 * Math.log10(Math.max(g, 1e-4));
      this.out.noiseSpectrumDb[k] = -120;
      this.out.gain[k] = g;
    }
    this.gate = g;
    const t3 = now();
    this.out.vad = open;
    this.out.vadProb = open ? 1 : 0;
    this.out.gateGain = this.gate;
    this.out.frameSnrDb = 20 * Math.log10(rms / this.params.rmsThreshold + EPS);
    this.out.timing = { stage1Ms: t1 - t0, stage2Ms: t2 - t1, stage3Ms: t3 - t2, stage4Ms: 0, totalMs: t3 - t0 };
    return this.out;
  }
}

// ---------------------------------------------------------------------------
// CafeClear 4-stage pipeline
// ---------------------------------------------------------------------------

export interface CafeClearParams {
  hpfCutoffHz: number;
  notchQ: number;
  /** Stage 2 minima-controlled recursive averaging */
  mcraSpeechSmoothing: number;
  mcraNoiseSmoothing: number;
  mcraMinWindow: number; // frames per sub-window
  mcraSubWindows: number;
  mcraDelta: number; // S / Smin ratio above which a bin is "speech"
  initFrames: number;
  /** VAD */
  vadEnergyRatio: number;
  vadFluxRatio: number;
  hangoverFrames: number;
  /** Stage 3 */
  ddAlpha: number; // decision-directed smoothing
  oversubAlpha: number; // aggression
  beta: number; // soft gain floor (linear amplitude)
  freqSmooth: boolean;
  gainTimeSmooth: number;
  /** Stage 4 */
  gateAttenuationDb: number;
  gateRelease: number;
}

export const DEFAULT_CAFE_PARAMS: CafeClearParams = {
  hpfCutoffHz: 85,
  notchQ: 12,
  mcraSpeechSmoothing: 0.8,
  mcraNoiseSmoothing: 0.85,
  mcraMinWindow: 25,
  mcraSubWindows: 6,
  mcraDelta: 4.0,
  initFrames: 8,
  vadEnergyRatio: 2.2,
  vadFluxRatio: 0.35,
  hangoverFrames: 10,
  ddAlpha: 0.98,
  oversubAlpha: 2.5,
  beta: 0.06,
  freqSmooth: true,
  gainTimeSmooth: 0.3,
  gateAttenuationDb: 14,
  gateRelease: 0.6,
};

export class CafeClearEngine implements DenoiseEngine {
  readonly name = "CafeClear AI";
  readonly params: CafeClearParams;
  private readonly hpf: Biquad;
  private readonly notch50: Biquad;
  private readonly notch60: Biquad;
  private readonly fft = new FFT(FFT_SIZE);
  private readonly window = hannWindow();
  private readonly rawBuf = new Float64Array(FFT_SIZE);
  private readonly filtBuf = new Float64Array(FFT_SIZE);
  private readonly ola = new Float64Array(FFT_SIZE);
  private readonly re = new Float64Array(FFT_SIZE);
  private readonly im = new Float64Array(FFT_SIZE);
  private readonly tmp = new Float64Array(FFT_SIZE);
  private readonly tmpIm = new Float64Array(FFT_SIZE);

  private readonly power = new Float64Array(NUM_BINS);
  private readonly S = new Float64Array(NUM_BINS); // smoothed periodogram
  private readonly St = new Float64Array(NUM_BINS); // temporally smoothed S
  private readonly Smin = new Float64Array(NUM_BINS);
  private readonly Stmp = new Float64Array(NUM_BINS);
  private readonly subMin: Float64Array[];
  private readonly noise = new Float64Array(NUM_BINS);
  private readonly pSpeech = new Float64Array(NUM_BINS);
  private readonly prevMag = new Float64Array(NUM_BINS);
  private readonly prevCleanPow = new Float64Array(NUM_BINS);
  private readonly prevNoise = new Float64Array(NUM_BINS);
  private readonly gain = new Float64Array(NUM_BINS);
  private readonly prevGain = new Float64Array(NUM_BINS);
  private readonly gTmp = new Float64Array(NUM_BINS);

  private frameIndex = 0;
  private subCount = 0;
  private subPos = 0;
  private hangover = 0;
  private gate = 1;
  private prevFrameEnergy = 0;

  private readonly out: FrameOutput;

  constructor(params: Partial<CafeClearParams> = {}) {
    this.params = { ...DEFAULT_CAFE_PARAMS, ...params };
    this.hpf = Biquad.highpass(this.params.hpfCutoffHz);
    this.notch50 = Biquad.notch(50, this.params.notchQ);
    this.notch60 = Biquad.notch(60, this.params.notchQ);
    this.subMin = Array.from({ length: this.params.mcraSubWindows }, () => new Float64Array(NUM_BINS).fill(Infinity));
    this.prevGain.fill(1);
    this.out = {
      outputHop: new Float32Array(HOP_SIZE),
      inputHop: new Float32Array(HOP_SIZE),
      inputSpectrumDb: new Float32Array(NUM_BINS),
      outputSpectrumDb: new Float32Array(NUM_BINS),
      noiseSpectrumDb: new Float32Array(NUM_BINS),
      gain: new Float32Array(NUM_BINS),
      vad: false, vadProb: 0, frameSnrDb: 0, gateGain: 1,
      timing: { stage1Ms: 0, stage2Ms: 0, stage3Ms: 0, stage4Ms: 0, totalMs: 0 },
    };
  }

  reset(): void {
    this.hpf.reset(); this.notch50.reset(); this.notch60.reset();
    this.rawBuf.fill(0); this.filtBuf.fill(0); this.ola.fill(0);
    this.S.fill(0); this.St.fill(0); this.Smin.fill(0); this.Stmp.fill(0); this.noise.fill(0);
    this.pSpeech.fill(0); this.prevMag.fill(0); this.prevCleanPow.fill(0); this.prevNoise.fill(0);
    this.prevGain.fill(1);
    for (const s of this.subMin) s.fill(Infinity);
    this.frameIndex = 0; this.subCount = 0; this.subPos = 0; this.hangover = 0; this.gate = 1; this.prevFrameEnergy = 0;
  }

  processHop(hop: Float32Array): FrameOutput {
    const P = this.params;
    const t0 = now();

    // ---------------- Stage 1: HPF 85 Hz + 50/60 Hz notches ----------------
    this.rawBuf.copyWithin(0, HOP_SIZE);
    this.filtBuf.copyWithin(0, HOP_SIZE);
    for (let i = 0; i < HOP_SIZE; i++) {
      const x = hop[i] ?? 0;
      let y = this.hpf.process(x);
      y = this.notch50.process(y);
      y = this.notch60.process(y);
      this.rawBuf[HOP_SIZE + i] = x;
      this.filtBuf[HOP_SIZE + i] = y;
    }
    for (let i = 0; i < FFT_SIZE; i++) this.re[i] = this.filtBuf[i] * this.window[i];
    this.im.fill(0);
    this.fft.transform(this.re, this.im, false);
    let frameEnergy = 0;
    for (let k = 0; k < NUM_BINS; k++) {
      const p = this.re[k] * this.re[k] + this.im[k] * this.im[k];
      this.power[k] = p;
      frameEnergy += p;
    }
    const t1 = now();

    // ---------------- Stage 2: minima-controlled noise PSD + VAD ----------------
    const f = this.frameIndex;
    const aS = P.mcraSpeechSmoothing;
    let flux = 0, magSum = 0;
    for (let k = 0; k < NUM_BINS; k++) {
      const mag = Math.sqrt(this.power[k]);
      const d = mag - this.prevMag[k];
      if (d > 0) flux += d;
      magSum += mag;
      this.prevMag[k] = mag;
      if (f === 0) { this.S[k] = this.power[k]; this.St[k] = this.power[k]; }
      else this.S[k] = aS * this.S[k] + (1 - aS) * this.power[k];
    }
    // minima tracking over sub-windows
    for (let k = 0; k < NUM_BINS; k++) {
      if (this.S[k] < this.Stmp[k] || f === 0) this.Stmp[k] = this.S[k];
      if (this.S[k] < this.Smin[k] || f === 0) this.Smin[k] = this.S[k];
    }
    this.subCount++;
    if (this.subCount >= P.mcraMinWindow) {
      this.subMin[this.subPos].set(this.Stmp);
      this.subPos = (this.subPos + 1) % P.mcraSubWindows;
      for (let k = 0; k < NUM_BINS; k++) {
        let m = this.Stmp[k];
        for (const s of this.subMin) if (s[k] < m) m = s[k];
        this.Smin[k] = m;
        this.Stmp[k] = this.S[k];
      }
      this.subCount = 0;
    }
    // speech-presence probability per bin (MCRA), noise update
    let noiseEnergy = 0, speechEnergy = 0;
    for (let k = 0; k < NUM_BINS; k++) {
      const ratio = this.S[k] / (this.Smin[k] + EPS);
      const indicator = ratio > P.mcraDelta ? 1 : 0;
      this.pSpeech[k] = 0.2 * this.pSpeech[k] + 0.8 * indicator;
      if (f < P.initFrames) {
        this.noise[k] = f === 0 ? this.power[k] : (this.noise[k] * f + this.power[k]) / (f + 1);
      } else {
        const aD = P.mcraNoiseSmoothing + (1 - P.mcraNoiseSmoothing) * this.pSpeech[k];
        this.noise[k] = aD * this.noise[k] + (1 - aD) * this.power[k];
      }
      // minima-controlled floor: the noise estimate cannot drift far above the tracked minimum
      const minFloor = 1.5 * this.Smin[k];
      if (f >= P.initFrames && this.noise[k] > 3 * minFloor && this.pSpeech[k] > 0.5) {
        // during long speech, pull gently toward the minima estimate
        this.noise[k] = 0.98 * this.noise[k] + 0.02 * minFloor;
      }
      noiseEnergy += this.noise[k];
      speechEnergy += Math.max(this.power[k] - this.noise[k], 0);
    }
    const energyRatio = frameEnergy / (noiseEnergy + EPS);
    const fluxNorm = flux / (magSum + EPS);
    const energySpeech = energyRatio > P.vadEnergyRatio;
    const fluxSpeech = fluxNorm > P.vadFluxRatio && energyRatio > 1.3;
    const onset = frameEnergy > 3 * this.prevFrameEnergy && energyRatio > 1.5;
    this.prevFrameEnergy = frameEnergy;
    let vad: boolean;
    if (energySpeech || fluxSpeech || onset) { this.hangover = P.hangoverFrames; vad = true; }
    else if (this.hangover > 0) { this.hangover--; vad = true; }
    else vad = false;
    const vadProb = Math.max(0, Math.min(1, (energyRatio - 1) / (P.vadEnergyRatio * 2)));
    const frameSnrDb = 10 * Math.log10((speechEnergy + EPS) / (noiseEnergy + EPS));
    const t2 = now();

    // ---------------- Stage 3: DD Wiener + oversubtraction, floor, smoothing ----------------
    const beta = P.beta;
    const alpha = P.oversubAlpha;
    for (let k = 0; k < NUM_BINS; k++) {
      const lam = this.noise[k] + EPS;
      const gamma = Math.min(this.power[k] / lam, 1000); // a posteriori SNR
      let xi: number;
      if (f === 0) xi = Math.max(gamma - 1, 0);
      else {
        xi = P.ddAlpha * (this.prevCleanPow[k] / (this.prevNoise[k] + EPS)) +
          (1 - P.ddAlpha) * Math.max(gamma - 1, 0);
      }
      xi = Math.max(xi, 1e-6);
      // Decision-directed Wiener gain with oversubtraction factor alpha
      const gW = xi / (xi + alpha);
      // Oversubtraction spectral subtraction gain (power domain)
      const gS = Math.sqrt(Math.max(1 - (alpha * lam) / (this.power[k] + EPS), 0));
      // Combine: take the more suppressive of the two, bounded by the soft floor
      let g = Math.min(gW, Math.max(gS, beta));
      g = Math.max(g, beta);
      this.gain[k] = Math.min(g, 1);
    }
    if (P.freqSmooth) {
      for (let k = 0; k < NUM_BINS; k++) {
        const a = this.gain[Math.max(0, k - 1)], b = this.gain[k], c = this.gain[Math.min(NUM_BINS - 1, k + 1)];
        this.gTmp[k] = 0.25 * a + 0.5 * b + 0.25 * c;
      }
      this.gain.set(this.gTmp);
    }
    const ts = P.gainTimeSmooth;
    for (let k = 0; k < NUM_BINS; k++) {
      this.gain[k] = ts * this.prevGain[k] + (1 - ts) * this.gain[k];
      this.prevGain[k] = this.gain[k];
    }
    const t3 = now();

    // ---------------- Stage 4: adaptive dynamic gate ----------------
    const gateFloor = Math.pow(10, -P.gateAttenuationDb / 20);
    const gateTarget = vad ? 1 : gateFloor;
    // fast attack (open quickly on speech), slower release
    this.gate = gateTarget > this.gate ? gateTarget : P.gateRelease * this.gate + (1 - P.gateRelease) * gateTarget;
    const gg = this.gate;
    for (let k = 0; k < NUM_BINS; k++) {
      const g = this.gain[k] * gg;
      this.prevCleanPow[k] = g * g * this.power[k];
      this.prevNoise[k] = this.noise[k];
      this.re[k] *= g; this.im[k] *= g;
      if (k > 0 && k < FFT_SIZE / 2) { this.re[FFT_SIZE - k] *= g; this.im[FFT_SIZE - k] *= g; }
    }
    this.tmp.set(this.re); this.tmpIm.set(this.im);
    this.fft.transform(this.tmp, this.tmpIm, true);
    for (let i = 0; i < FFT_SIZE; i++) this.ola[i] += this.tmp[i];
    for (let i = 0; i < HOP_SIZE; i++) {
      this.out.outputHop[i] = this.ola[i];
      this.out.inputHop[i] = this.rawBuf[i];
    }
    this.ola.copyWithin(0, HOP_SIZE);
    this.ola.fill(0, HOP_SIZE);
    for (let k = 0; k < NUM_BINS; k++) {
      const g = this.gain[k] * gg;
      this.out.inputSpectrumDb[k] = toDb(this.power[k]);
      this.out.outputSpectrumDb[k] = toDb(this.power[k] * g * g);
      this.out.noiseSpectrumDb[k] = toDb(this.noise[k]);
      this.out.gain[k] = g;
    }
    const t4 = now();
    this.frameIndex++;
    this.out.vad = vad;
    this.out.vadProb = vadProb;
    this.out.frameSnrDb = frameSnrDb;
    this.out.gateGain = gg;
    this.out.timing = { stage1Ms: t1 - t0, stage2Ms: t2 - t1, stage3Ms: t3 - t2, stage4Ms: t4 - t3, totalMs: t4 - t0 };
    return this.out;
  }
}

// ---------------------------------------------------------------------------
// Offline helpers
// ---------------------------------------------------------------------------

export interface ProcessedSignal {
  output: Float32Array;
  frames: { vad: boolean; gateGain: number; timing: StageTimings; frameSnrDb: number }[];
}

/** Run a signal hop-by-hop through a fresh engine. Output is delayed by OLA_DELAY samples. */
export function processSignal(engine: DenoiseEngine, input: Float32Array): ProcessedSignal {
  engine.reset();
  const nHops = Math.ceil(input.length / HOP_SIZE);
  const output = new Float32Array((nHops + 1) * HOP_SIZE);
  const frames: ProcessedSignal["frames"] = [];
  const hop = new Float32Array(HOP_SIZE);
  for (let h = 0; h < nHops + 1; h++) {
    hop.fill(0);
    for (let i = 0; i < HOP_SIZE; i++) { const idx = h * HOP_SIZE + i; hop[i] = idx < input.length ? input[idx] : 0; }
    const r = engine.processHop(hop);
    frames.push({ vad: r.vad, gateGain: r.gateGain, timing: { ...r.timing }, frameSnrDb: r.frameSnrDb });
    output.set(r.outputHop, h * HOP_SIZE);
  }
  return { output, frames };
}

// ---------------------------------------------------------------------------
// Metrics (computed from actual signal output)
// ---------------------------------------------------------------------------

/**
 * SNR (dB) of `test` against clean reference `clean`. The test signal is delayed by
 * `offset` samples (OLA delay). A single least-squares scalar compensates global
 * level only (never phase). Evaluated over [start, end) of the reference.
 */
export function snrDb(clean: Float32Array, test: Float32Array, offset: number, start = 0, end = clean.length): number {
  let cc = 0, ct = 0;
  for (let i = start; i < end; i++) { const c = clean[i]; const t = test[i + offset] ?? 0; cc += c * c; ct += c * t; }
  const g = ct / (cc + EPS);
  if (g <= 0) return -99;
  let s = 0, e = 0;
  for (let i = start; i < end; i++) {
    const c = clean[i];
    const d = (test[i + offset] ?? 0) / g - c;
    s += c * c; e += d * d;
  }
  return 10 * Math.log10((s + EPS) / (e + EPS));
}

/** Segmental SNR (dB): mean over 32 ms speech-active segments, clipped to [-10, 35] dB. */
export function segmentalSnrDb(clean: Float32Array, test: Float32Array, offset: number, segLen = 512): number {
  let cc = 0, ct = 0;
  for (let i = 0; i < clean.length; i++) { cc += clean[i] * clean[i]; ct += clean[i] * (test[i + offset] ?? 0); }
  const g = ct / (cc + EPS);
  let maxE = 0;
  const energies: number[] = [];
  for (let s = 0; s + segLen <= clean.length; s += segLen) {
    let e = 0; for (let i = 0; i < segLen; i++) e += clean[s + i] * clean[s + i];
    energies.push(e); if (e > maxE) maxE = e;
  }
  let sum = 0, n = 0;
  energies.forEach((e, idx) => {
    if (e < maxE * 1e-3) return;
    const s0 = idx * segLen;
    let sig = 0, err = 0;
    for (let i = 0; i < segLen; i++) { const c = clean[s0 + i]; sig += c * c; const d = (test[s0 + i + offset] ?? 0) / g - c; err += d * d; }
    const v = 10 * Math.log10((sig + EPS) / (err + EPS));
    sum += Math.max(-10, Math.min(35, v)); n++;
  });
  return n ? sum / n : 0;
}

/** Log-spectral distance (dB) between clean reference and level-aligned estimate over speech-active frames. Lower is better. */
export function logSpectralDistanceDb(clean: Float32Array, test: Float32Array, offset: number): number {
  const fft = new FFT(FFT_SIZE);
  const win = hannWindow();
  let cc = 0, ct = 0;
  for (let i = 0; i < clean.length; i++) { cc += clean[i] * clean[i]; ct += clean[i] * (test[i + offset] ?? 0); }
  const g = ct / (cc + EPS);
  const fr = new Float64Array(FFT_SIZE), re = new Float64Array(FFT_SIZE), im = new Float64Array(FFT_SIZE);
  const pr = new Float64Array(NUM_BINS);
  const frameE: number[] = [];
  for (let s = 0; s + FFT_SIZE <= clean.length; s += HOP_SIZE) {
    let e = 0; for (let i = 0; i < FFT_SIZE; i++) e += clean[s + i] * clean[s + i];
    frameE.push(e);
  }
  const maxE = Math.max(...frameE);
  let sum = 0, n = 0;
  for (let fi = 0; fi < frameE.length; fi++) {
    if (frameE[fi] < maxE * 1e-3) continue;
    const s = fi * HOP_SIZE;
    for (let i = 0; i < FFT_SIZE; i++) fr[i] = clean[s + i] * win[i];
    re.set(fr); im.fill(0); fft.transform(re, im, false);
    let maxPr = 0;
    for (let k = 0; k < NUM_BINS; k++) { pr[k] = re[k] * re[k] + im[k] * im[k]; if (pr[k] > maxPr) maxPr = pr[k]; }
    for (let i = 0; i < FFT_SIZE; i++) fr[i] = ((test[s + i + offset] ?? 0) / g) * win[i];
    re.set(fr); im.fill(0); fft.transform(re, im, false);
    let acc = 0;
    const floor = maxPr * 1e-10;
    for (let k = 0; k < NUM_BINS; k++) {
      const pe = re[k] * re[k] + im[k] * im[k];
      const d = 10 * Math.log10(Math.max(pr[k], floor)) - 10 * Math.log10(Math.max(pe, floor));
      acc += d * d;
    }
    sum += Math.sqrt(acc / NUM_BINS); n++;
  }
  return n ? sum / n : 0;
}

/**
 * Speech-frame retention (%): fraction of clean speech-active frames (reference frame
 * energy above -40 dB rel. max) whose output frame energy, after global level alignment,
 * stays within 10 dB of the reference frame energy. Hard gating of quiet syllables
 * drives this down.
 */
export function speechFrameRetention(clean: Float32Array, test: Float32Array, offset: number, speechMask?: boolean[]): { retention: number; quietRetention: number; frames: number; quietFrames: number } {
  let cc = 0, ct = 0;
  for (let i = 0; i < clean.length; i++) { cc += clean[i] * clean[i]; ct += clean[i] * (test[i + offset] ?? 0); }
  const g = ct / (cc + EPS);
  const refE: number[] = [], outE: number[] = [];
  for (let s = 0; s + HOP_SIZE <= clean.length; s += HOP_SIZE) {
    let a = 0, b = 0;
    for (let i = 0; i < HOP_SIZE; i++) { a += clean[s + i] * clean[s + i]; const t = (test[s + i + offset] ?? 0) / g; b += t * t; }
    refE.push(a); outE.push(b);
  }
  const maxE = Math.max(...refE);
  const active = refE.map((e, i) => (speechMask ? speechMask[i] : e > maxE * 1e-4));
  const activeE = refE.filter((_, i) => active[i]).sort((a, b) => a - b);
  const quietCut = activeE[Math.floor(activeE.length * 0.35)] ?? 0; // quietest 35 % of speech frames
  let kept = 0, total = 0, qKept = 0, qTotal = 0;
  for (let i = 0; i < refE.length; i++) {
    if (!active[i]) continue;
    const ok = outE[i] > refE[i] * 0.1; // within 10 dB
    total++; if (ok) kept++;
    if (refE[i] <= quietCut) { qTotal++; if (ok) qKept++; }
  }
  return { retention: total ? (100 * kept) / total : 0, quietRetention: qTotal ? (100 * qKept) / qTotal : 0, frames: total, quietFrames: qTotal };
}
