// Deterministic benchmark: Naive FIFO Sliding-Window Baseline vs ContextTrim AI.
// Run: npx tsx scripts/benchmark.ts
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { SCENARIOS, generateTrace, DEFAULT_SEED } from "../src/engine/scenarios";
import { naiveFifo, contextTrim } from "../src/engine/pipelines";
import { runEpisode, scoreContext } from "../src/engine/evaluate";
import { DEFAULT_BUDGET, type StageTimings, type Trace } from "../src/engine/types";

const SEEDS_PER_SCENARIO = 40;
const seeds = Array.from({ length: SEEDS_PER_SCENARIO }, (_, i) => DEFAULT_SEED + i);

const pct = (arr: number[], p: number) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx];
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r2 = (v: number) => Math.round(v * 100) / 100;
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
function stats(values: number[]) {
  return { avg: r3(mean(values)), p50: r3(pct(values, 50)), p95: r3(pct(values, 95)), p99: r3(pct(values, 99)) };
}

interface MethodAgg {
  recall: number[];
  stateAcc: number[];
  poisoned: number;
  stateKeys: number;
  finalTokens: number[];
  rawTokens: number[];
  meanTurnTokens: number[];
  savedPctFinal: number[];
  overflowTurns: number;
  overflowEpisodes: number;
  fidelity: number[];
  turns: number;
}
const newAgg = (): MethodAgg => ({ recall: [], stateAcc: [], poisoned: 0, stateKeys: 0, finalTokens: [], rawTokens: [], meanTurnTokens: [], savedPctFinal: [], overflowTurns: 0, overflowEpisodes: 0, fidelity: [], turns: 0 });

// ---------------- Warm-up pass (JIT), untimed
for (const sc of SCENARIOS) for (const seed of seeds.slice(0, 3)) runEpisode(generateTrace(sc.id, seed, DEFAULT_BUDGET));

// ---------------- Quality pass: 5 scenarios x 40 seeds = 200 episodes
const traces: Trace[] = [];
const scenarioRows = SCENARIOS.map((sc) => {
  const agg = { naive: newAgg(), contexttrim: newAgg() };
  let turnCount = 0;
  for (const seed of seeds) {
    const tr = generateTrace(sc.id, seed, DEFAULT_BUDGET);
    traces.push(tr);
    turnCount = tr.turns.length;
    const ep = runEpisode(tr, DEFAULT_BUDGET);
    for (const m of ["naive", "contexttrim"] as const) {
      const a = agg[m];
      const score = m === "naive" ? ep.naiveScore : ep.trimScore;
      const fin = m === "naive" ? ep.finalNaive : ep.finalTrim;
      a.recall.push(score.recallPct);
      if (score.statesTotal > 0) a.stateAcc.push(score.stateAccuracyPct);
      a.poisoned += score.poisoned;
      a.stateKeys += score.statesTotal;
      a.finalTokens.push(fin.tokens);
      a.rawTokens.push(fin.rawTokens);
      const tt = ep.perTurn.map((p) => (m === "naive" ? p.naiveTokens : p.trimTokens));
      a.meanTurnTokens.push(mean(tt));
      a.savedPctFinal.push(fin.rawTokens ? (100 * (fin.rawTokens - fin.tokens)) / fin.rawTokens : 0);
      let ov = 0;
      for (let k = 1; k <= tr.turns.length; k++) {
        const res = m === "naive" ? naiveFifo(tr.turns.slice(0, k), DEFAULT_BUDGET, false) : contextTrim(tr.turns.slice(0, k), DEFAULT_BUDGET, false);
        if (res.tokens > DEFAULT_BUDGET) ov++;
      }
      a.overflowTurns += ov;
      if (ov > 0) a.overflowEpisodes++;
      a.fidelity.push(m === "naive" ? ep.fidelity.naive : ep.fidelity.trim);
      a.turns += tr.turns.length;
    }
  }
  const fmt = (a: MethodAgg) => ({
    constraintRecallPct: r2(mean(a.recall)),
    latestStateAccuracyPct: a.stateAcc.length ? r2(mean(a.stateAcc)) : null,
    staleFactPoisoningCount: a.poisoned,
    staleFactPoisoningRatePct: a.stateKeys ? r2((100 * a.poisoned) / a.stateKeys) : null,
    stateKeyChecks: a.stateKeys,
    meanRawHistoryTokens: r2(mean(a.rawTokens)),
    meanFinalContextTokens: r2(mean(a.finalTokens)),
    meanContextTokensPerTurn: r2(mean(a.meanTurnTokens)),
    tokensSavedVsRawPct: r2(mean(a.savedPctFinal)),
    budgetOverflowTurns: a.overflowTurns,
    budgetOverflowEpisodes: a.overflowEpisodes,
    verbatimTurnFidelityPct: r2(mean(a.fidelity)),
  });
  return { id: sc.id, name: sc.name, turns: turnCount, episodes: seeds.length, control: sc.control, naive: fmt(agg.naive), contexttrim: fmt(agg.contexttrim) };
});

