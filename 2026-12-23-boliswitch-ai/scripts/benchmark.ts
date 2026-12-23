/**
 * BoliSwitch AI benchmark — runs the exact same src/engine/boliswitch.ts engine
 * used by the React UI over the 60-utterance corpus, then 500 warm timing passes.
 * Usage: npm run benchmark
 */
import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { runPipeline, evaluateVadFrame, type RouteResult, type Slots, type Intent } from "../src/engine/boliswitch";
import { CORPUS } from "../src/engine/corpus";

const pct = (x: number) => Math.round(x * 1000) / 10;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const r4 = (x: number) => Math.round(x * 10000) / 10000;

function slotPairs(s: Slots): string[] {
  return Object.entries(s).map(([k, v]) => k + "=" + String(v).toLowerCase());
}

function slotPRF(pick: (c: (typeof CORPUS)[number]) => RouteResult) {
  let tp = 0, fp = 0, fn = 0;
  for (const c of CORPUS) {
    const pred = new Set(slotPairs(pick(c).slots));
    const gold = new Set(slotPairs(c.slots));
    for (const p of pred) (gold.has(p) ? tp++ : fp++);
    for (const g of gold) if (!pred.has(g)) fn++;
  }
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { tp, fp, fn, precision: pct(precision), recall: pct(recall), f1: pct(f1) };
}

function accuracy(items: typeof CORPUS, pick: (c: (typeof CORPUS)[number]) => RouteResult) {
  const correct = items.filter((c) => pick(c).intent === c.intent).length;
  return { correct, total: items.length, accuracy: items.length ? pct(correct / items.length) : 0 };
}

// ---------- accuracy pass ----------
const results = CORPUS.map((c) => ({ c, r: runPipeline(c.text) }));
const boli = (c: (typeof CORPUS)[number]) => results.find((x) => x.c.id === c.id)!.r.boli;
const naive = (c: (typeof CORPUS)[number]) => results.find((x) => x.c.id === c.id)!.r.naive;

const active = CORPUS.filter((c) => c.intent !== "out_of_domain");
const drift = CORPUS.filter((c) => c.tags.includes("spelling_drift"));
const heavy = results.filter((x) => x.r.cmi >= 30).map((x) => x.c);
const ood = CORPUS.filter((c) => c.intent === "out_of_domain");
const english = CORPUS.filter((c) => c.tags.includes("english_control"));

const oodFalse = (pick: (c: (typeof CORPUS)[number]) => RouteResult) => {
  const ft = ood.filter((c) => pick(c).intent !== "out_of_domain").length;
  return { falseTriggers: ft, total: ood.length, rate: pct(ft / ood.length) };
};

const failures: Record<string, unknown[]> = { boliswitch: [], naive: [] };
for (const { c, r } of results) {
  for (const [name, res] of [["boliswitch", r.boli], ["naive", r.naive]] as const) {
    const intentOk = res.intent === c.intent;
    const gold = slotPairs(c.slots).sort().join(", ");
    const pred = slotPairs(res.slots).sort().join(", ");
    if (!intentOk || gold !== pred) {
      failures[name].push({
        id: c.id,
        text: c.text,
        goldIntent: c.intent,
        predictedIntent: res.intent,
        intentCorrect: intentOk,
        goldSlots: c.slots,
        predictedSlots: res.slots,
        cmi: r.cmi,
      });
    }
  }
}

// ---------- timing: 500 warm passes over all 60 utterances ----------
const WARMUP = 50;
const PASSES = 500;
for (let p = 0; p < WARMUP; p++) for (const c of CORPUS) runPipeline(c.text);
const total: number[] = [];
const norm: number[] = [];
const lid: number[] = [];
const route: number[] = [];
const naiveT: number[] = [];
for (let p = 0; p < PASSES; p++) {
  for (const c of CORPUS) {
    const r = runPipeline(c.text);
    total.push(r.timings.totalMs);
    norm.push(r.timings.normalizeMs);
    lid.push(r.timings.lidMs);
    route.push(r.timings.routeMs);
    naiveT.push(r.timings.naiveMs);
  }
}
function stats(a: number[]) {
  const s = [...a].sort((x, y) => x - y);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { avgMs: r4(a.reduce((x, y) => x + y, 0) / a.length), p50Ms: r4(q(0.5)), p95Ms: r4(q(0.95)), p99Ms: r4(q(0.99)) };
}

