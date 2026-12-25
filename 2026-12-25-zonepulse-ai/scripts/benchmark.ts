// Deterministic benchmark: Naive Baseline vs ZonePulse AI across all 5 synthetic scenarios.
// Run: npx tsx scripts/benchmark.ts
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { SCENARIOS, SceneRenderer } from "../src/engine/scenes";
import { NaivePipeline, ZonePulsePipeline, type Pipeline } from "../src/engine/pipelines";
import { runScenario, makeNaive, makeZonePulse } from "../src/engine/evaluate";
import { PROC_W, PROC_H, SIM_FPS, type StageTimings } from "../src/engine/types";

const pct = (arr: number[], p: number) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx];
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r2 = (v: number) => Math.round(v * 100) / 100;

function stats(values: number[]) {
  return {
    avg: r3(values.reduce((a, b) => a + b, 0) / Math.max(1, values.length)),
    p50: r3(pct(values, 50)),
    p95: r3(pct(values, 95)),
    p99: r3(pct(values, 99)),
  };
}

function latencyOf(t: StageTimings[]) {
  const total = stats(t.map((x) => x.total));
  return {
    frames: t.length,
    stage1_ms: stats(t.map((x) => x.stage1)),
    stage2_ms: stats(t.map((x) => x.stage2)),
    stage3_ms: stats(t.map((x) => x.stage3)),
    stage4_ms: stats(t.map((x) => x.stage4)),
    total_ms: total,
    fps: r2(1000 / Math.max(1e-6, total.avg)),
  };
}

// Warm-up pass (JIT): run every scenario through both pipelines without recording.
for (const sc of SCENARIOS) {
  runScenario(sc, makeNaive);
  runScenario(sc, makeZonePulse);
}

const scenarios = SCENARIOS.map((sc) => {
  const naive = runScenario(sc, makeNaive);
  const zonepulse = runScenario(sc, makeZonePulse);
  const fmt = (m: typeof naive) => ({
    ...m,
    occupancyMAE: r3(m.occupancyMAE),
  });
  return {
    id: sc.id,
    name: sc.name,
    frames: sc.frames,
    groundTruth: { in: naive.gtIn, out: naive.gtOut },
    naive: fmt(naive),
    zonepulse: fmt(zonepulse),
  };
});

// Timed pass: fresh pipelines, per-frame stage timings after a warm-up of 30 frames per scenario.
function timed(make: (s: (typeof SCENARIOS)[number]) => Pipeline) {
  const all: StageTimings[] = [];
  const perScenario: Record<string, ReturnType<typeof latencyOf>> = {};
  for (const sc of SCENARIOS) {
    const scene = new SceneRenderer(sc);
    const pipe = make(sc);
    const t: StageTimings[] = [];
    for (let f = 0; f < sc.frames; f++) {
      scene.step(false);
      const out = pipe.process(scene.rgba, f);
      if (f >= 30) t.push(out.timings);
    }
    perScenario[sc.id] = latencyOf(t);
    all.push(...t);
  }
  return { overall: latencyOf(all), perScenario };
}
const naiveLat = timed(makeNaive);
const zpLat = timed(makeZonePulse);

const sum = (k: "naive" | "zonepulse", f: (m: (typeof scenarios)[number]["naive"]) => number) =>
  scenarios.reduce((a, s) => a + f(s[k]), 0);

const results = {
  project: "ZonePulse AI",
  generatedAt: new Date().toISOString(),
  runtime: { node: process.version, cpu: cpus()[0]?.model ?? "unknown", platform: process.platform },
  config: {
    processingResolution: `${PROC_W}x${PROC_H}`,
    simulationFps: SIM_FPS,
    warmup: "one full untimed pass over all 5 scenarios per pipeline; timed pass skips the first 30 frames of each scenario",
  },
  metricDefinitions: {
    crossingAbsError: "|predIN - gtIN| + |predOUT - gtOUT|; ground-truth crossings use the committed side outside the hysteresis deadband (pacing inside the deadband is not a crossing)",
    falseDetections: "detected blobs whose centroid is > 16 px from every ground-truth person (summed over frames)",
    occupancyMAE: "mean |estimated occupancy - ground-truth occupancy| over frames and the scenario's two zones (people)",
    idSwitches: "frames where a visible ground-truth person is matched (nearest confirmed, non-coasting track within 14 px) to a different track ID than its previous match",
    fragmentations: "sum over ground-truth people of (distinct matched confirmed track IDs - 1)",
    latency: "per-stage wall-clock ms/frame from performance.now(); for Naive, stage1 = frame differencing, stage2 = CCL, stage3 = tracking + unfiltered crossing, stage4 = pixel-ratio occupancy",
  },
  scenarios,
  totals: {
    naive: {
      crossingAbsError: sum("naive", (m) => m.crossingAbsError),
      falseDetections: sum("naive", (m) => m.falseDetections),
      idSwitches: sum("naive", (m) => m.idSwitches),
      fragmentations: sum("naive", (m) => m.fragmentations),
      occupancyMAE: r3(sum("naive", (m) => m.occupancyMAE) / scenarios.length),
    },
    zonepulse: {
      crossingAbsError: sum("zonepulse", (m) => m.crossingAbsError),
      falseDetections: sum("zonepulse", (m) => m.falseDetections),
      idSwitches: sum("zonepulse", (m) => m.idSwitches),
      fragmentations: sum("zonepulse", (m) => m.fragmentations),
      occupancyMAE: r3(sum("zonepulse", (m) => m.occupancyMAE) / scenarios.length),
    },
  },
  latency: { naive: naiveLat, zonepulse: zpLat },
};

