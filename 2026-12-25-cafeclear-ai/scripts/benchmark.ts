/**
 * CafeClear AI reproducible benchmark.
 *   npx tsx scripts/benchmark.ts
 * All metrics are computed from the actual DSP output signals of each engine.
 */
import { writeFileSync } from "node:fs";
import os from "node:os";
import {
  CafeClearEngine, NaiveHardGateEngine, processSignal, snrDb, logSpectralDistanceDb, speechFrameRetention,
  OLA_DELAY, HOP_SIZE, FRAME_MS, SAMPLE_RATE, FFT_SIZE, DEFAULT_CAFE_PARAMS, DEFAULT_NAIVE_PARAMS,
} from "../src/engine/dsp";
import { generateScene, SCENES } from "../src/engine/scenes";

const f2 = (v: number) => (v >= 0 ? "+" : "") + v.toFixed(2);
const n2 = (v: number) => v.toFixed(2);

function pct(arr: number[], p: number): number {
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx];
}
const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

interface SceneRow {
  id: string; name: string; durationSec: number;
  inputSnrDb: number;
  naive: { outputSnrDb: number; gainDb: number; lsdDb: number; retention: number; quietRetention: number };
  cafeclear: { outputSnrDb: number; gainDb: number; lsdDb: number; retention: number; quietRetention: number };
}

const rows: SceneRow[] = [];
for (const s of SCENES) {
  const sc = generateScene(s.id);
  const inputSnr = snrDb(sc.clean, sc.noisy, 0);
  const nv = processSignal(new NaiveHardGateEngine(), sc.noisy).output;
  const cc = processSignal(new CafeClearEngine(), sc.noisy).output;
  const mk = (out: Float32Array) => {
    const o = snrDb(sc.clean, out, OLA_DELAY);
    const ret = speechFrameRetention(sc.clean, out, OLA_DELAY, sc.speechMask);
    return { outputSnrDb: o, gainDb: o - inputSnr, lsdDb: logSpectralDistanceDb(sc.clean, out, OLA_DELAY), retention: ret.retention, quietRetention: ret.quietRetention };
  };
  rows.push({ id: s.id, name: s.name, durationSec: sc.durationSec, inputSnrDb: inputSnr, naive: mk(nv), cafeclear: mk(cc) });
}

// ---------------- latency ----------------
interface Lat { s1: number[]; s2: number[]; s3: number[]; s4: number[]; total: number[] }
const latN: Lat = { s1: [], s2: [], s3: [], s4: [], total: [] };
const latC: Lat = { s1: [], s2: [], s3: [], s4: [], total: [] };
const perSceneFrames: Record<string, number> = {};
const naive = new NaiveHardGateEngine();
const cafe = new CafeClearEngine();
const hop = new Float32Array(HOP_SIZE);
for (const s of SCENES) {
  const sc = generateScene(s.id);
  const nH = Math.floor(sc.noisy.length / HOP_SIZE);
  // warm-up: one full untimed pass per engine
  naive.reset(); cafe.reset();
  for (let h = 0; h < nH; h++) { hop.set(sc.noisy.subarray(h * HOP_SIZE, (h + 1) * HOP_SIZE)); naive.processHop(hop); cafe.processHop(hop); }
  // timed passes until >= 200 timed frames for this scene
  let timed = 0;
  naive.reset(); cafe.reset();
  while (timed < 200) {
    for (let h = 0; h < nH; h++) {
      hop.set(sc.noisy.subarray(h * HOP_SIZE, (h + 1) * HOP_SIZE));
      const a = naive.processHop(hop).timing;
      latN.s1.push(a.stage1Ms); latN.s2.push(a.stage2Ms); latN.s3.push(a.stage3Ms); latN.s4.push(a.stage4Ms); latN.total.push(a.totalMs);
      const b = cafe.processHop(hop).timing;
      latC.s1.push(b.stage1Ms); latC.s2.push(b.stage2Ms); latC.s3.push(b.stage3Ms); latC.s4.push(b.stage4Ms); latC.total.push(b.totalMs);
      timed++;
    }
  }
  perSceneFrames[s.id] = timed;
}

function stats(a: number[]) {
  const m = avg(a);
  return { avg: m, p50: pct(a, 50), p95: pct(a, 95), p99: pct(a, 99), rtf: m / FRAME_MS, framesPerSec: 1000 / m, n: a.length };
}
const latency = {
  naive: { total: stats(latN.total) },
  cafeclear: {
    stage1: stats(latC.s1), stage2: stats(latC.s2), stage3: stats(latC.s3), stage4: stats(latC.s4), total: stats(latC.total),
  },
};

