// Deterministic benchmark: Naive global-threshold baseline vs SketchFlow 4-stage CV.
// Run: npx tsx scripts/benchmark.ts
import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { cpus } from "node:os";
import { renderAllScenes, W, H } from "../src/cv/scenes";
import { naivePipeline, sketchflowPipeline, type PipelineResult } from "../src/cv/pipeline";
import { scoreScene, aggregate } from "../src/cv/metrics";

const WARM_RUNS_PER_SCENE = 120;
const WARMUP = 20;

const scenes = renderAllScenes();
const pipelines = {
  naive: (s: (typeof scenes)[number]) => naivePipeline(s.rgba, W, H),
  sketchflow: (s: (typeof scenes)[number]) => sketchflowPipeline(s.rgba, W, H),
};

function pct(xs: number[], p: number) {
  const s = [...xs].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx];
}
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r2 = (v: number) => Math.round(v * 100) / 100;
function stats(xs: number[]) {
  return { avg: r3(xs.reduce((a, b) => a + b, 0) / xs.length), p50: r3(pct(xs, 50)), p95: r3(pct(xs, 95)), min: r3(Math.min(...xs)), max: r3(Math.max(...xs)) };
}

const accuracy: Record<string, unknown> = {};
const perScene: Record<string, unknown[]> = { naive: [], sketchflow: [] };
for (const [name, fn] of Object.entries(pipelines)) {
  const scores = scenes.map((s) => scoreScene(s, fn(s)));
  perScene[name] = scores.map((s) => ({
    ...s,
    shapeAccuracy: r3(s.shapeAccuracy), shapePrecision: r3(s.shapePrecision), shapeRecall: r3(s.shapeRecall), shapeF1: r3(s.shapeF1),
    arrowAccuracy: r3(s.arrowAccuracy), undirectedEdgeRecall: r3(s.undirectedEdgeRecall),
  }));
  const agg = aggregate(scores);
  accuracy[name] = {
    ...agg,
    shapeAccuracy: r3(agg.shapeAccuracy), shapePrecision: r3(agg.shapePrecision), shapeRecall: r3(agg.shapeRecall), shapeF1: r3(agg.shapeF1),
    arrowAccuracy: r3(agg.arrowAccuracy), undirectedEdgeRecall: r3(agg.undirectedEdgeRecall),
  };
}

// latency: warm runs, round-robin over scenes
const latency: Record<string, unknown> = {};
for (const [name, fn] of Object.entries(pipelines)) {
  for (let i = 0; i < WARMUP; i++) fn(scenes[i % scenes.length]);
  const stages = { binarize: [] as number[], morph: [] as number[], classify: [] as number[], graph: [] as number[], total: [] as number[] };
  const perSceneTotal: Record<string, number[]> = {};
  for (let r = 0; r < WARM_RUNS_PER_SCENE; r++) {
    for (const s of scenes) {
      const t0 = performance.now();
      const res: PipelineResult = fn(s);
      const wall = performance.now() - t0;
      stages.binarize.push(res.timings.binarize);
      stages.morph.push(res.timings.morph);
      stages.classify.push(res.timings.classify);
      stages.graph.push(res.timings.graph);
      stages.total.push(wall);
      (perSceneTotal[s.id] ??= []).push(wall);
    }
  }
  const total = stats(stages.total);
  latency[name] = {
    timedRuns: stages.total.length,
    stages: {
      binarize: stats(stages.binarize),
      morph: stats(stages.morph),
      classify: stats(stages.classify),
      graph: stats(stages.graph),
    },
    totalMs: total,
    fpsFromAvg: r2(1000 / total.avg),
    fpsFromP50: r2(1000 / total.p50),
    perSceneAvgMs: Object.fromEntries(Object.entries(perSceneTotal).map(([k, v]) => [k, r3(v.reduce((a, b) => a + b, 0) / v.length)])),
  };
}

const stageNames = {
  naive: { binarize: "Otsu global threshold", morph: "Connected components", classify: "BBox aspect-ratio classify", graph: "Reading-order edges" },
  sketchflow: { binarize: "Stage 1 Integral binarize (Bradley-Roth)", morph: "Stage 2 Morph close + CCL + holes", classify: "Stage 3 RDP shape classify", graph: "Stage 4 Arrowhead + graph" },
};

const out = {
  benchmark: "SketchFlow AI — Naive Global Threshold vs SketchFlow 4-Stage CV",
  generatedAt: new Date().toISOString(),
  frame: { width: W, height: H, format: "RGBA Uint8ClampedArray" },
  runtime: { node: process.version, cpu: cpus()[0]?.model ?? "unknown", platform: process.platform },
  protocol: {
    scenes: scenes.map((s) => ({ id: s.id, name: s.name, artefact: s.artefact, seed: s.seed, gtNodes: s.nodes.length, gtEdges: s.edges.length })),
    warmRunsPerScene: WARM_RUNS_PER_SCENE,
    warmupRuns: WARMUP,
    timedRunsPerPipeline: WARM_RUNS_PER_SCENE * scenes.length,
    matching: "Greedy one-to-one GT<->detection matching by bounding-box IoU >= 0.3",
    shapeAccuracy: "GT nodes matched to a detection with the correct shape type / total GT nodes",
    shapeF1: "Harmonic mean of (correct-type detections / all detections) and (correct-type GT nodes / GT nodes)",
    falseBlobs: "Detected node candidates that do not match any GT node (shadow/glare blobs, merged regions, loop artefacts)",
    arrowAccuracy: "GT directed edges whose source->target pair is recovered with the correct direction / total GT directed edges",
    note: "All numbers are computed from the actual pixel-level pipelines run on the procedurally rendered 480x320 scenes.",
  },
  stageNames,
  accuracy,
  perScene,
  latency,
};

writeFileSync(new URL("../benchmark-results.json", import.meta.url), JSON.stringify(out, null, 2));

// console tables
const A = accuracy as Record<string, ReturnType<typeof aggregate>>;
console.log("\n=== Accuracy on 5 whiteboard scenes (480x320) ===");
console.table(
  Object.entries(A).map(([k, a]) => ({
    pipeline: k,
    "nodes det/GT": `${a.detectedNodes}/${a.gtNodes}`,
    "shape acc %": r2(a.shapeAccuracy * 100),
    "shape F1": r3(a.shapeF1),
    "false blobs": a.falseBlobs,
    "directed edges ok/GT": `${a.correctDirectedEdges}/${a.gtEdges}`,
    "arrow acc %": r2(a.arrowAccuracy * 100),
  })),
);
for (const name of Object.keys(perScene)) {
  console.log(`\n--- per scene: ${name} ---`);
  console.table((perScene[name] as ReturnType<typeof scoreScene>[]).map((s) => ({ scene: s.scene, gt: s.gtNodes, det: s.detectedNodes, correct: s.correctShapes, falseBlobs: s.falseBlobs, edges: `${s.correctDirectedEdges}/${s.gtEdges}`, confusion: s.confusion.join(" ") })));
}
console.log("\n=== Warm latency (ms) ===");
for (const [name, l] of Object.entries(latency as Record<string, any>)) {
  console.log(`\n${name} (${l.timedRuns} timed runs)`);
  console.table({ ...l.stages, total: l.totalMs });
  console.log(`FPS (1000/avg): ${l.fpsFromAvg}`);
}
console.log("\nSaved benchmark-results.json");