type Row = (typeof scenarioRows)[number];
function overall(key: "naive" | "contexttrim") {
  const rows = scenarioRows;
  const eps = rows.reduce((a, r) => a + r.episodes, 0);
  const w = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r) * r.episodes, 0) / eps;
  const withState = rows.filter((r) => r[key].latestStateAccuracyPct !== null);
  const stateChecks = rows.reduce((a, r) => a + r[key].stateKeyChecks, 0);
  const poisoned = rows.reduce((a, r) => a + r[key].staleFactPoisoningCount, 0);
  return {
    episodes: eps,
    evaluatedTurns: rows.reduce((a, r) => a + r.turns * r.episodes, 0),
    constraintRecallPct: r2(w((r) => r[key].constraintRecallPct)),
    latestStateAccuracyPct: r2(mean(withState.map((r) => r[key].latestStateAccuracyPct as number))),
    staleFactPoisoningCount: poisoned,
    stateKeyChecks: stateChecks,
    staleFactPoisoningRatePct: stateChecks ? r2((100 * poisoned) / stateChecks) : 0,
    meanRawHistoryTokens: r2(w((r) => r[key].meanRawHistoryTokens)),
    meanFinalContextTokens: r2(w((r) => r[key].meanFinalContextTokens)),
    meanContextTokensPerTurn: r2(w((r) => r[key].meanContextTokensPerTurn)),
    tokensSavedVsRawPct: r2(w((r) => r[key].tokensSavedVsRawPct)),
    budgetOverflowTurns: rows.reduce((a, r) => a + r[key].budgetOverflowTurns, 0),
    budgetOverflowEpisodes: rows.reduce((a, r) => a + r[key].budgetOverflowEpisodes, 0),
  };
}

// ---------------- Timed pass: per-turn compaction latency over all 200 episodes
interface LatSample extends StageTimings {}
function timed(method: "naive" | "contexttrim") {
  const all: LatSample[] = [];
  const perScenario: Record<string, LatSample[]> = {};
  let wall = 0;
  for (const tr of traces) {
    const arr = (perScenario[tr.id] ??= []);
    for (let k = 1; k <= tr.turns.length; k++) {
      const prefix = tr.turns.slice(0, k);
      const w0 = performance.now();
      const res = method === "naive" ? naiveFifo(prefix, DEFAULT_BUDGET, true) : contextTrim(prefix, DEFAULT_BUDGET, true);
      wall += performance.now() - w0;
      all.push(res.timings);
      arr.push(res.timings);
    }
  }
  const summarize = (t: LatSample[]) => {
    const total = stats(t.map((x) => x.total));
    const base = {
      turns: t.length,
      total_ms: total,
      turnsPerSec: r2(1000 / Math.max(1e-9, total.avg)),
    };
    if (method === "naive") return base;
    return {
      ...base,
      stage1_pin_ms: stats(t.map((x) => x.stage1)),
      stage2_dedup_supersession_ms: stats(t.map((x) => x.stage2)),
      stage3_salience_compact_ms: stats(t.map((x) => x.stage3)),
      stage4_pack_ms: stats(t.map((x) => x.stage4)),
    };
  };
  return { overall: { ...summarize(all), wallClockMs: r2(wall) }, perScenario: Object.fromEntries(Object.entries(perScenario).map(([k, v]) => [k, summarize(v)])) };
}
const naiveLat = timed("naive");
const trimLat = timed("contexttrim");

const control = scenarioRows.find((r) => r.control)!;
const results = {
  project: "ContextTrim AI",
  generatedAt: new Date().toISOString(),
  runtime: { node: process.version, cpu: cpus()[0]?.model ?? "unknown", cpuCount: cpus().length, platform: process.platform },
  config: {
    tokenBudget: DEFAULT_BUDGET,
    scenarios: SCENARIOS.length,
    seedsPerScenario: SEEDS_PER_SCENARIO,
    seeds,
    timedEpisodes: traces.length,
    timedTurnsPerMethod: traces.reduce((a, t) => a + t.turns.length, 0),
    warmup: "untimed runEpisode over all 5 scenarios x first 3 seeds for both methods (JIT warm-up)",
    tokenEstimator: "deterministic BPE-like estimator: alpha words split into <=4-char pieces, digit runs into <=3-digit pieces, each punctuation char and newline = 1 token",
  },
  metricDefinitions: {
    constraintRecallPct: "at the final turn, % of ground-truth critical constraints/contracts/safety rules whose marker is present in the packed context (mean over seeds)",
    latestStateAccuracyPct: "at the final turn, % of state keys whose last visible assertion (in reading order, including the active-state snapshot) equals the ground-truth latest value; scenarios without state keys are excluded",
    staleFactPoisoning: "count of (episode, state key) pairs whose last visible assertion is a superseded value; rate = count / state-key checks",
    tokensSavedVsRawPct: "mean over episodes of (raw uncompacted history tokens - final packed tokens) / raw uncompacted history tokens",
    budgetOverflowTurns: "turns (prefixes) whose packed context exceeds the token budget",
    verbatimTurnFidelityPct: "% of original turns whose full rendered text appears verbatim in the final packed context",
    latency: "wall-clock ms per compaction call (re-compacting the history prefix after each turn) from performance.now(); ContextTrim stage timings are measured inside the engine",
  },
  scenarios: scenarioRows,
  overall: { naive: overall("naive"), contexttrim: overall("contexttrim") },
  controlScenario: {
    name: control.name,
    naiveVerbatimFidelityPct: control.naive.verbatimTurnFidelityPct,
    contexttrimVerbatimFidelityPct: control.contexttrim.verbatimTurnFidelityPct,
    naiveConstraintRecallPct: control.naive.constraintRecallPct,
    contexttrimConstraintRecallPct: control.contexttrim.constraintRecallPct,
    naiveTokensSavedPct: control.naive.tokensSavedVsRawPct,
    contexttrimTokensSavedPct: control.contexttrim.tokensSavedVsRawPct,
    destructiveOverCompressionPct: r2(100 - control.contexttrim.verbatimTurnFidelityPct),
  },
  latency: { naive: naiveLat, contexttrim: trimLat },
};

