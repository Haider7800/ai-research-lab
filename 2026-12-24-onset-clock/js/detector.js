/* Causal onset detector. Same constants and rules as pipeline/onset_clock.py. */

export const DEFAULTS = {
  fs: 256,
  win: 512,
  hop: 64,
  guard: 40,
  hist: 240,
  minHist: 80,
  warmupS: 80,
  persistHops: 16,
  refractoryS: 45,
  spreadCut: 1.7,
  wSpread: 1.2,
  wRhythm: 1.6,
};

function medianSortedCopy(values) {
  const s = Float64Array.from(values);
  s.sort();
  const n = s.length;
  const mid = n >> 1;
  if (n % 2) return s[mid];
  return 0.5 * (s[mid - 1] + s[mid]);
}

function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + len / 2] * wRe - im[i + j + len / 2] * wIm;
        const vIm = re[i + j + len / 2] * wIm + im[i + j + len / 2] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + len / 2] = uRe - vRe;
        im[i + j + len / 2] = uIm - vIm;
        const nextRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextRe;
      }
    }
  }
}

export class CausalBandpass {
  constructor(sos, channels) {
    this.sos = sos;
    this.channels = channels;
    this.z = Array.from({ length: channels }, () =>
      sos.map(() => [0, 0])
    );
    this.primed = false;
  }

  reset() {
    this.z = Array.from({ length: this.channels }, () =>
      this.sos.map(() => [0, 0])
    );
    this.primed = false;
  }

  processSample(channel, x) {
    if (!this.primed && channel === 0) {
      // Match scipy sosfilt_zi(sos) * first sample, applied per channel on its own first sample.
    }
    let y = x;
    const state = this.z[channel];
    for (let s = 0; s < this.sos.length; s++) {
      const [b0, b1, b2, , a1, a2] = this.sos[s];
      const z0 = state[s][0];
      const z1 = state[s][1];
      const out = b0 * y + z0;
      state[s][0] = b1 * y - a1 * out + z1;
      state[s][1] = b2 * y - a2 * out;
      y = out;
    }
    return y;
  }

  prime(firstSamples) {
    // scipy sosfilt_zi: steady-state for a unit step, then scaled by the first sample.
    const zi = sosZi(this.sos);
    for (let c = 0; c < this.channels; c++) {
      for (let s = 0; s < this.sos.length; s++) {
        this.z[c][s][0] = zi[s][0] * firstSamples[c];
        this.z[c][s][1] = zi[s][1] * firstSamples[c];
      }
    }
    this.primed = true;
  }
}

function sosZi(sos) {
  // Equivalent to scipy.signal.sosfilt_zi for a cascade, unit step.
  const zi = [];
  let scale = 1;
  for (let s = 0; s < sos.length; s++) {
    const [b0, b1, b2, , a1, a2] = sos[s];
    // Direct form II transposed initial conditions for a unit step,
    // matching scipy's lfilter_zi on each section, then cascaded.
    const denom = 1 + a1 + a2;
    const y = (b0 + b1 + b2) / denom;
    const z0 = y - b0;
    const z1 = b2 - a2 * y;
    zi.push([z0 * scale, z1 * scale]);
    scale *= y;
  }
  return zi;
}

export class OnsetDetector {
  constructor(config, channels, sos) {
    this.cfg = { ...DEFAULTS, ...config };
    this.channels = channels;
    this.filter = new CausalBandpass(sos, channels);
    this.reset();
  }

