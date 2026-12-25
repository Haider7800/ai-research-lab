/**
 * Synthetic acoustic scene generator — deterministic, seeded.
 *
 * Speech: source–filter model. Glottal pulse train (Rosenberg-like) with an F0
 * contour, shaped by three time-varying formant resonators (vowels), plus
 * fricative bursts (band-passed noise), quiet syllables and pauses.
 *
 * Noise environments are scaled to a target input SNR relative to the active
 * speech power of the clean reference.
 */
import { SAMPLE_RATE, HOP_SIZE } from "./dsp";

export type SceneId = "espresso" | "babble" | "traffic" | "office" | "studio";

export interface SceneInfo {
  id: SceneId;
  name: string;
  targetSnrDb: number;
  description: string;
  transcript: string;
}

export const SCENES: SceneInfo[] = [
  { id: "espresso", name: "Espresso Steam & Grinder Rush", targetSnrDb: 0, description: "Broadband 2.5–7.5 kHz steam hiss + coffee-grinder bursts", transcript: "Can I get a large oat latte with an extra shot please" },
  { id: "babble", name: "Crowded Cafe Babble", targetSnrDb: 3, description: "Multi-talker speech-shaped chatter + cup clinks", transcript: "Meet me at the corner table near the window at noon" },
  { id: "traffic", name: "Street Traffic & AC Hum", targetSnrDb: 2, description: "50/60 Hz mains hum + 120–400 Hz rumble + horn transients", transcript: "Turn left at the traffic light and call me when you arrive" },
  { id: "office", name: "Open-Office Keyboard & Fan", targetSnrDb: 5, description: "Impulsive key clicks + steady fan spectrum", transcript: "Please send the project report before the Friday review" },
  { id: "studio", name: "Quiet Studio Speech (Control)", targetSnrDb: 24, description: "Clean speech control: checks for distortion and quiet-syllable clipping", transcript: "The quick brown fox jumps over the lazy dog" },
];