const noisy = rows.filter((r) => r.id !== "studio");
const mean = (xs: number[]) => avg(xs);
const overall = {
  noisyScenes: {
    inputSnrDb: mean(noisy.map((r) => r.inputSnrDb)),
    naive: { outputSnrDb: mean(noisy.map((r) => r.naive.outputSnrDb)), gainDb: mean(noisy.map((r) => r.naive.gainDb)), lsdDb: mean(noisy.map((r) => r.naive.lsdDb)) },
    cafeclear: { outputSnrDb: mean(noisy.map((r) => r.cafeclear.outputSnrDb)), gainDb: mean(noisy.map((r) => r.cafeclear.gainDb)), lsdDb: mean(noisy.map((r) => r.cafeclear.lsdDb)) },
  },
  allScenes: {
    naive: { lsdDb: mean(rows.map((r) => r.naive.lsdDb)) },
    cafeclear: { lsdDb: mean(rows.map((r) => r.cafeclear.lsdDb)) },
  },
};

const result = {
  generatedAt: new Date().toISOString(),
  runtime: { node: process.version, cpu: os.cpus()[0]?.model ?? "unknown" },
  config: { sampleRate: SAMPLE_RATE, fftSize: FFT_SIZE, hopSize: HOP_SIZE, frameBudgetMs: FRAME_MS, olaDelaySamples: OLA_DELAY, cafeParams: DEFAULT_CAFE_PARAMS, naiveParams: DEFAULT_NAIVE_PARAMS },
  metricNotes: {
    snr: "Time-domain SNR (dB) vs the clean synthetic reference, delay-aligned by the 256-sample overlap-add delay, with one least-squares scalar for global level. Input SNR = noisy mixture vs clean.",
    lsd: "Log-spectral distance (dB) vs clean reference over speech-active frames, level-aligned; lower is better.",
    retention: "Speech-frame retention (%): speech-active frames whose level-aligned output energy is within 10 dB of the clean frame energy. quietRetention = same over the quietest 35% of speech frames.",
  },
  scenes: rows,
  overall,
  timedFramesPerScene: perSceneFrames,
  latency,
};
writeFileSync(new URL("../benchmark-results.json", import.meta.url), JSON.stringify(result, null, 2));

console.log("CafeClear AI benchmark —", result.runtime.node, "—", result.runtime.cpu);
console.log("\nScene | Input SNR | Naive out SNR | Naive gain | CafeClear out SNR | CafeClear gain | Naive LSD | CafeClear LSD | Naive retention | CafeClear retention");
for (const r of rows) {
  console.log([r.name, n2(r.inputSnrDb), n2(r.naive.outputSnrDb), f2(r.naive.gainDb), n2(r.cafeclear.outputSnrDb), f2(r.cafeclear.gainDb), n2(r.naive.lsdDb), n2(r.cafeclear.lsdDb), n2(r.naive.retention) + "% (quiet " + n2(r.naive.quietRetention) + "%)", n2(r.cafeclear.retention) + "% (quiet " + n2(r.cafeclear.quietRetention) + "%)"].join(" | "));
}
const o = overall.noisyScenes;
console.log(["Mean of 4 noisy scenes", n2(o.inputSnrDb), n2(o.naive.outputSnrDb), f2(o.naive.gainDb), n2(o.cafeclear.outputSnrDb), f2(o.cafeclear.gainDb), n2(o.naive.lsdDb), n2(o.cafeclear.lsdDb), "", ""].join(" | "));
console.log("\nTimed frames per scene:", JSON.stringify(perSceneFrames), "total per pipeline:", latC.total.length);
const pr = (name: string, s: ReturnType<typeof stats>) => console.log(name.padEnd(34), n2(s.avg), n2(s.p50), n2(s.p95), n2(s.p99), s.rtf.toFixed(4), Math.round(s.framesPerSec).toString());
console.log("Latency (ms): stage | avg | p50 | p95 | p99 | RTF | frames/s");
pr("Naive total", latency.naive.total);
pr("CafeClear S1 HPF+notches+FFT", latency.cafeclear.stage1);
pr("CafeClear S2 noise PSD + VAD", latency.cafeclear.stage2);
pr("CafeClear S3 DD-Wiener + smoothing", latency.cafeclear.stage3);
pr("CafeClear S4 gate + IFFT/OLA", latency.cafeclear.stage4);
pr("CafeClear total", latency.cafeclear.total);