  reset() {
    this.filter.reset();
    this.sampleIndex = 0;
    this.ring = Array.from({ length: this.channels }, () => new Float64Array(this.cfg.win));
    this.ringPos = 0;
    this.filled = 0;
    this.hops = [];
    this.llHist = [];
    this.rhythmHist = [];
    this.rmsHist = [];
    this.sinceHop = 0;
    this.hann = new Float64Array(this.cfg.win);
    for (let i = 0; i < this.cfg.win; i++) {
      this.hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (this.cfg.win - 1));
    }
  }

  pushFrame(samples) {
    if (this.sampleIndex === 0) this.filter.prime(samples);
    const filtered = new Float64Array(this.channels);
    for (let c = 0; c < this.channels; c++) {
      filtered[c] = this.filter.processSample(c, samples[c]);
      this.ring[c][this.ringPos] = filtered[c];
    }
    this.ringPos = (this.ringPos + 1) % this.cfg.win;
    this.filled = Math.min(this.cfg.win, this.filled + 1);
    this.sampleIndex += 1;
    this.sinceHop += 1;

    const ready = this.filled === this.cfg.win && (this.sampleIndex - this.cfg.win) % this.cfg.hop === 0;
    if (!ready) return null;
    return this.scoreHop();
  }

  windowChannel(c) {
    const out = new Float64Array(this.cfg.win);
    const start = this.ringPos; // oldest sample
    for (let i = 0; i < this.cfg.win; i++) out[i] = this.ring[c][(start + i) % this.cfg.win];
    return out;
  }

  scoreHop() {
    const C = this.channels;
    const ll = new Float64Array(C);
    const rhythm = new Float64Array(C);
    const rms = new Float64Array(C);
    const n = this.cfg.win;
    const re = new Float64Array(n);
    const im = new Float64Array(n);

    for (let c = 0; c < C; c++) {
      const seg = this.windowChannel(c);
      let sum = 0;
      let sumSq = 0;
      let line = 0;
      for (let i = 0; i < n; i++) {
        sum += seg[i];
        sumSq += seg[i] * seg[i];
        if (i) line += Math.abs(seg[i] - seg[i - 1]);
      }
      ll[c] = line / (n - 1);
      rms[c] = Math.sqrt(sumSq / n);
      const mean = sum / n;
      re.fill(0);
      im.fill(0);
      for (let i = 0; i < n; i++) re[i] = (seg[i] - mean) * this.hann[i];
      fftRadix2(re, im);
      let band = 0;
      let broad = 0;
      // rfft bins 0..n/2
      for (let k = 0; k <= n / 2; k++) {
        const freq = (k * this.cfg.fs) / n;
        const p = re[k] * re[k] + im[k] * im[k];
        if (freq >= 3 && freq <= 12) band += p;
        if (freq >= 1 && freq <= 25) broad += p;
      }
      rhythm[c] = band / (broad + 1e-9);
    }

    this.llHist.push(ll);
    this.rhythmHist.push(rhythm);
    this.rmsHist.push(rms);
    const i = this.llHist.length - 1;
    const t = (i * this.cfg.hop + this.cfg.win) / this.cfg.fs;

    const hop = {
      t,
      onsetScore: 0,
      baseScore: 0,
      focal: 0,
      spread: 0,
      rhythmDelta: 0,
      channelRatio: new Float64Array(C),
      ready: false,
    };

    const a = Math.max(0, i - this.cfg.guard - this.cfg.hist);
    const b = Math.max(0, i - this.cfg.guard);
    if (b - a < this.cfg.minHist) {
      this.hops.push(hop);
      return hop;
    }

    const baseLl = new Float64Array(C);
    const baseR = new Float64Array(C);
    const baseRms = new Float64Array(C);
    for (let c = 0; c < C; c++) {
      const llCol = [];
      const rCol = [];
      const rmsCol = [];
      for (let k = a; k < b; k++) {
        llCol.push(this.llHist[k][c]);
        rCol.push(this.rhythmHist[k][c]);
        rmsCol.push(this.rmsHist[k][c]);
      }
      baseLl[c] = medianSortedCopy(llCol) + 1e-3;
      baseR[c] = medianSortedCopy(rCol);
      baseRms[c] = medianSortedCopy(rmsCol);
    }

    const ratios = new Float64Array(C);
    let spreadCount = 0;
    const rhythmDiff = [];
    for (let c = 0; c < C; c++) {
      ratios[c] = ll[c] / baseLl[c];
      hop.channelRatio[c] = ratios[c];
      if (ratios[c] > this.cfg.spreadCut) spreadCount += 1;
      rhythmDiff.push(rhythm[c] - baseR[c]);
    }
    const ordered = Float64Array.from(ratios);
    ordered.sort();
    const focal = C >= 4
      ? (ordered[C - 4] + ordered[C - 3] + ordered[C - 2]) / 3
      : (ordered[C - 3] + ordered[C - 2] + ordered[C - 1]) / 3;
    const spread = spreadCount / C;
    const rd = medianSortedCopy(rhythmDiff);
    hop.focal = focal;
    hop.spread = spread;
    hop.rhythmDelta = rd;
    hop.onsetScore = (focal - 1) + this.cfg.wSpread * spread + this.cfg.wRhythm * Math.max(rd, 0);
    hop.baseScore = medianSortedCopy(rms) / (medianSortedCopy(baseRms) + 1e-3) - 1;
    hop.ready = true;
    this.hops.push(hop);
    return hop;
  }
}

export function alarmsFromHops(hops, scoreKey, threshold, cfg = DEFAULTS) {
  const alarms = [];
  let run = 0;
  let last = -1e9;
  for (const hop of hops) {
    if (hop.t < cfg.warmupS) {
      run = 0;
      continue;
    }
    const score = hop[scoreKey];
    if (score >= threshold) run += 1;
    else run = 0;
    if (run >= cfg.persistHops && hop.t - last >= cfg.refractoryS) {
      alarms.push(hop.t);
      last = hop.t;
      run = 0;
    }
  }
  return alarms;
}