// ---------- Stage 1 VAD sanity check on synthetic frames (deterministic) ----------
function synthFrame(kind: "speech" | "silence" | "hiss", n: number, sr: number, seed: number): Float32Array {
  const f = new Float32Array(n);
  let s = seed;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296 - 0.5;
  };
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if (kind === "speech") {
      // voiced-like harmonic stack (F0 140 Hz) shaped into 300–3400 Hz + light noise
      let v = 0;
      for (let h = 3; h <= 20; h++) v += Math.sin(2 * Math.PI * 140 * h * t) / h;
      f[i] = 0.25 * v + 0.02 * rnd();
    } else if (kind === "hiss") {
      f[i] = 0.2 * rnd(); // broadband noise
    } else {
      f[i] = 0.0005 * rnd();
    }
  }
  return f;
}
const sr = 16000;
const vadChecks = (["speech", "silence", "hiss"] as const).map((kind, i) => {
  const res = evaluateVadFrame(synthFrame(kind, 1024, sr, 42 + i), sr);
  return { frame: kind, dbfs: Math.round(res.dbfs * 10) / 10, zcr: r3(res.zcr), speechBandRatio: r3(res.speechBandRatio), speechDetected: res.speech };
});
const vadTimes: number[] = [];
const vf = synthFrame("speech", 1024, sr, 7);
for (let i = 0; i < 200; i++) evaluateVadFrame(vf, sr);
for (let i = 0; i < 5000; i++) {
  const t0 = performance.now();
  evaluateVadFrame(vf, sr);
  vadTimes.push(performance.now() - t0);
}

const perUtterance = results.map(({ c, r }) => ({
  id: c.id,
  text: c.text,
  tags: c.tags,
  cmi: r.cmi,
  normalized: r.normalized.map((t) => (t.raw === t.norm ? t.raw : t.raw + "→" + t.norm)).join(" "),
  lid: r.tagged.map((t) => t.norm + "/" + t.tag).join(" "),
  gold: { intent: c.intent, slots: c.slots },
  boliswitch: { intent: r.boli.intent, slots: r.boli.slots, reason: r.boli.reason },
  naive: { intent: r.naive.intent, slots: r.naive.slots },
}));

const out = {
  generatedAt: new Date().toISOString(),
  runtime: { node: process.version, platform: process.platform + " " + process.arch },
  corpus: { total: CORPUS.length, activeCommands: active.length, outOfDomain: ood.length, spellingDrift: drift.length, heavyCodeMixCmiGte30: heavy.length, englishControls: english.length },
  intentAccuracy: {
    overall: { boliswitch: accuracy(CORPUS, boli), naive: accuracy(CORPUS, naive) },
    activeCommands: { boliswitch: accuracy(active, boli), naive: accuracy(active, naive) },
    spellingDriftSubset: { boliswitch: accuracy(drift, boli), naive: accuracy(drift, naive) },
    heavyCodeMixSubset: { boliswitch: accuracy(heavy, boli), naive: accuracy(heavy, naive), definition: "utterances whose measured Gambäck–Das CMI >= 30%" },
    englishControls: { boliswitch: accuracy(english, boli), naive: accuracy(english, naive) },
  },
  outOfDomainFalseTriggerRate: { boliswitch: oodFalse(boli), naive: oodFalse(naive) },
  slotExtraction: { boliswitch: slotPRF(boli), naive: slotPRF(naive), matching: "exact key=value match, case-insensitive, micro-averaged over all 60 utterances" },
  latency: {
    timingPasses: PASSES,
    warmupPasses: WARMUP,
    samples: total.length,
    boliswitchTotal: stats(total),
    stages: { normalize: stats(norm), lidCmi: stats(lid), route: stats(route) },
    naiveRouter: stats(naiveT),
    vadPerFrame1024: stats(vadTimes),
  },
  stage1VadSyntheticFrames: vadChecks,
  failures,
  perUtterance,
};