export interface Scene {
  info: SceneInfo;
  clean: Float32Array;
  noise: Float32Array;
  noisy: Float32Array;
  /** Per-hop ground-truth speech activity (clean hop energy above -45 dB rel. max). */
  speechMask: boolean[];
  inputSnrDb: number;
  durationSec: number;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rng: () => number): number {
  let u = 0, v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

class Resonator {
  private y1 = 0; private y2 = 0; private b0 = 1; private a1 = 0; private a2 = 0;
  set(freq: number, bw: number): void {
    const r = Math.exp((-Math.PI * bw) / SAMPLE_RATE);
    const th = (2 * Math.PI * freq) / SAMPLE_RATE;
    this.a1 = -2 * r * Math.cos(th); this.a2 = r * r;
    this.b0 = 1 + this.a1 + this.a2; // unity gain at DC-ish; fine for shaping
  }
  process(x: number): number {
    const y = this.b0 * x - this.a1 * this.y1 - this.a2 * this.y2;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

// Vowel formants (F1, F2, F3) in Hz
const VOWELS: [number, number, number][] = [
  [730, 1090, 2440], // a
  [270, 2290, 3010], // i
  [300, 870, 2240], // u
  [530, 1840, 2480], // e
  [570, 840, 2410], // o
  [660, 1720, 2410], // ae
];

interface Segment { kind: "vowel" | "fric" | "quiet" | "pause" | "nasal"; dur: number; vowel: number; amp: number }

function buildUtterance(rng: () => number): Segment[] {
  const segs: Segment[] = [];
  const nWords = 9 + Math.floor(rng() * 3);
  segs.push({ kind: "pause", dur: 0.35, vowel: 0, amp: 0 });
  for (let w = 0; w < nWords; w++) {
    const syl = 1 + Math.floor(rng() * 3);
    for (let s = 0; s < syl; s++) {
      const r = rng();
      if (r < 0.3) segs.push({ kind: "fric", dur: 0.06 + rng() * 0.07, vowel: 0, amp: 0.25 + rng() * 0.15 });
      else if (r < 0.42) segs.push({ kind: "nasal", dur: 0.05 + rng() * 0.04, vowel: 0, amp: 0.35 });
      const quiet = rng() < 0.28 || s === syl - 1 && rng() < 0.5;
      segs.push({
        kind: quiet ? "quiet" : "vowel",
        dur: 0.09 + rng() * 0.13,
        vowel: Math.floor(rng() * VOWELS.length),
        amp: quiet ? 0.12 + rng() * 0.08 : 0.7 + rng() * 0.3,
      });
    }
    segs.push({ kind: "pause", dur: w % 3 === 2 ? 0.3 + rng() * 0.25 : 0.06 + rng() * 0.08, vowel: 0, amp: 0 });
  }
  segs.push({ kind: "pause", dur: 0.4, vowel: 0, amp: 0 });
  return segs;
}

export function synthSpeech(seed: number): { speech: Float32Array; mask: boolean[] } {
  const rng = mulberry32(seed);
  const segs = buildUtterance(rng);
  const total = segs.reduce((a, s) => a + s.dur, 0);
  const n = Math.ceil(total * SAMPLE_RATE);
  const out = new Float32Array(n);
  const f1 = new Resonator(), f2 = new Resonator(), f3 = new Resonator();
  let phase = 0;
  let t = 0;
  let prevF: [number, number, number] = VOWELS[0];
  let lp = 0;
  for (const seg of segs) {
    const len = Math.round(seg.dur * SAMPLE_RATE);
    const target = VOWELS[seg.vowel];
    for (let i = 0; i < len && t < n; i++, t++) {
      const time = t / SAMPLE_RATE;
      const frac = i / len;
      // smooth amplitude envelope with 12 ms ramps
      const ramp = Math.min(1, i / (0.012 * SAMPLE_RATE), (len - i) / (0.012 * SAMPLE_RATE));
      const f0 = 115 + 18 * Math.sin(2 * Math.PI * 0.7 * time) + 6 * Math.sin(2 * Math.PI * 2.3 * time);
      phase += f0 / SAMPLE_RATE;
      let glottal = 0;
      if (phase >= 1) {
        phase -= 1;
      }
      // Rosenberg glottal pulse
      const tp = 0.4, tn = 0.16;
      if (phase < tp) glottal = 0.5 * (1 - Math.cos((Math.PI * phase) / tp));
      else if (phase < tp + tn) glottal = Math.cos((Math.PI * (phase - tp)) / (2 * tn));
      let x = 0;
      if (seg.kind === "vowel" || seg.kind === "quiet" || seg.kind === "nasal") {
        const cur: [number, number, number] = seg.kind === "nasal" ? [280, 1100, 2200] : target;
        const F: [number, number, number] = [
          prevF[0] + (cur[0] - prevF[0]) * Math.min(1, frac * 3),
          prevF[1] + (cur[1] - prevF[1]) * Math.min(1, frac * 3),
          prevF[2] + (cur[2] - prevF[2]) * Math.min(1, frac * 3),
        ];
        if (i === len - 1) prevF = cur;
        f1.set(F[0], 80); f2.set(F[1], 100); f3.set(F[2], 160);
        const src = glottal - 0.30186; // ~zero-mean Rosenberg pulse (no DC offset)
        x = f3.process(f2.process(f1.process(src))) * (seg.kind === "nasal" ? 0.6 : 1);
        x *= seg.amp * ramp;
      } else if (seg.kind === "fric") {
        const w = gauss(rng);
        lp = 0.6 * lp + 0.4 * w; // crude shaping
        const hp = w - lp;
        x = hp * seg.amp * ramp * 0.5;
      }
      out[t] = x;
    }
  }
  // glottal radiation / lip pre-emphasis (+6 dB/oct) to restore a natural speech spectral tilt
  let prevS = 0;
  for (let i = 0; i < n; i++) { const v = out[i]; out[i] = v - 0.85 * prevS; prevS = v; }
  // remove DC (glottal source offset) and normalise to RMS 0.1 over active samples
  let mean = 0;
  for (let i = 0; i < n; i++) mean += out[i];
  mean /= n;
  for (let i = 0; i < n; i++) out[i] -= mean;
  let s = 0, c = 0;
  for (let i = 0; i < n; i++) if (Math.abs(out[i]) > 1e-5) { s += out[i] * out[i]; c++; }
  const rms = Math.sqrt(s / Math.max(1, c));
  const g = 0.1 / (rms + 1e-12);
  for (let i = 0; i < n; i++) out[i] *= g;
  return { speech: out, mask: [] };
}

// ---------------- noise generators ----------------

function bandFilterNoise(rng: () => number, n: number, lo: number, hi: number): Float32Array {
  // FFT-free: white noise -> simple cascaded one-pole HP/LP
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = gauss(rng);
  const hpA = Math.exp((-2 * Math.PI * lo) / SAMPLE_RATE);
  const lpA = Math.exp((-2 * Math.PI * hi) / SAMPLE_RATE);
  let hp = 0, prev = 0;
  for (let pass = 0; pass < 2; pass++) {
    hp = 0; prev = 0;
    for (let i = 0; i < n; i++) {
      hp = hpA * (hp + x[i] - prev); prev = x[i];
      x[i] = hp;
    }
  }
  let lp = 0;
  for (let pass = 0; pass < 2; pass++) {
    lp = 0;
    for (let i = 0; i < n; i++) { lp = lpA * lp + (1 - lpA) * x[i]; x[i] = lp; }
  }
  return x;
}

function lowpass(x: Float32Array, fc: number, passes = 2): Float32Array {
  const a = Math.exp((-2 * Math.PI * fc) / SAMPLE_RATE);
  for (let p = 0; p < passes; p++) { let lp = 0; for (let i = 0; i < x.length; i++) { lp = a * lp + (1 - a) * x[i]; x[i] = lp; } }
  return x;
}

function espressoNoise(rng: () => number, n: number): Float32Array {
  const hiss = bandFilterNoise(rng, n, 2500, 7500);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const swell = 0.75 + 0.25 * Math.sin(2 * Math.PI * 0.35 * t);
    out[i] = hiss[i] * swell;
  }
  // grinder bursts: amplitude-modulated broadband bursts
  const burst = bandFilterNoise(rng, n, 800, 6000);
  let pos = Math.floor(0.8 * SAMPLE_RATE);
  while (pos < n) {
    const len = Math.floor((0.5 + rng() * 0.6) * SAMPLE_RATE);
    for (let i = 0; i < len && pos + i < n; i++) {
      const env = Math.sin((Math.PI * i) / len);
      const chop = 0.7 + 0.3 * Math.sin((2 * Math.PI * 45 * i) / SAMPLE_RATE);
      out[pos + i] += 2.2 * burst[pos + i] * env * chop;
    }
    pos += len + Math.floor((1.2 + rng() * 1.5) * SAMPLE_RATE);
  }
  return out;
}

function babbleNoise(rng: () => number, n: number): Float32Array {
  const out = new Float32Array(n);
  // 6 interfering talkers, each a modulated speech-shaped noise with syllabic envelope
  for (let tk = 0; tk < 6; tk++) {
    const src = new Float32Array(n);
    for (let i = 0; i < n; i++) src[i] = gauss(rng);
    const shaped = lowpass(src, 500 + rng() * 400, 1);
    const r1 = new Resonator(), r2 = new Resonator();
    const v = VOWELS[Math.floor(rng() * VOWELS.length)];
    r1.set(v[0] * (0.9 + rng() * 0.3), 150); r2.set(v[1] * (0.9 + rng() * 0.2), 200);
    const rate = 2.5 + rng() * 2.5, ph = rng() * 6.28;
    for (let i = 0; i < n; i++) {
      const t = i / SAMPLE_RATE;
      const env = Math.max(0, Math.sin(2 * Math.PI * rate * t + ph)) ** 1.5 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.3 * t + tk));
      const y = r2.process(r1.process(shaped[i])) + 0.3 * shaped[i];
      out[i] += y * env;
    }
  }
  // cup clinks: decaying high-frequency sinusoids
  let pos = Math.floor(0.5 * SAMPLE_RATE);
  while (pos < n) {
    const f = 2200 + rng() * 3000;
    const len = Math.floor(0.12 * SAMPLE_RATE);
    for (let i = 0; i < len && pos + i < n; i++) {
      out[pos + i] += 0.0 + 3 * Math.exp(-i / (0.02 * SAMPLE_RATE)) * Math.sin((2 * Math.PI * f * i) / SAMPLE_RATE) * 0.02 * 50;
    }
    pos += Math.floor((0.7 + rng() * 1.3) * SAMPLE_RATE);
  }
  return out;
}