const here = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(here, "..", "benchmark-results.json");
writeFileSync(outPath, JSON.stringify(results, null, 2) + "\n");

const pad = (v: string | number, n: number) => String(v).padStart(n);
console.log("\nZonePulse AI benchmark — Naive Baseline vs ZonePulse AI (" + PROC_W + "x" + PROC_H + ", Node " + process.version + ")\n");
console.log("Scenario                              | GT IN/OUT | Naive IN/OUT | ZP IN/OUT | CrossErr N/ZP | FalseDet N/ZP | OccMAE N/ZP   | IDSwitch N/ZP | Frag N/ZP");
console.log("-".repeat(150));
for (const s of scenarios) {
  console.log(
    s.name.padEnd(37) + " | " +
    pad(s.groundTruth.in + "/" + s.groundTruth.out, 9) + " | " +
    pad(s.naive.predIn + "/" + s.naive.predOut, 12) + " | " +
    pad(s.zonepulse.predIn + "/" + s.zonepulse.predOut, 9) + " | " +
    pad(s.naive.crossingAbsError + " / " + s.zonepulse.crossingAbsError, 13) + " | " +
    pad(s.naive.falseDetections + " / " + s.zonepulse.falseDetections, 13) + " | " +
    pad(s.naive.occupancyMAE.toFixed(3) + " / " + s.zonepulse.occupancyMAE.toFixed(3), 13) + " | " +
    pad(s.naive.idSwitches + " / " + s.zonepulse.idSwitches, 13) + " | " +
    pad(s.naive.fragmentations + " / " + s.zonepulse.fragmentations, 9),
  );
}
console.log("-".repeat(150));
console.log(
  "TOTAL / mean".padEnd(37) + " | " + pad("", 9) + " | " + pad("", 12) + " | " + pad("", 9) + " | " +
  pad(results.totals.naive.crossingAbsError + " / " + results.totals.zonepulse.crossingAbsError, 13) + " | " +
  pad(results.totals.naive.falseDetections + " / " + results.totals.zonepulse.falseDetections, 13) + " | " +
  pad(results.totals.naive.occupancyMAE.toFixed(3) + " / " + results.totals.zonepulse.occupancyMAE.toFixed(3), 13) + " | " +
  pad(results.totals.naive.idSwitches + " / " + results.totals.zonepulse.idSwitches, 13) + " | " +
  pad(results.totals.naive.fragmentations + " / " + results.totals.zonepulse.fragmentations, 9),
);

console.log("\nLatency (ms/frame)                         | avg    | p50    | p95    | p99");
const row = (label: string, s: { avg: number; p50: number; p95: number; p99: number }) =>
  console.log(label.padEnd(43) + "| " + pad(s.avg.toFixed(3), 6) + " | " + pad(s.p50.toFixed(3), 6) + " | " + pad(s.p95.toFixed(3), 6) + " | " + pad(s.p99.toFixed(3), 6));
for (const [name, lat] of [["Naive", naiveLat], ["ZonePulse", zpLat]] as const) {
  row(name + " stage 1", lat.overall.stage1_ms);
  row(name + " stage 2", lat.overall.stage2_ms);
  row(name + " stage 3", lat.overall.stage3_ms);
  row(name + " stage 4", lat.overall.stage4_ms);
  row(name + " total (" + lat.overall.frames + " frames, " + lat.overall.fps.toFixed(1) + " FPS)", lat.overall.total_ms);
}
console.log("\nWrote " + outPath + "\n");
