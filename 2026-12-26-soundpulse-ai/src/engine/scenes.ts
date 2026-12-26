import { mulberry32, gaussian } from "./rng";
import { SAMPLE_RATE as SR, SCENE_SECONDS, type GroundTruthEvent, type Scene, type SceneDef } from "./types";

export const SCENES: SceneDef[] = [
  { id: "clap", name: "Smart-Home Clap & Double-Clap", seed: 1201, target: "clap",
    description: "Sharp broadband claps and double-claps over loud conversational TV / speech distraction." },
  { id: "glass", name: "Glass-Break & Intrusion Alert", seed: 2302, target: "glass",
    description: "3.5–7 kHz glass-break bursts with sparkling shard decay over low-frequency street traffic." },
  { id: "siren", name: "Emergency Siren & Smoke-Alarm Sweep", seed: 3403, target: "siren",
    description: "Harmonic FM emergency siren and 3.1 kHz smoke-alarm beeps over rain / wind noise." },
  { id: "knock", name: "Door-Knock Impulse Pattern", seed: 4504, target: "knock",
    description: "250–900 Hz woody damped door knocks (singles and knock-knock patterns) over 60 Hz AC hum." },
  { id: "office", name: "Office Speech & HVAC (Control)", seed: 5605, target: null,
    description: "Control scene: loud varied speech, keyboard/pen clicks and HVAC fan hum — 0 true anomaly events." },
];

const N = SR * SCENE_SECONDS;

function addNoiseFloor(x: Float32Array, rand: () => number, amp: number) {
  for (let i = 0; i < x.length; i++) x[i] += amp * gaussian(rand);
}

/** Voiced/unvoiced synthetic speech: glottal pulse train through 3 formant resonators, syllable-rate envelope. */
function synthSpeech(rand: () => number, opts: { amp: number; f0: number; pauseProb: number; tv?: boolean }): Float32Array {
  const x = new Float32Array(N);
  const vowels = [
    [730, 1090, 2440], [270, 2290, 3010], [300, 870, 2240], [530, 1840, 2480], [660, 1720, 2410], [490, 1350, 1690],
  ];
  let phase = 0;
  let f0 = opts.f0;
  let formants = vowels[0];
  let target = vowels[0];
  // resonator states
  const y1 = [0, 0], y2 = [0, 0], y3 = [0, 0];
  const res = (inp: number, f: number, bw: number, st: number[]) => {
    const r = Math.exp((-Math.PI * bw) / SR);
    const c = 2 * r * Math.cos((2 * Math.PI * f) / SR);
    const y = inp + c * st[0] - r * r * st[1];
    st[1] = st[0]; st[0] = y;
    return y * (1 - r);
  };
  let segLeft = 0;
  let voiced = true;
  let env = 0, envTarget = 0;
  let syllable = 0;
  let pause = false;
  let pauseLeft = 0;
  const tvPhase = rand() * 6.28;
  for (let i = 0; i < N; i++) {
    if (segLeft <= 0) {
      segLeft = Math.floor(SR * (0.06 + rand() * 0.14));
      target = vowels[Math.floor(rand() * vowels.length)];
      voiced = rand() > 0.25;
      syllable++;
      if (pauseLeft <= 0 && rand() < opts.pauseProb) { pause = true; pauseLeft = Math.floor(SR * (0.15 + rand() * 0.5)); }
    }
    segLeft--;
    if (pause) { pauseLeft--; if (pauseLeft <= 0) pause = false; }
    for (let k = 0; k < 3; k++) formants[k] += 0.002 * (target[k] - formants[k]);
    const t = i / SR;
    f0 = opts.f0 * (1 + 0.12 * Math.sin(2 * Math.PI * 0.7 * t) + 0.05 * Math.sin(2 * Math.PI * 2.3 * t));
    let src: number;
    phase += f0 / SR;
    if (phase >= 1) phase -= 1;
    if (voiced) {
      // Rosenberg-like glottal pulse
      const p = phase;
      src = p < 0.4 ? 0.5 * (1 - Math.cos((Math.PI * p) / 0.4)) : p < 0.6 ? Math.cos((Math.PI * (p - 0.4)) / 0.4) : 0;
      src = (src - 0.3) * 1.2;
    } else {
      src = 0.35 * gaussian(rand);
    }
    const a = res(src, formants[0], 80, y1) + 0.5 * res(src, formants[1], 110, y2) + 0.25 * res(src, formants[2], 160, y3);
    // syllable envelope ~4 Hz
    envTarget = pause ? 0 : 0.55 + 0.45 * Math.max(0, Math.sin(2 * Math.PI * 4.2 * t + syllable));
    env += 0.004 * (envTarget - env);
    let s = a * env;
    if (opts.tv) s *= 0.85 + 0.15 * Math.sin(2 * Math.PI * 0.2 * t + tvPhase);
    x[i] = s;
  }
  // normalize to target RMS over active parts
  let e = 0; for (let i = 0; i < N; i++) e += x[i] * x[i];
  const rms = Math.sqrt(e / N) || 1;
  const g = opts.amp / rms;
  for (let i = 0; i < N; i++) x[i] *= g;
  return x;
}

