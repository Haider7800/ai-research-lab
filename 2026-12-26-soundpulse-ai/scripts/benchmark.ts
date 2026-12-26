// Deterministic benchmark: Naive RMS threshold baseline vs SoundPulse AI across all 5 synthetic acoustic scenes.
// Run: npx tsx scripts/benchmark.ts   (writes benchmark-results.json)
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { SCENES, generateScene } from "../src/engine/scenes";
import { SoundPulseDetector, NaiveRmsDetector, type HopDetector } from "../src/engine/pipelines";
import { matchEvents, perClass } from "../src/engine/evaluate";
import { HOP, SAMPLE_RATE, FFT_SIZE, SCENE_SECONDS, type DetectedEvent, type Scene, type StageTimings } from "../src/engine/types";

const pct = (arr: number[], p: number) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx];
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r4 = (v: number) => Math.round(v * 10000) / 10000;
function stats(values: number[]) {
  return {
    avg: r4(values.reduce((a, b) => a + b, 0) / Math.max(1, values.length)),
    p50: r4(pct(values, 50)),
    p95: r4(pct(values, 95)),
    p99: r4(pct(values, 99)),
  };
}
function latencyOf(t: StageTimings[]) {
  const total = stats(t.map((x) => x.total));
  const hopMs = (HOP / SAMPLE_RATE) * 1000;
  return {
    hops: t.length,
    stage1_ms: stats(t.map((x) => x.stage1)),
    stage2_ms: stats(t.map((x) => x.stage2)),
    stage3_ms: stats(t.map((x) => x.stage3)),
    stage4_ms: stats(t.map((x) => x.stage4)),
    total_ms: total,
    rtf: r4(total.avg / hopMs), // compute time / audio time per hop (<1 = faster than real time)
    hopsPerSecond: Math.round(1000 / Math.max(1e-9, total.avg)),
  };
}

interface RunOut { events: DetectedEvent[]; timings: StageTimings[]; doubles: number }
function run(det: HopDetector, scene: Scene, collectFrom = 0): RunOut {
  const events: DetectedEvent[] = [];
  const timings: StageTimings[] = [];
  const buf = new Float32Array(HOP);
  const hops = Math.floor(scene.samples.length / HOP);
  for (let h = 0; h < hops; h++) {
    buf.set(scene.samples.subarray(h * HOP, h * HOP + HOP));
    const r = det.processHop(buf);
    if (h >= collectFrom) timings.push(r.timings);
    events.push(...r.events);
  }
  return { events, timings, doubles: events.filter((e) => e.double).length };
}

const scenes = SCENES.map(generateScene);

// Warm-up pass (JIT) over all scenes for both pipelines.
for (const sc of scenes) { run(new NaiveRmsDetector(), sc); run(new SoundPulseDetector(), sc); }

// Accuracy pass
const sceneResults = scenes.map((sc) => {
  const nv = run(new NaiveRmsDetector(), sc);
  const sp = run(new SoundPulseDetector(), sc);
  const mn = matchEvents(sc.truth, nv.events);
  const ms = matchEvents(sc.truth, sp.events);
  const fmt = (m: ReturnType<typeof matchEvents>, evs: DetectedEvent[]) => ({
    detections: evs.length,
    tp: m.tp, fp: m.fp, fn: m.fn,
    precision: r3(m.precision), recall: r3(m.recall), f1: r3(m.f1),
    classCorrect: m.classCorrect,
    classAccuracy: r3(m.classAccuracy),
    detectedClasses: evs.map((e) => `${e.cls}@${e.time.toFixed(2)}${e.double ? "(double)" : ""}`),
    falseAlarms: m.unmatchedDet.map((e) => `${e.cls}@${e.time.toFixed(2)}`),
    missed: m.missed.map((g) => `${g.cls}@${g.time.toFixed(2)}`),
    meanReportDelayMs: m.matchedPairs.length ? r3((1000 * m.matchedPairs.reduce((a, p) => a + p.dt, 0)) / m.matchedPairs.length) : null,
  });
  return {
    id: sc.def.id,
    name: sc.def.name,
    seed: sc.def.seed,
    durationSec: SCENE_SECONDS,
    hops: Math.floor(sc.samples.length / HOP),
    groundTruthEvents: sc.truth.length,
    groundTruth: sc.truth.map((g) => `${g.cls}@${g.time.toFixed(2)}${g.note ? " (" + g.note + ")" : ""}`),
    perClassSoundPulse: perClass(sc.truth, ms),
    doubleClapsFlagged: sp.doubles,
    naive: fmt(mn, nv.events),
    soundpulse: fmt(ms, sp.events),
  };
});

function aggregate(key: "naive" | "soundpulse") {
  let tp = 0, fp = 0, fn = 0, cc = 0, gt = 0;
  for (const s of sceneResults) { tp += s[key].tp; fp += s[key].fp; fn += s[key].fn; cc += s[key].classCorrect; gt += s.groundTruthEvents; }
  const precision = tp + fp ? tp / (tp + fp) : 1;
  const recall = tp + fn ? tp / (tp + fn) : 1;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  const control = sceneResults.find((s) => s.id === "office")!;
  return {
    groundTruthEvents: gt, tp, fp, fn,
    precision: r3(precision), recall: r3(recall), f1: r3(f1),
    classCorrect: cc, classAccuracy: r3(gt ? cc / gt : 1),
    controlSceneFalseAlarms: control[key].fp,
  };
}

