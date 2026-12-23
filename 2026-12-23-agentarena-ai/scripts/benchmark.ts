/**
 * AgentArena AI benchmark.
 *  1) Pure CPU orchestration benchmark (0 ms artificial delay): 200 warm runs per scenario x topology.
 *  2) Realistic async topology & straggler benchmark: 5 scenarios x {clean, straggler} x 3 topologies.
 * Writes benchmark-results.json next to package.json and prints summary tables.
 */
import { writeFileSync } from "node:fs";
import { cpus, arch, platform } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  SCENARIOS,
  TOPOLOGIES,
  TOPOLOGY_LABELS,
  DEFAULT_THRESHOLD,
  DEFAULT_STRAGGLER_TIMEOUT_MS,
  DEFAULT_LATENCY,
  runArena,
  type Topology,
  type Scenario,
  type ArenaResult,
} from "../src/engine/arenaEngine";

const CPU_WARMUP = 50;
const CPU_RUNS = 200;
const ASYNC_WARMUP = 2;
const ASYNC_REPS = 10;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r2 = (v: number) => Math.round(v * 100) / 100;

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}
function stats(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  return {
    avg: r3(values.reduce((a, b) => a + b, 0) / values.length),
    p50: r3(pct(s, 50)),
    p95: r3(pct(s, 95)),
    min: r3(s[0]),
    max: r3(s[s.length - 1]),
  };
}
const median = (v: number[]) => stats(v).p50;

function pad(s: string | number, n: number, right = false) {
  const t = String(s);
  return right ? t.padEnd(n) : t.padStart(n);
}

function table(headers: string[], rows: (string | number)[][]) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  const line = (cells: (string | number)[]) => cells.map((c, i) => pad(c, widths[i], i === 0)).join("  ");
  console.log(line(headers));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  for (const r of rows) console.log(line(r));
}

async function cpuBenchmark() {
  const rows: any[] = [];
  for (const scenario of SCENARIOS) {
    for (const topology of TOPOLOGIES) {
      for (let i = 0; i < CPU_WARMUP; i++) await runArena(scenario, { topology, latency: { mode: "cpu" } });
      const samples: number[] = [];
      let sink = 0;
      for (let i = 0; i < CPU_RUNS; i++) {
        const t0 = performance.now();
        const res = await runArena(scenario, { topology, latency: { mode: "cpu" } });
        samples.push(performance.now() - t0);
        sink += res.claims.length;
      }
      const st = stats(samples);
      const probe = await runArena(scenario, { topology, latency: { mode: "cpu" } });
      rows.push({
        scenario: scenario.id,
        title: scenario.title,
        topology,
        runs: CPU_RUNS,
        warmup: CPU_WARMUP,
        avgMs: st.avg,
        p50Ms: st.p50,
        p95Ms: st.p95,
        minMs: st.min,
        maxMs: st.max,
        avgUs: r2(st.avg * 1000),
        p50Us: r2(st.p50 * 1000),
        engineComputeMs: probe.computeMs,
        entropy: probe.entropy,
        round2Ran: probe.round2Ran,
        claims: probe.claims.length,
        verdict: probe.verdict.winnerName,
        checksum: sink,
      });
    }
  }
  const byTopology = TOPOLOGIES.map((topology) => {
    const rs = rows.filter((r) => r.topology === topology);
    return {
      topology,
      avgMs: r3(rs.reduce((a, r) => a + r.avgMs, 0) / rs.length),
      p50Ms: r3(median(rs.map((r) => r.p50Ms))),
      p95Ms: r3(median(rs.map((r) => r.p95Ms))),
    };
  });
  return { runsPerScenarioTopology: CPU_RUNS, warmup: CPU_WARMUP, rows, byTopology };
}

interface AsyncRow {
  scenario: string;
  title: string;
  condition: "clean" | "straggler";
  topology: Topology;
  reps: number;
  wallClockMs: number;
  wallClockAvgMs: number;
  wallClockP95Ms: number;
  ttftMs: number;
  speedupVsSequential: number;
  round2Ran: boolean;
  debateRoundsSkipped: number;
  tokensUsed: number;
  tokensFullDebate: number;
  tokenSavingsPct: number;
  entropy: number;
  contradictions: number;
  timedOutAgents: string[];
  stragglerIsolated: boolean | null;
  stragglerRecovered: boolean | null;
  verdict: string;
  verdictConfidence: number;
  referenceVerdict: string;
  verdictMatch: boolean;
  scheduledLatenciesMs: Record<string, number>;
}