function trafficNoise(rng: () => number, n: number): Float32Array {
  const rumbleSrc = new Float32Array(n);
  for (let i = 0; i < n; i++) rumbleSrc[i] = gauss(rng);
  const rumble = bandFilterNoiseFrom(rumbleSrc, 40, 400);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const hum = 0.9 * Math.sin(2 * Math.PI * 50 * t) + 0.5 * Math.sin(2 * Math.PI * 100 * t + 0.3) + 0.6 * Math.sin(2 * Math.PI * 60 * t + 1.1) + 0.3 * Math.sin(2 * Math.PI * 120 * t);
    const pass = 0.7 + 0.3 * Math.sin(2 * Math.PI * 0.2 * t);
    out[i] = rumble[i] * pass + 0.0 * hum;
    out[i] += hum * rmsOf(rumble) * 0.8;
  }
  // horn transients: harmonic bursts around 400-500 Hz
  let pos = Math.floor(1.0 * SAMPLE_RATE);
  while (pos < n) {
    const len = Math.floor((0.3 + rng() * 0.3) * SAMPLE_RATE);
    const f = 400 + rng() * 120;
    const amp = rmsOf(out) * 3;
    for (let i = 0; i < len && pos + i < n; i++) {
      const env = Math.min(1, i / 400, (len - i) / 400);
      const tt = i / SAMPLE_RATE;
      out[pos + i] += amp * env * (Math.sin(2 * Math.PI * f * tt) + 0.5 * Math.sin(2 * Math.PI * 2 * f * tt) + 0.25 * Math.sin(2 * Math.PI * 3 * f * tt));
    }
    pos += len + Math.floor((1.5 + rng() * 2) * SAMPLE_RATE);
  }
  return out;
}