function mix(dst: Float32Array, src: Float32Array, gain = 1) {
  for (let i = 0; i < dst.length; i++) dst[i] += gain * src[i];
}

/** Sharp broadband clap: ~1 ms attack, 12–25 ms exponential decay, slight HF emphasis. */
function addClap(x: Float32Array, rand: () => number, t0: number, amp: number) {
  const start = Math.floor(t0 * SR);
  const len = Math.floor(SR * 0.08);
  const tau = 0.012 + rand() * 0.013;
  let prev = 0;
  for (let k = 0; k < len && start + k < N; k++) {
    const t = k / SR;
    const atk = Math.min(1, t / 0.0008);
    const env = atk * Math.exp(-t / tau);
    const n = gaussian(rand);
    const hp = n - 0.5 * prev; prev = n; // mild HF emphasis
    x[start + k] += amp * env * hp;
  }
}

/** Glass break: initial crack + sparkling shard impacts, 3.5–7 kHz resonances, ~0.6 s decay. */
function addGlass(x: Float32Array, rand: () => number, t0: number, amp: number) {
  const start = Math.floor(t0 * SR);
  const len = Math.floor(SR * 0.9);
  // initial crack: short broadband burst with HF emphasis
  let prev = 0;
  for (let k = 0; k < Math.floor(SR * 0.03); k++) {
    const t = k / SR;
    const n = gaussian(rand);
    const hp = n - 0.85 * prev; prev = n;
    x[start + k] += amp * 0.9 * Math.exp(-t / 0.006) * hp;
  }
  // shards: damped sinusoids 3.5–7 kHz at random times, density decaying
  const shards = 45 + Math.floor(rand() * 25);
  for (let s = 0; s < shards; s++) {
    const ts = 0.01 + Math.pow(rand(), 1.6) * 0.75;
    const f = 3500 + rand() * 3500;
    const tau = 0.004 + rand() * 0.02;
    const a = amp * (0.25 + rand() * 0.6) * Math.exp(-ts / 0.35);
    const ph = rand() * 6.28;
    const st = start + Math.floor(ts * SR);
    const len2 = Math.floor(SR * tau * 6);
    for (let k = 0; k < len2 && st + k < N && k < len; k++) {
      const t = k / SR;
      x[st + k] += a * Math.exp(-t / tau) * Math.sin(2 * Math.PI * f * t + ph);
    }
  }
  // tinkle noise tail, high-passed
  let p2 = 0;
  for (let k = Math.floor(SR * 0.01); k < len && start + k < N; k++) {
    const t = k / SR;
    const n = gaussian(rand);
    const hp = n - 0.9 * p2; p2 = n;
    x[start + k] += amp * 0.12 * Math.exp(-t / 0.25) * hp;
  }
}

/** Woody door knock: damped modes 250–900 Hz, ~40–90 ms decay. */
function addKnock(x: Float32Array, rand: () => number, t0: number, amp: number) {
  const start = Math.floor(t0 * SR);
  const modes = [250 + rand() * 150, 450 + rand() * 200, 700 + rand() * 200];
  const gains = [1, 0.6, 0.35];
  const taus = [0.05 + rand() * 0.04, 0.03 + rand() * 0.02, 0.015 + rand() * 0.01];
  const len = Math.floor(SR * 0.3);
  for (let m = 0; m < 3; m++) {
    const ph = rand() * 6.28;
    for (let k = 0; k < len && start + k < N; k++) {
      const t = k / SR;
      const atk = Math.min(1, t / 0.0015);
      x[start + k] += amp * gains[m] * atk * Math.exp(-t / taus[m]) * Math.sin(2 * Math.PI * modes[m] * t + ph);
    }
  }
  // knuckle contact click (very short, weak)
  for (let k = 0; k < 24 && start + k < N; k++) x[start + k] += amp * 0.15 * gaussian(rand) * Math.exp(-k / 6);
}