writeFileSync(new URL("../benchmark-results.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");

const A = out.intentAccuracy;
const line = (label: string, b: { correct: number; total: number; accuracy: number }, n: { correct: number; total: number; accuracy: number }) =>
  console.log(label.padEnd(40) + ("Naive EN: " + n.correct + "/" + n.total + " (" + n.accuracy + "%)").padEnd(28) + "BoliSwitch: " + b.correct + "/" + b.total + " (" + b.accuracy + "%)");
console.log("\n=== BoliSwitch AI — 60-utterance Urdu-English code-switching benchmark ===");
console.log("Runtime:", out.runtime.node, out.runtime.platform);
line("Overall Intent Accuracy (60)", A.overall.boliswitch, A.overall.naive);
line("Active-Command Intent Accuracy (50)", A.activeCommands.boliswitch, A.activeCommands.naive);
line("Spelling-Drift Subset Accuracy", A.spellingDriftSubset.boliswitch, A.spellingDriftSubset.naive);
line("Heavy Code-Mix (CMI>=30%) Subset Acc.", A.heavyCodeMixSubset.boliswitch, A.heavyCodeMixSubset.naive);
line("English-Control Accuracy", A.englishControls.boliswitch, A.englishControls.naive);
const O = out.outOfDomainFalseTriggerRate;
console.log("Out-of-Domain False-Trigger Rate".padEnd(40) + ("Naive EN: " + O.naive.falseTriggers + "/" + O.naive.total + " (" + O.naive.rate + "%)").padEnd(28) + "BoliSwitch: " + O.boliswitch.falseTriggers + "/" + O.boliswitch.total + " (" + O.boliswitch.rate + "%)");
const S = out.slotExtraction;
console.log("Slot P / R / F1  Naive EN : " + S.naive.precision + " / " + S.naive.recall + " / " + S.naive.f1 + "   (tp " + S.naive.tp + ", fp " + S.naive.fp + ", fn " + S.naive.fn + ")");
console.log("Slot P / R / F1  BoliSwitch: " + S.boliswitch.precision + " / " + S.boliswitch.recall + " / " + S.boliswitch.f1 + "   (tp " + S.boliswitch.tp + ", fp " + S.boliswitch.fp + ", fn " + S.boliswitch.fn + ")");
const L = out.latency;
console.log("\nLatency over " + L.samples + " timed routings (" + PASSES + " passes x 60):");
console.log("  BoliSwitch total  avg " + L.boliswitchTotal.avgMs + " ms | p50 " + L.boliswitchTotal.p50Ms + " | p95 " + L.boliswitchTotal.p95Ms + " | p99 " + L.boliswitchTotal.p99Ms);
console.log("  Normalize         avg " + L.stages.normalize.avgMs + " ms | p95 " + L.stages.normalize.p95Ms);
console.log("  LID + CMI         avg " + L.stages.lidCmi.avgMs + " ms | p95 " + L.stages.lidCmi.p95Ms);
console.log("  Route             avg " + L.stages.route.avgMs + " ms | p95 " + L.stages.route.p95Ms);
console.log("  Naive EN router   avg " + L.naiveRouter.avgMs + " ms | p95 " + L.naiveRouter.p95Ms);
console.log("  Stage-1 VAD/frame avg " + L.vadPerFrame1024.avgMs + " ms | p95 " + L.vadPerFrame1024.p95Ms);
console.log("\nStage-1 VAD synthetic frames:", JSON.stringify(vadChecks));
for (const k of ["boliswitch", "naive"] as const) {
  console.log("\n" + k + " intent/slot mismatches (" + failures[k].length + "):");
  for (const f of failures[k] as any[]) console.log("  #" + f.id + " \"" + f.text + "\" gold=" + f.goldIntent + " " + JSON.stringify(f.goldSlots) + " pred=" + f.predictedIntent + " " + JSON.stringify(f.predictedSlots));
}
console.log("\nSaved benchmark-results.json");