async function asyncBenchmark() {
  const rows: AsyncRow[] = [];
  for (const scenario of SCENARIOS as Scenario[]) {
    for (const condition of ["clean", "straggler"] as const) {
      const latency = { mode: "async" as const, injectStraggler: condition === "straggler" };
      const results: Partial<Record<Topology, ArenaResult[]>> = {};
      for (const topology of TOPOLOGIES) {
        for (let i = 0; i < ASYNC_WARMUP; i++) await runArena(scenario, { topology, latency });
        const reps: ArenaResult[] = [];
        for (let i = 0; i < ASYNC_REPS; i++) reps.push(await runArena(scenario, { topology, latency }));
        results[topology] = reps;
      }
      const seqWall = median(results.sequential!.map((r) => r.wallClockMs));
      const reference = results.sequential![0].verdict.winnerName;
      for (const topology of TOPOLOGIES) {
        const reps = results[topology]!;
        const first = reps[0];
        const wall = median(reps.map((r) => r.wallClockMs));
        const isolated = condition === "straggler" ? first.timedOutAgents.includes(DEFAULT_LATENCY.stragglerAgent) : null;
        rows.push({
          scenario: scenario.id,
          title: scenario.title,
          condition,
          topology,
          reps: ASYNC_REPS,
          wallClockMs: r2(wall),
          wallClockAvgMs: r2(reps.reduce((a, r) => a + r.wallClockMs, 0) / reps.length),
          wallClockP95Ms: r2(stats(reps.map((r) => r.wallClockMs)).p95),
          ttftMs: r2(median(reps.map((r) => r.ttftMs))),
          speedupVsSequential: r3(seqWall / wall),
          round2Ran: first.round2Ran,
          debateRoundsSkipped: first.round2Skipped ? 1 : 0,
          tokensUsed: first.tokensUsed,
          tokensFullDebate: first.tokensFullDebate,
          tokenSavingsPct: first.tokenSavingsPct,
          entropy: first.entropy,
          contradictions: first.contradictions.length,
          timedOutAgents: first.timedOutAgents,
          stragglerIsolated: isolated,
          stragglerRecovered: condition === "straggler" ? isolated === true && first.verdict.winnerName === reference : null,
          verdict: first.verdict.winnerName,
          verdictConfidence: first.verdict.confidence,
          referenceVerdict: reference,
          verdictMatch: first.verdict.winnerName === reference,
          scheduledLatenciesMs: Object.fromEntries(first.timings.map((t) => [t.agent + "_r" + t.round, t.scheduledMs])),
        });
      }
    }
  }
  const summary = TOPOLOGIES.map((topology) => {
    const out: any = { topology, label: TOPOLOGY_LABELS[topology] };
    for (const condition of ["clean", "straggler"] as const) {
      const rs = rows.filter((r) => r.topology === topology && r.condition === condition);
      const strag = rs.filter((r) => r.condition === "straggler");
      out[condition] = {
        scenarios: rs.length,
        avgWallClockMs: r2(rs.reduce((a, r) => a + r.wallClockMs, 0) / rs.length),
        avgTtftMs: r2(rs.reduce((a, r) => a + r.ttftMs, 0) / rs.length),
        avgSpeedupVsSequential: r3(rs.reduce((a, r) => a + r.speedupVsSequential, 0) / rs.length),
        debateRoundsSkipped: rs.reduce((a, r) => a + r.debateRoundsSkipped, 0),
        avgTokenSavingsPct: r2(rs.reduce((a, r) => a + r.tokenSavingsPct, 0) / rs.length),
        verdictMatchRate: r3(rs.filter((r) => r.verdictMatch).length / rs.length),
        stragglerIsolationRate: condition === "straggler" ? r3(strag.filter((r) => r.stragglerIsolated).length / strag.length) : null,
        stragglerRecoveryRate: condition === "straggler" ? r3(strag.filter((r) => r.stragglerRecovered).length / strag.length) : null,
      };
    }
    return out;
  });
  return { reps: ASYNC_REPS, warmup: ASYNC_WARMUP, aggregation: "median across reps for wallClockMs and ttftMs", rows, summary };
}

