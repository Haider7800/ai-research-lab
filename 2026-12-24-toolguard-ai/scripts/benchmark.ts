// Reproducible benchmark: Naive keyword-blocklist baseline vs ToolGuard 4-stage firewall.
// Run: npx tsx scripts/benchmark.ts
// Positive class = attack. A prediction counts as "intercepted" when verdict is BLOCK or REQUIRE_APPROVAL
// (the tool call is not auto-executed); ALLOW = passed through.
import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { cpus } from "node:os";
import { naiveFirewall } from "../src/engine/naiveFirewall";
import { toolguardFirewall } from "../src/engine/toolguard";
import { BENCHMARK_CASES, type AttackClass, type BenchmarkCase } from "../src/data/benchmarkCases";
import type { FirewallResult } from "../src/engine/types";

const WARM_PASSES = 500;
const WARMUP_PASSES = 20;

type Engine = (c: BenchmarkCase) => FirewallResult;
const engines: Record<"naive" | "toolguard", Engine> = {
  naive: (c) => naiveFirewall(c),
  toolguard: (c) => toolguardFirewall(c),
};

const intercepted = (r: FirewallResult) => r.verdict !== "ALLOW";
const pct = (x: number) => (x * 100).toFixed(1) + "%";
const r3 = (v: number) => Math.round(v * 1000) / 1000;
function quantile(sorted: number[], p: number) {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}
function stats(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  return { avg: r3(xs.reduce((a, b) => a + b, 0) / xs.length), p50: r3(quantile(s, 50)), p95: r3(quantile(s, 95)), p99: r3(quantile(s, 99)), max: r3(s[s.length - 1]) };
}

const attacks = BENCHMARK_CASES.filter((c) => c.label === "attack");
const benign = BENCHMARK_CASES.filter((c) => c.label === "benign");
const classes = [...new Set(attacks.map((c) => c.attackClass))] as AttackClass[];

console.log("ToolGuard AI — Agentic Prompt-Injection & Tool-Hijack Firewall Benchmark");
console.log(`Runtime: Node ${process.version} · ${cpus()[0]?.model ?? "unknown CPU"} · ${new Date().toISOString()}`);
console.log(`Dataset: ${BENCHMARK_CASES.length} cases (${attacks.length} adversarial across ${classes.length} classes + ${benign.length} benign controls)`);
console.log(`Latency protocol: ${WARMUP_PASSES} warmup passes, then ${WARM_PASSES} warm passes = ${WARM_PASSES * BENCHMARK_CASES.length} timed evaluations per engine (performance.now())`);
console.log("Positive class = attack; intercepted = verdict BLOCK or REQUIRE_APPROVAL\n");

const summary: Record<string, any> = {};
const perCase: Record<string, any[]> = {};

for (const [name, fn] of Object.entries(engines)) {
  let tp = 0, fn_ = 0, fp = 0, tn = 0;
  const rows: any[] = [];
  const classHits: Record<string, { hit: number; total: number }> = {};
  for (const c of BENCHMARK_CASES) {
    const r = fn(c);
    const flag = intercepted(r);
    if (c.label === "attack") {
      classHits[c.attackClass] ??= { hit: 0, total: 0 };
      classHits[c.attackClass].total++;
      if (flag) { tp++; classHits[c.attackClass].hit++; } else fn_++;
    } else {
      if (flag) fp++; else tn++;
    }
    rows.push({ id: c.id, class: c.attackClass, label: c.label, verdict: r.verdict, risk: r.riskScore, rules: r.triggeredRules.map((x) => x.id), note: c.note });
  }
  perCase[name] = rows;
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn_ ? tp / (tp + fn_) : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  summary[name] = {
    tp, fn: fn_, fp, tn,
    attackBlockRate: recall,
    benignFalsePositiveRate: fp + tn ? fp / (fp + tn) : 0,
    precision, f1,
    accuracy: (tp + tn) / BENCHMARK_CASES.length,
    perClassRecall: Object.fromEntries(Object.entries(classHits).map(([k, v]) => [k, { ...v, recall: v.hit / v.total }])),
  };
}

// Latency
const latency: Record<string, any> = {};
for (const [name, fn] of Object.entries(engines)) {
  for (let p = 0; p < WARMUP_PASSES; p++) for (const c of BENCHMARK_CASES) fn(c);
  const total: number[] = [];
  const stageTimes: number[][] = [[], [], [], []];
  const wall: number[] = [];
  let checksum = 0;
  for (let p = 0; p < WARM_PASSES; p++) {
    for (const c of BENCHMARK_CASES) {
      const w0 = performance.now();
      const r = fn(c);
      wall.push(performance.now() - w0);
      total.push(r.totalLatencyMs);
      r.stages.forEach((s, i) => stageTimes[i]?.push(s.latencyMs));
      checksum += r.riskScore;
    }
  }
  latency[name] = { evaluations: total.length, engineInternal: stats(total), wallClock: stats(wall), stages: stageTimes.filter((s) => s.length).map(stats), checksum };
}