function bandFilterNoiseFrom(src: Float32Array, lo: number, hi: number): Float32Array {
  const x = Float32Array.from(src);
  const n = x.length;
  const hpA = Math.exp((-2 * Math.PI * lo) / SAMPLE_RATE);
  let hp = 0, prev = 0;
  for (let i = 0; i < n; i++) { hp = hpA * (hp + x[i] - prev); prev = x[i]; x[i] = hp; }
  return lowpass(x, hi, 2);
}

function officeNoise(rng: () => number, n: number): Float32Array {
  const fanSrc = new Float32Array(n);
  for (let i = 0; i < n; i++) fanSrc[i] = gauss(rng);
  const fan = bandFilterNoiseFrom(fanSrc, 100, 1800);
  const out = new Float32Array(n);
  const fr = rmsOf(fan);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    out[i] = fan[i] + fr * 0.25 * Math.sin(2 * Math.PI * 180 * t);
  }
  // key clicks: short damped noise bursts
  let pos = Math.floor(0.3 * SAMPLE_RATE);
  const clickAmp = fr * 25;
  while (pos < n) {
    const len = Math.floor(0.012 * SAMPLE_RATE);
    for (let i = 0; i < len && pos + i < n; i++) {
      out[pos + i] += clickAmp * Math.exp(-i / (0.002 * SAMPLE_RATE)) * gauss(rng) * (rng() < 0.5 ? 1 : 0.6);
    }
    pos += Math.floor((0.08 + rng() * 0.2) * SAMPLE_RATE);
  }
  return out;
}

function studioNoise(rng: () => number, n: number): Float32Array {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = gauss(rng);
  return lowpass(x, 6000, 1);
}

function rmsOf(x: Float32Array): number {
  let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
}

const SCENE_SEED: Record<SceneId, number> = { espresso: 101, babble: 202, traffic: 303, office: 404, studio: 505 };

/**
 * Generate a scene. `noiseLevelDb` offsets the target noise level (0 = scene default).
 */
export function generateScene(id: SceneId, noiseLevelDb = 0, seedOffset = 0): Scene {
  const info = SCENES.find((s) => s.id === id)!;
  const seed = SCENE_SEED[id] + seedOffset;
  const { speech } = synthSpeech(seed);
  const n = speech.length;
  const rng = mulberry32(seed * 7 + 13);
  let noise: Float32Array;
  switch (id) {
    case "espresso": noise = espressoNoise(rng, n); break;
    case "babble": noise = babbleNoise(rng, n); break;
    case "traffic": noise = trafficNoise(rng, n); break;
    case "office": noise = officeNoise(rng, n); break;
    default: noise = studioNoise(rng, n);
  }
  // active speech power
  let maxHop = 0;
  const hopE: number[] = [];
  for (let s = 0; s + HOP_SIZE <= n; s += HOP_SIZE) {
    let e = 0; for (let i = 0; i < HOP_SIZE; i++) e += speech[s + i] * speech[s + i];
    hopE.push(e / HOP_SIZE); if (e / HOP_SIZE > maxHop) maxHop = e / HOP_SIZE;
  }
  const speechMask = hopE.map((e) => e > maxHop * 10 ** (-45 / 10));
  let sp = 0, sc = 0;
  hopE.forEach((e, i) => { if (speechMask[i]) { sp += e; sc++; } });
  const speechPow = sp / Math.max(1, sc);
  const noisePow = rmsOf(noise) ** 2;
  const targetSnr = info.targetSnrDb - noiseLevelDb;
  const scale = Math.sqrt(speechPow / (noisePow + 1e-20) / 10 ** (targetSnr / 10));
  const noisy = new Float32Array(n);
  const nz = new Float32Array(n);
  for (let i = 0; i < n; i++) { nz[i] = noise[i] * scale; noisy[i] = speech[i] + nz[i]; }
  // measured input SNR over speech-active hops
  let np = 0;
  let s2 = 0;
  for (let s = 0, h = 0; s + HOP_SIZE <= n; s += HOP_SIZE, h++) {
    if (!speechMask[h]) continue;
    for (let i = 0; i < HOP_SIZE; i++) { np += nz[s + i] * nz[s + i]; s2 += speech[s + i] * speech[s + i]; }
  }
  return { info, clean: speech, noise: nz, noisy, speechMask, inputSnrDb: 10 * Math.log10(s2 / np), durationSec: n / SAMPLE_RATE };
}