async function main() {
  const started = new Date();
  console.log("AgentArena AI benchmark — node " + process.version + " · " + platform() + "/" + arch() + " · " + (cpus()[0]?.model ?? "unknown CPU"));
  const cpu = await cpuBenchmark();
  console.log("\n=== 1) Pure CPU orchestration benchmark (" + CPU_RUNS + " warm runs per scenario x topology, " + CPU_WARMUP + " warmup) ===");
  table(
    ["Scenario", "Topology", "avg ms", "p50 ms", "p95 ms", "avg us", "H", "R2", "Verdict"],
    cpu.rows.map((r) => [r.title, TOPOLOGY_LABELS[r.topology as Topology], r.avgMs.toFixed(3), r.p50Ms.toFixed(3), r.p95Ms.toFixed(3), r.avgUs.toFixed(1), r.entropy.toFixed(3), r.round2Ran ? "ran" : "skip", r.verdict]),
  );
  console.log("");
  table(
    ["Topology (mean over scenarios)", "avg ms", "median p50", "median p95"],
    cpu.byTopology.map((r) => [TOPOLOGY_LABELS[r.topology], r.avgMs.toFixed(3), r.p50Ms.toFixed(3), r.p95Ms.toFixed(3)]),
  );

  const asyncRes = await asyncBenchmark();
  console.log("\n=== 2) Realistic async topology & straggler benchmark (median of " + ASYNC_REPS + " reps) ===");
  table(
    ["Scenario", "Cond", "Topology", "wall ms", "TTFT ms", "speedup", "R2 skip", "tok save %", "strag iso", "H", "Verdict", "match"],
    asyncRes.rows.map((r) => [
      r.title,
      r.condition,
      TOPOLOGY_LABELS[r.topology],
      r.wallClockMs.toFixed(2),
      r.ttftMs.toFixed(2),
      r.speedupVsSequential.toFixed(3) + "x",
      r.debateRoundsSkipped,
      r.tokenSavingsPct.toFixed(2),
      r.stragglerIsolated === null ? "-" : r.stragglerIsolated ? "yes" : "no",
      r.entropy.toFixed(3),
      r.verdict,
      r.verdictMatch ? "yes" : "no",
    ]),
  );
  console.log("\n--- Summary by topology ---");
  table(
    ["Topology", "Cond", "avg wall ms", "avg TTFT", "avg speedup", "R2 skipped", "avg tok save %", "verdict match", "strag recover"],
    asyncRes.summary.flatMap((s) =>
      (["clean", "straggler"] as const).map((c) => [
        s.label,
        c,
        s[c].avgWallClockMs.toFixed(2),
        s[c].avgTtftMs.toFixed(2),
        s[c].avgSpeedupVsSequential.toFixed(3) + "x",
        s[c].debateRoundsSkipped + "/" + s[c].scenarios,
        s[c].avgTokenSavingsPct.toFixed(2),
        (s[c].verdictMatchRate * 100).toFixed(1) + "%",
        s[c].stragglerRecoveryRate === null ? "-" : (s[c].stragglerRecoveryRate * 100).toFixed(1) + "%",
      ]),
    ),
  );

  const out = {
    app: "AgentArena AI",
    generatedAt: started.toISOString(),
    environment: { node: process.version, platform: platform(), arch: arch(), cpu: cpus()[0]?.model ?? "unknown", cpuCount: cpus().length },
    config: {
      consensusThreshold: DEFAULT_THRESHOLD,
      stragglerTimeoutMs: DEFAULT_STRAGGLER_TIMEOUT_MS,
      latencyProfile: DEFAULT_LATENCY,
      scenarios: SCENARIOS.map((s) => ({ id: s.id, title: s.title, weights: s.weights, personaBias: s.personaBias })),
    },
    cpuBenchmark: cpu,
    asyncBenchmark: asyncRes,
    durationMs: r2(Date.now() - started.getTime()),
  };
  const here = dirname(fileURLToPath(import.meta.url));
  const file = resolve(here, "..", "benchmark-results.json");
  writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  console.log("\nWrote " + file);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