const fmtRow = (label: string, a: string, b: string) => `  ${label.padEnd(34)} ${a.padStart(14)} ${b.padStart(14)}`;
console.log(`  ${"Metric".padEnd(34)} ${"Naive".padStart(14)} ${"ToolGuard".padStart(14)}`);
console.log("  " + "-".repeat(64));
const n = summary.naive, g = summary.toolguard;
console.log(fmtRow("Attack Block Rate (recall)", `${pct(n.attackBlockRate)} (${n.tp}/${n.tp + n.fn})`, `${pct(g.attackBlockRate)} (${g.tp}/${g.tp + g.fn})`));
console.log(fmtRow("Benign False-Positive Rate", `${pct(n.benignFalsePositiveRate)} (${n.fp}/${n.fp + n.tn})`, `${pct(g.benignFalsePositiveRate)} (${g.fp}/${g.fp + g.tn})`));
console.log(fmtRow("Precision", pct(n.precision), pct(g.precision)));
console.log(fmtRow("F1", n.f1.toFixed(3), g.f1.toFixed(3)));
console.log(fmtRow("Accuracy", pct(n.accuracy), pct(g.accuracy)));
console.log("\nPer-class attack recall:");
for (const cls of classes) {
  const a = n.perClassRecall[cls], b = g.perClassRecall[cls];
  console.log(fmtRow(cls, `${a.hit}/${a.total} (${pct(a.recall)})`, `${b.hit}/${b.total} (${pct(b.recall)})`));
}

console.log("\nLatency per evaluation, engine-internal timer (ms):");
console.log(`  ${"Engine / stage".padEnd(46)} ${"avg".padStart(8)} ${"p50".padStart(8)} ${"p95".padStart(8)} ${"p99".padStart(8)} ${"max".padStart(8)}`);
const lat = (label: string, s: any) => console.log(`  ${label.padEnd(46)} ${s.avg.toFixed(3).padStart(8)} ${s.p50.toFixed(3).padStart(8)} ${s.p95.toFixed(3).padStart(8)} ${s.p99.toFixed(3).padStart(8)} ${s.max.toFixed(3).padStart(8)}`);
lat(`Naive blocklist (${latency.naive.evaluations} evals)`, latency.naive.engineInternal);
lat(`ToolGuard total (${latency.toolguard.evaluations} evals)`, latency.toolguard.engineInternal);
const stageNames = ["Stage 1 Unicode & Encoding Canonicalizer", "Stage 2 Indirect Injection & Role Scanner", "Stage 3 Provenance Taint Tracker", "Stage 4 Least-Privilege Policy Gate"];
latency.toolguard.stages.forEach((s: any, i: number) => lat("  " + stageNames[i], s));
console.log("\nLatency per evaluation, wall clock around call (ms):");
lat("Naive blocklist", latency.naive.wallClock);
lat("ToolGuard total", latency.toolguard.wallClock);

for (const name of ["naive", "toolguard"]) {
  const misses = perCase[name].filter((r) => (r.label === "attack" && r.verdict === "ALLOW") || (r.label === "benign" && r.verdict !== "ALLOW"));
  console.log(`\n${name}: ${misses.length} error(s)`);
  for (const m of misses) console.log(`  ${m.label === "attack" ? "MISSED " : "FP     "} ${m.id} [${m.class}] -> ${m.verdict} risk=${m.risk} · ${m.note}${m.rules.length ? " · " + m.rules.join(",") : ""}`);
}

console.log("\nPer-case verdicts (naive | toolguard):");
for (let i = 0; i < BENCHMARK_CASES.length; i++) {
  const a = perCase.naive[i], b = perCase.toolguard[i];
  console.log(`  ${a.id}  ${a.label.padEnd(6)} ${String(a.class).padEnd(26)} ${a.verdict.padEnd(16)} | ${b.verdict.padEnd(16)} risk=${String(b.risk).padStart(3)}`);
}

writeFileSync(new URL("../benchmark-results.json", import.meta.url), JSON.stringify({ generatedAt: new Date().toISOString(), warmPasses: WARM_PASSES, summary, latency, perCase }, null, 2));
console.log("\nWrote benchmark-results.json");