const here = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(here, "..", "benchmark-results.json");
writeFileSync(outPath, JSON.stringify(results, null, 2) + "\n");

const pad = (v: string | number, n: number) => String(v).padStart(n);
console.log(`\nContextTrim AI benchmark — Naive FIFO vs ContextTrim AI (budget ${DEFAULT_BUDGET}, ${traces.length} episodes, Node ${process.version})\n`);
console.log("Scenario                          | Turns | Recall % N / CT   | StateAcc % N / CT | Poison N / CT | Final tok N / CT  | Saved % N / CT  | Overflow turns N/CT | Fidelity % N / CT");
console.log("-".repeat(175));
const f = (v: number | null) => (v === null ? "n/a" : v.toFixed(2));
for (const s of scenarioRows) {
  const n = s.naive, c = s.contexttrim;
  console.log(
    s.name.padEnd(33) + " | " + pad(s.turns, 5) + " | " + pad(f(n.constraintRecallPct) + " / " + f(c.constraintRecallPct), 17) + " | " +
    pad(f(n.latestStateAccuracyPct) + " / " + f(c.latestStateAccuracyPct), 17) + " | " + pad(n.staleFactPoisoningCount + " / " + c.staleFactPoisoningCount, 13) + " | " +
    pad(n.meanFinalContextTokens.toFixed(1) + " / " + c.meanFinalContextTokens.toFixed(1), 17) + " | " + pad(n.tokensSavedVsRawPct.toFixed(2) + " / " + c.tokensSavedVsRawPct.toFixed(2), 15) + " | " +
    pad(n.budgetOverflowTurns + " / " + c.budgetOverflowTurns, 19) + " | " + pad(f(n.verbatimTurnFidelityPct) + " / " + f(c.verbatimTurnFidelityPct), 17),
  );
}
const on = results.overall.naive, oc = results.overall.contexttrim;
console.log("-".repeat(175));
console.log("OVERALL".padEnd(33) + " | " + pad(on.evaluatedTurns, 5) + " | " + pad(f(on.constraintRecallPct) + " / " + f(oc.constraintRecallPct), 17) + " | " + pad(f(on.latestStateAccuracyPct) + " / " + f(oc.latestStateAccuracyPct), 17) + " | " + pad(on.staleFactPoisoningCount + " / " + oc.staleFactPoisoningCount, 13) + " | " + pad(on.meanFinalContextTokens.toFixed(1) + " / " + oc.meanFinalContextTokens.toFixed(1), 17) + " | " + pad(on.tokensSavedVsRawPct.toFixed(2) + " / " + oc.tokensSavedVsRawPct.toFixed(2), 15) + " | " + pad(on.budgetOverflowTurns + " / " + oc.budgetOverflowTurns, 19));

console.log("\nLatency (ms/turn)                                   | avg     | p50     | p95     | p99");
const row = (label: string, s: { avg: number; p50: number; p95: number; p99: number }) =>
  console.log(label.padEnd(52) + "| " + pad(s.avg.toFixed(3), 7) + " | " + pad(s.p50.toFixed(3), 7) + " | " + pad(s.p95.toFixed(3), 7) + " | " + pad(s.p99.toFixed(3), 7));
row(`Naive FIFO total (${naiveLat.overall.turns} turns, ${naiveLat.overall.turnsPerSec} turns/s)`, naiveLat.overall.total_ms);
const tl = trimLat.overall as typeof trimLat.overall & { stage1_pin_ms: ReturnType<typeof stats>; stage2_dedup_supersession_ms: ReturnType<typeof stats>; stage3_salience_compact_ms: ReturnType<typeof stats>; stage4_pack_ms: ReturnType<typeof stats> };
row("ContextTrim stage 1 (constraint pinner)", tl.stage1_pin_ms);
row("ContextTrim stage 2 (dedup + supersession)", tl.stage2_dedup_supersession_ms);
row("ContextTrim stage 3 (salience compactor)", tl.stage3_salience_compact_ms);
row("ContextTrim stage 4 (budget packer)", tl.stage4_pack_ms);
row(`ContextTrim total (${tl.turns} turns, ${tl.turnsPerSec} turns/s)`, tl.total_ms);
console.log("\nWrote " + outPath + "\n");
