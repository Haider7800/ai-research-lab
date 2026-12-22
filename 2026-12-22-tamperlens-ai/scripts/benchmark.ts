import { ANALYSIS_H, ANALYSIS_W, inspectFrames } from "../src/cvEngine";
import { generateScenePair, SCENES } from "../src/scenes";

function percentile(sorted: number[], p: number): number {
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx] ?? 0;
}

const WARM_ITERS = 120;

console.log("=== TamperLens AI — Deterministic 4-Stage CV Benchmark (384x216) ===");
const summary: any[] = [];
let correctVerdicts = 0;

for (const scene of SCENES) {
  const { ref, test } = generateScenePair(scene.id);
  const cold = inspectFrames(ref, test, ANALYSIS_W, ANALYSIS_H);
  const pass = cold.verdict === scene.expectedVerdict;
  if (pass) correctVerdicts++;

  const totals: number[] = [];
  const normArr: number[] = [];
  const alignArr: number[] = [];
  const ssimArr: number[] = [];
  const clustArr: number[] = [];

  // Warmup
  for (let i = 0; i < 15; i++) inspectFrames(ref, test, ANALYSIS_W, ANALYSIS_H);

  for (let i = 0; i < WARM_ITERS; i++) {
    const r = inspectFrames(ref, test, ANALYSIS_W, ANALYSIS_H);
    totals.push(r.timings.totalMs);
    normArr.push(r.timings.normalizeMs);
    alignArr.push(r.timings.alignMs);
    ssimArr.push(r.timings.ssimEdgeMs);
    clustArr.push(r.timings.clusterMs);
  }

  totals.sort((a, b) => a - b);
  const avg = totals.reduce((a, b) => a + b, 0) / totals.length;
  const p50 = percentile(totals, 0.5);
  const p95 = percentile(totals, 0.95);
  const mean = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;

  const row = {
    scene: scene.name,
    id: scene.id,
    expectedVerdict: scene.expectedVerdict,
    verdict: cold.verdict,
    pass,
    injectedShift: [scene.defaultDx, scene.defaultDy],
    estimatedShift: [cold.dx, cold.dy],
    regions: cold.regions.length,
    naiveDiffPct: cold.naiveDiffPct,
    tamperAreaPct: cold.tamperAreaPct,
    falseAlarmReductionPct: cold.falseAlarmReductionPct,
    warmAvgMs: Number(avg.toFixed(2)),
    warmP50Ms: Number(p50.toFixed(2)),
    warmP95Ms: Number(p95.toFixed(2)),
    stagesAvgMs: {
      normalize: Number(mean(normArr).toFixed(2)),
      align: Number(mean(alignArr).toFixed(2)),
      ssimEdge: Number(mean(ssimArr).toFixed(2)),
      cluster: Number(mean(clustArr).toFixed(2)),
    },
  };
  summary.push(row);
}

console.log(JSON.stringify({
  resolution: `${ANALYSIS_W}x${ANALYSIS_H}`,
  warmIterationsPerScene: WARM_ITERS,
  scenarioAccuracy: `${correctVerdicts}/${SCENES.length}`,
  scenes: summary,
}, null, 2));