// Timed pass: fresh detectors, discard first 30 hops of each scene as warm-up.
const WARMUP_HOPS = 30;
function timed(make: () => HopDetector) {
  const all: StageTimings[] = [];
  const perScene: Record<string, ReturnType<typeof latencyOf>> = {};
  for (const sc of scenes) {
    const r = run(make(), sc, WARMUP_HOPS);
    perScene[sc.def.id] = latencyOf(r.timings);
    all.push(...r.timings);
  }
  return { overall: latencyOf(all), perScene };
}
// repeat timed pass 3 times and keep the median-average run to reduce OS noise; report all runs' averages too
function timedBest(make: () => HopDetector) {
  const runs = [timed(make), timed(make), timed(make)];
  const avgs = runs.map((r) => r.overall.total_ms.avg);
  const order = [0, 1, 2].sort((a, b) => avgs[a] - avgs[b]);
  return { ...runs[order[1]], runAverages_ms: avgs.map(r4) };
}
const latency = { naive: timedBest(() => new NaiveRmsDetector()), soundpulse: timedBest(() => new SoundPulseDetector()) };

// Robustness: 20 unseen seeds per scene (seed + 7919·k), same detectors and thresholds.
const robustness = SCENES.map((def) => {
  const acc = { naive: { tp: 0, fp: 0, fn: 0, cc: 0 }, soundpulse: { tp: 0, fp: 0, fn: 0, cc: 0 } };
  let gt = 0;
  const K = 20;
  for (let k = 1; k <= K; k++) {
    const sc = generateScene({ ...def, seed: def.seed + 7919 * k });
    gt += sc.truth.length;
    for (const key of ["naive", "soundpulse"] as const) {
      const r = run(key === "naive" ? new NaiveRmsDetector() : new SoundPulseDetector(), sc);
      const m = matchEvents(sc.truth, r.events);
      acc[key].tp += m.tp; acc[key].fp += m.fp; acc[key].fn += m.fn; acc[key].cc += m.classCorrect;
    }
  }
  const fmt = (a: { tp: number; fp: number; fn: number; cc: number }) => {
    const precision = a.tp + a.fp ? a.tp / (a.tp + a.fp) : 1;
    const recall = a.tp + a.fn ? a.tp / (a.tp + a.fn) : gt === 0 ? 1 : 0;
    const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
    return { ...a, precision: r3(precision), recall: gt ? r3(recall) : null, f1: gt ? r3(f1) : null, classAccuracy: gt ? r3(a.cc / gt) : null };
  };
  return { id: def.id, name: def.name, seeds: K, groundTruthEvents: gt, naive: fmt(acc.naive), soundpulse: fmt(acc.soundpulse) };
});

const result = {
  generatedAt: new Date().toISOString(),
  runtime: { node: process.version, cpu: cpus()[0]?.model ?? "unknown" },
  config: {
    sampleRate: SAMPLE_RATE, fftSize: FFT_SIZE, hop: HOP, hopMs: (HOP / SAMPLE_RATE) * 1000,
    sceneSeconds: SCENE_SECONDS, warmupHopsPerScene: WARMUP_HOPS,
    naiveThresholdDb: new NaiveRmsDetector().thresholdDb,
    matching: "greedy one-to-one; detection matches a ground-truth onset if reported within [-0.1 s, +0.6 s] of it",
  },
  scenes: sceneResults,
  totals: { naive: aggregate("naive"), soundpulse: aggregate("soundpulse") },
  latency,
  robustness,
};
writeFileSync(new URL("../benchmark-results.json", import.meta.url), JSON.stringify(result, null, 2));

console.log("Scene | GT | Naive det/TP/FP/FN P R F1 clsAcc | SP det/TP/FP/FN P R F1 clsAcc");
for (const s of sceneResults) {
  const f = (x: typeof s.naive) => `${x.detections}/${x.tp}/${x.fp}/${x.fn} ${x.precision} ${x.recall} ${x.f1} ${x.classAccuracy}`;
  console.log(`${s.name} | ${s.groundTruthEvents} | ${f(s.naive)} | ${f(s.soundpulse)}`);
}
console.log("totals", JSON.stringify(result.totals));
for (const k of ["naive", "soundpulse"] as const) {
  const o = latency[k].overall;
  console.log(k, "hops", o.hops, "total", JSON.stringify(o.total_ms), "rtf", o.rtf, "runs", latency[k].runAverages_ms.join(","));
  for (const st of ["stage1_ms", "stage2_ms", "stage3_ms", "stage4_ms"] as const) console.log("  ", st, JSON.stringify(o[st]));
  for (const [id, v] of Object.entries(latency[k].perScene)) console.log("  ", id, JSON.stringify(v.total_ms), "rtf", v.rtf);
}
console.log("robustness");
for (const r of robustness) console.log(" ", r.id, "GT", r.groundTruthEvents, "SP", JSON.stringify(r.soundpulse), "NV", JSON.stringify(r.naive));