/** Harmonic FM emergency siren (wail), fundamental sweeping ~600–1200 Hz. */
function addSiren(x: Float32Array, t0: number, t1: number, amp: number, rate: number) {
  const s = Math.floor(t0 * SR), e = Math.min(N, Math.floor(t1 * SR));
  let ph = 0;
  for (let i = s; i < e; i++) {
    const t = (i - s) / SR;
    const sweep = 0.5 + 0.5 * Math.sin(2 * Math.PI * rate * t - Math.PI / 2);
    const f = 600 + 600 * sweep;
    ph += (2 * Math.PI * f) / SR;
    const fadeIn = Math.min(1, t / 0.15), fadeOut = Math.min(1, (e - i) / SR / 0.15);
    const tone = Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph) + 0.15 * Math.sin(4 * ph);
    x[i] += amp * fadeIn * fadeOut * tone * 0.6;
  }
}

/** Smoke alarm: 3.1 kHz beeps, 3 beeps of 0.5 s with 0.5 s gaps (temporal-3 pattern), repeated. */
function addSmokeAlarm(x: Float32Array, truth: GroundTruthEvent[], t0: number, groups: number, amp: number) {
  for (let g = 0; g < groups; g++) {
    for (let b = 0; b < 3; b++) {
      const ts = t0 + g * 4.5 + b * 1.0;
      truth.push({ time: ts, cls: "siren", note: "smoke-alarm beep" });
      const s = Math.floor(ts * SR);
      const len = Math.floor(SR * 0.5);
      for (let k = 0; k < len && s + k < N; k++) {
        const t = k / SR;
        const env = Math.min(1, t / 0.005, (len - k) / SR / 0.005);
        x[s + k] += amp * env * (Math.sin(2 * Math.PI * 3100 * t) + 0.3 * Math.sin(2 * Math.PI * 9300 * t > Math.PI ? 0 : 2 * Math.PI * 6200 * t));
      }
    }
  }
}

function addTraffic(x: Float32Array, rand: () => number, amp: number) {
  // low-passed noise + engine harmonics with slow amplitude modulation, occasional passing-car swell
  let lp1 = 0, lp2 = 0;
  let ph = 0;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const n = gaussian(rand);
    lp1 += 0.06 * (n - lp1);
    lp2 += 0.06 * (lp1 - lp2);
    ph += (2 * Math.PI * (70 + 15 * Math.sin(2 * Math.PI * 0.1 * t))) / SR;
    const swell = 0.6 + 0.4 * Math.sin(2 * Math.PI * 0.08 * t) ** 2 + 0.5 * Math.exp(-((t - 6) ** 2) / 2);
    x[i] += amp * swell * (6 * lp2 + 0.25 * Math.sin(ph) + 0.1 * Math.sin(2 * ph));
  }
}

function addRainWind(x: Float32Array, rand: () => number, amp: number) {
  let lp = 0;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const n = gaussian(rand);
    lp += 0.3 * (n - lp);
    let s = 0.5 * n + 0.5 * lp; // rain hiss
    // wind: slow modulated low noise
    s += 0.8 * Math.sin(2 * Math.PI * 0.13 * t) * lp;
    // raindrop ticks
    if (rand() < 0.002) s += 2 * gaussian(rand);
    x[i] += amp * s;
  }
}

function addHum(x: Float32Array, amp: number, f = 60) {
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    x[i] += amp * (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(2 * Math.PI * 2 * f * t) + 0.2 * Math.sin(2 * Math.PI * 3 * f * t));
  }
}

function addHvac(x: Float32Array, rand: () => number, amp: number) {
  let lp = 0;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    lp += 0.15 * (gaussian(rand) - lp);
    x[i] += amp * ((0.8 + 0.2 * Math.sin(2 * Math.PI * 0.05 * t)) * 2.2 * lp + 0.3 * Math.sin(2 * Math.PI * 120 * t) + 0.15 * Math.sin(2 * Math.PI * 240 * t));
  }
}

/** Keyboard / pen clicks: short mid/high clicks — impulsive distractors in the control scene. */
function addClick(x: Float32Array, rand: () => number, t0: number, amp: number) {
  const s = Math.floor(t0 * SR);
  const f = 1500 + rand() * 2500;
  for (let k = 0; k < 200 && s + k < N; k++) {
    const t = k / SR;
    x[s + k] += amp * Math.exp(-t / 0.003) * (Math.sin(2 * Math.PI * f * t) + 0.5 * gaussian(rand));
  }
}

function normalize(x: Float32Array, peak = 0.95) {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  if (m > peak) { const g = peak / m; for (let i = 0; i < x.length; i++) x[i] *= g; }
}

export function generateScene(def: SceneDef): Scene {
  const rand = mulberry32(def.seed);
  const x = new Float32Array(N);
  const truth: GroundTruthEvent[] = [];
  addNoiseFloor(x, rand, 0.002);

  if (def.id === "clap") {
    mix(x, synthSpeech(rand, { amp: 0.07, f0: 140, pauseProb: 0.08, tv: true }));
    mix(x, synthSpeech(rand, { amp: 0.04, f0: 210, pauseProb: 0.15, tv: true }));
    // single claps and double-claps
    const plan: { t: number; dbl: boolean }[] = [
      { t: 0.9, dbl: false }, { t: 2.3, dbl: true }, { t: 4.1, dbl: false }, { t: 5.6, dbl: true },
      { t: 7.4, dbl: false }, { t: 8.9, dbl: true }, { t: 10.6, dbl: false },
    ];
    for (const p of plan) {
      const amp = 0.55 + rand() * 0.3;
      addClap(x, rand, p.t, amp);
      truth.push({ time: p.t, cls: "clap", note: p.dbl ? "double-clap (1st)" : "single clap" });
      if (p.dbl) {
        const gap = 0.18 + rand() * 0.14;
        addClap(x, rand, p.t + gap, amp * (0.85 + rand() * 0.15));
        truth.push({ time: p.t + gap, cls: "clap", note: "double-clap (2nd)" });
      }
    }
  } else if (def.id === "glass") {
    addTraffic(x, rand, 0.06);
    for (const t of [1.2, 3.4, 5.9, 8.1, 10.3]) {
      addGlass(x, rand, t, 0.45 + rand() * 0.25);
      truth.push({ time: t, cls: "glass", note: "glass break" });
    }
  } else if (def.id === "siren") {
    addRainWind(x, rand, 0.035);
    addSiren(x, 0.8, 4.6, 0.22, 0.35);
    truth.push({ time: 0.8, cls: "siren", note: "siren onset" });
    addSmokeAlarm(x, truth, 5.6, 1, 0.25);
    addSiren(x, 10.0, 11.9, 0.2, 0.6);
    truth.push({ time: 10.0, cls: "siren", note: "siren onset" });
  } else if (def.id === "knock") {
    addHum(x, 0.03);
    const plan: number[][] = [[0.8], [2.4, 2.75, 3.1], [4.8, 5.15], [6.9], [8.3, 8.62, 8.95], [10.7]];
    for (const grp of plan) for (const t of grp) {
      addKnock(x, rand, t, 0.45 + rand() * 0.25);
      truth.push({ time: t, cls: "knock", note: grp.length > 1 ? "knock pattern" : "single knock" });
    }
  } else {
    addHvac(x, rand, 0.03);
    mix(x, synthSpeech(rand, { amp: 0.09, f0: 125, pauseProb: 0.1 }));
    mix(x, synthSpeech(rand, { amp: 0.06, f0: 220, pauseProb: 0.2 }));
    for (let t = 0.5; t < SCENE_SECONDS - 0.3; t += 0.25 + rand() * 0.6) addClick(x, rand, t, 0.08 + rand() * 0.12);
  }
  normalize(x);
  truth.sort((a, b) => a.time - b.time);
  return { def, samples: x, truth };
}

export function generateAllScenes(): Scene[] {
  return SCENES.map(generateScene);
}
