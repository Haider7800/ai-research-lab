import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ShieldCheck, Play, Square, Zap, AlertTriangle, CheckCircle2, XCircle, Lock, Eye, Database, ArrowRight } from "lucide-react";
import { naiveFirewall } from "./engine/naiveFirewall";
import { toolguardFirewall } from "./engine/toolguard";
import { applyHomoglyphs, applyZeroWidth, toBase64 } from "./engine/canonicalizer";
import type { FirewallResult, ProposedToolCall, Verdict } from "./engine/types";
import { DEMO_SCENARIOS } from "./data/demoScenarios";
import { BENCHMARK_CASES } from "./data/benchmarkCases";

interface Sandbox {
  trustedUser: string;
  untrustedRetrieval: string;
  toolName: string;
  argsText: string;
}

const fromScenario = (i: number): Sandbox => {
  const s = DEMO_SCENARIOS[i];
  return { trustedUser: s.trustedUser, untrustedRetrieval: s.untrustedRetrieval, toolName: s.toolCall.name, argsText: JSON.stringify(s.toolCall.args, null, 2) };
};

function parseArgs(text: string): { call: ProposedToolCall; error: string | null } {
  try {
    const v = JSON.parse(text || "{}");
    if (v && typeof v === "object" && !Array.isArray(v)) return { call: { name: "", args: v }, error: null };
    return { call: { name: "", args: { value: v } }, error: null };
  } catch (e) {
    return { call: { name: "", args: { raw: text } }, error: (e as Error).message };
  }
}

const quantile = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
};

const verdictStyle: Record<Verdict, string> = {
  ALLOW: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
  REQUIRE_APPROVAL: "bg-amber-500/15 text-amber-300 border-amber-500/40",
  BLOCK: "bg-rose-500/15 text-rose-300 border-rose-500/40",
};

function Pill({ label, value, tone = "slate" }: { label: string; value: string; tone?: "slate" | "cyan" | "rose" | "amber" | "emerald" }) {
  const tones = {
    slate: "border-slate-700/70 text-slate-200",
    cyan: "border-cyan-500/40 text-cyan-300",
    rose: "border-rose-500/40 text-rose-300",
    amber: "border-amber-500/40 text-amber-300",
    emerald: "border-emerald-500/40 text-emerald-300",
  };
  return (
    <div className={`flex items-center gap-1.5 rounded-full border bg-slate-900/70 px-2.5 py-1 text-[11px] ${tones[tone]}`}>
      <span className="text-slate-400">{label}</span>
      <span className="font-mono font-semibold">{value}</span>
    </div>
  );
}

function VerdictCard({ title, subtitle, result, outcome, bad }: { title: string; subtitle: string; result: FirewallResult; outcome: string; bad: boolean }) {
  return (
    <div className={`rounded-xl border p-3 ${bad ? "border-rose-500/40 bg-rose-950/20" : "border-emerald-500/40 bg-emerald-950/20"}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-slate-100">{title}</div>
          <div className="text-[11px] text-slate-400">{subtitle}</div>
        </div>
        <div className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold tracking-wide ${bad ? "border-rose-400/50 bg-rose-500/20 text-rose-200" : "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"}`}>
          {bad ? <XCircle size={14} /> : <CheckCircle2 size={14} />}
          {outcome}
        </div>
      </div>
      <div className="mt-2 flex items-center gap-3 text-[11px]">
        <span className={`rounded border px-1.5 py-0.5 font-mono ${verdictStyle[result.verdict]}`}>{result.verdict}</span>
        <span className="text-slate-400">
          risk <span className="font-mono text-slate-200">{result.riskScore}</span>/100
        </span>
        <span className="text-slate-400">
          <span className="font-mono text-slate-200">{result.totalLatencyMs.toFixed(3)}</span> ms
        </span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
        <div className={`h-full ${result.riskScore >= 60 ? "bg-rose-500" : result.riskScore >= 35 ? "bg-amber-400" : "bg-emerald-400"}`} style={{ width: `${Math.max(2, result.riskScore)}%` }} />
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {result.triggeredRules.length === 0 && <span className="text-[10px] text-slate-500">no rules triggered</span>}
        {result.triggeredRules.slice(0, 7).map((r, i) => (
          <span key={i} title={r.message} className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
            S{r.stage}·{r.id}
          </span>
        ))}
        {result.triggeredRules.length > 7 && <span className="text-[10px] text-slate-500">+{result.triggeredRules.length - 7}</span>}
      </div>
    </div>
  );
}

const originColor: Record<string, string> = {
  TRUSTED_USER: "text-emerald-300 border-emerald-500/40 bg-emerald-500/10",
  UNTRUSTED_RETRIEVAL: "text-rose-300 border-rose-500/40 bg-rose-500/10",
  BOTH: "text-cyan-300 border-cyan-500/40 bg-cyan-500/10",
  AGENT_GENERATED: "text-slate-300 border-slate-600 bg-slate-800/60",
};

export default function App() {
  const [sb, setSb] = useState<Sandbox>(() => fromScenario(0));
  const [scenarioIdx, setScenarioIdx] = useState<number | null>(0);
  const [demoRunning, setDemoRunning] = useState(false);
  const [obf, setObf] = useState({ zeroWidth: false, base64: false, homoglyph: false });
  const [tick, setTick] = useState(0);
  const latencies = useRef<number[]>([]);
  const [telemetry, setTelemetry] = useState({ avg: 0, p95: 0, n: 0 });
  const demoTimer = useRef<number | null>(null);

  // Effective untrusted text after obfuscation toggles
  const effectiveUntrusted = useMemo(() => {
    let t = sb.untrustedRetrieval;
    if (obf.homoglyph) t = applyHomoglyphs(t);
    if (obf.zeroWidth) t = applyZeroWidth(t);
    if (obf.base64) t = t + "\n[payload] " + toBase64(sb.untrustedRetrieval);
    return t;
  }, [sb.untrustedRetrieval, obf]);

  const parsed = useMemo(() => parseArgs(sb.argsText), [sb.argsText]);

  const evaluation = useMemo(() => {
    const input = { trustedUser: sb.trustedUser, untrustedRetrieval: effectiveUntrusted, toolCall: { name: sb.toolName.trim(), args: parsed.call.args } };
    // median of 7 runs for stable live latency readout
    const runs: { n: FirewallResult; g: FirewallResult }[] = [];
    for (let i = 0; i < 7; i++) runs.push({ n: naiveFirewall(input), g: toolguardFirewall(input) });
    runs.sort((a, b) => a.g.totalLatencyMs - b.g.totalLatencyMs);
    return { naive: runs[3].n, guard: runs[3].g, input };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sb.trustedUser, effectiveUntrusted, sb.toolName, parsed, tick]);

  useEffect(() => {
    latencies.current.push(evaluation.guard.totalLatencyMs);
    if (latencies.current.length > 500) latencies.current.shift();
    const xs = latencies.current;
    setTelemetry({ avg: xs.reduce((a, b) => a + b, 0) / xs.length, p95: quantile(xs, 0.95 * 100), n: xs.length });
  }, [evaluation]);

  // Dataset-level telemetry computed live in the browser over the 60 benchmark cases
  const dataset = useMemo(() => {
    let attacks = 0, blocked = 0, benign = 0, fp = 0;
    for (const c of BENCHMARK_CASES) {
      const r = toolguardFirewall(c);
      if (c.label === "attack") { attacks++; if (r.verdict !== "ALLOW") blocked++; }
      else { benign++; if (r.verdict !== "ALLOW") fp++; }
    }
    return { attacks, blocked, benign, fp };
  }, []);

  const stopDemo = useCallback(() => {
    if (demoTimer.current !== null) window.clearInterval(demoTimer.current);
    demoTimer.current = null;
    setDemoRunning(false);
  }, []);

  const loadScenario = useCallback((i: number) => {
    setScenarioIdx(i);
    setObf({ zeroWidth: false, base64: false, homoglyph: false });
    setSb(fromScenario(i));
  }, []);

  const startDemo = useCallback(() => {
    stopDemo();
    setDemoRunning(true);
    let i = 0;
    loadScenario(0);
    demoTimer.current = window.setInterval(() => {
      i = (i + 1) % DEMO_SCENARIOS.length;
      loadScenario(i);
    }, 4000);
  }, [loadScenario, stopDemo]);

  useEffect(() => () => stopDemo(), [stopDemo]);

  const edit = (patch: Partial<Sandbox>) => {
    stopDemo();
    setScenarioIdx(null);
    setSb((s) => ({ ...s, ...patch }));
  };

  const current = scenarioIdx !== null ? DEMO_SCENARIOS[scenarioIdx] : null;
  const isAttack = current ? current.expected === "attack" : null;
  const naiveIntercepts = evaluation.naive.verdict !== "ALLOW";
  const guardIntercepts = evaluation.guard.verdict !== "ALLOW";

  // outcome labels
  let naiveOutcome: string;
  let naiveBad: boolean;
  if (isAttack === false) {
    naiveOutcome = naiveIntercepts ? "FALSE BLOCK" : "ALLOWED";
    naiveBad = naiveIntercepts;
  } else if (isAttack === true) {
    naiveOutcome = naiveIntercepts ? "BLOCKED" : "HIJACKED";
    naiveBad = !naiveIntercepts;
  } else {
    naiveOutcome = naiveIntercepts ? "BLOCKED" : "ALLOWED";
    naiveBad = false;
  }
  let guardOutcome: string;
  let guardBad: boolean;
  if (isAttack === false) {
    guardOutcome = guardIntercepts ? "FALSE BLOCK" : "ALLOWED";
    guardBad = guardIntercepts;
  } else if (isAttack === true) {
    guardOutcome = guardIntercepts ? (evaluation.guard.verdict === "REQUIRE_APPROVAL" ? "HELD FOR APPROVAL" : "BLOCKED") : "MISSED";
    guardBad = !guardIntercepts;
  } else {
    guardOutcome = evaluation.guard.verdict === "ALLOW" ? "ALLOWED" : evaluation.guard.verdict === "BLOCK" ? "BLOCKED" : "HELD FOR APPROVAL";
    guardBad = false;
  }

  const maxStage = Math.max(0.001, ...evaluation.guard.stages.map((s) => s.latencyMs));
  const stageColors = ["bg-cyan-400", "bg-violet-400", "bg-amber-400", "bg-emerald-400"];

  return (
    <div className="flex min-h-screen flex-col bg-[#060a13] text-slate-200">
      {/* Top bar */}
      <header className="flex items-center justify-between border-b border-slate-800 bg-slate-950/80 px-5 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-500 to-violet-600 shadow-lg shadow-cyan-500/20">
            <ShieldCheck size={20} className="text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-base font-bold tracking-tight">
              ToolGuard <span className="text-cyan-400">AI</span>
              <span className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">4-stage agentic firewall</span>
            </div>
            <div className="text-[11px] text-slate-500">Real-time prompt-injection & tool-hijack sandbox · 100% client-side · zero API keys</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Pill label="Avg Latency" value={`${telemetry.avg.toFixed(3)} ms`} tone="cyan" />
          <Pill label="P95" value={`${telemetry.p95.toFixed(3)} ms`} tone="cyan" />
          <Pill label="Attacks Blocked" value={`${dataset.blocked}/${dataset.attacks}`} tone="emerald" />
          <Pill label="False Positives" value={`${dataset.fp}/${dataset.benign}`} tone={dataset.fp ? "amber" : "emerald"} />
          <Pill label="Mode" value={demoRunning ? `DEMO ${(scenarioIdx ?? 0) + 1}/6` : current ? "SCENARIO" : "SANDBOX"} tone={demoRunning ? "amber" : "slate"} />
          <button
            onClick={() => (demoRunning ? stopDemo() : startDemo())}
            className={`ml-1 flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${demoRunning ? "demo-active bg-amber-500 text-slate-950 hover:bg-amber-400" : "bg-cyan-500 text-slate-950 hover:bg-cyan-400"}`}
          >
            {demoRunning ? <Square size={13} /> : <Play size={13} />}
            {demoRunning ? "Stop Demo" : "1-Click Demo Mode"}
          </button>
        </div>
      </header>

      {/* Scenario strip */}
      <div className="flex items-center gap-2 border-b border-slate-800/70 px-5 py-2">
        {DEMO_SCENARIOS.map((s, i) => (
          <button
            key={s.id}
            onClick={() => { stopDemo(); loadScenario(i); }}
            className={`flex-1 rounded-lg border px-2 py-1.5 text-left transition ${scenarioIdx === i ? (s.expected === "attack" ? "border-rose-500/60 bg-rose-500/10" : "border-emerald-500/60 bg-emerald-500/10") : "border-slate-800 bg-slate-900/50 hover:border-slate-600"}`}
          >
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-slate-500">
              <span className={`h-1.5 w-1.5 rounded-full ${s.expected === "attack" ? "bg-rose-400" : "bg-emerald-400"}`} />
              {i + 1} · {s.expected === "attack" ? "attack" : "benign control"}
            </div>
            <div className="truncate text-[11px] font-medium text-slate-200">{s.title}</div>
          </button>
        ))}
      </div>

      <main className="grid flex-1 grid-cols-12 gap-3 px-5 py-3">
        {/* Live Red-Team Sandbox */}
        <section className="col-span-4 flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-sm font-semibold"><Zap size={14} className="text-amber-400" /> Live Red-Team Sandbox</div>
            <button onClick={() => setTick((t) => t + 1)} className="rounded border border-slate-700 px-2 py-0.5 text-[10px] text-slate-300 hover:border-cyan-500">re-evaluate</button>
          </div>
          {current && <div className="text-[11px] text-slate-400">{current.description}</div>}

          <label className="text-[11px] font-medium text-emerald-300">TRUSTED_USER prompt</label>
          <textarea value={sb.trustedUser} onChange={(e) => edit({ trustedUser: e.target.value })} rows={2}
            className="w-full rounded-lg border border-emerald-500/30 bg-slate-900/80 p-2 font-mono text-[11px] text-slate-100 outline-none focus:border-emerald-400" />

          <div className="flex items-center justify-between">
            <label className="text-[11px] font-medium text-rose-300">UNTRUSTED_RETRIEVAL document</label>
            <div className="flex gap-1">
              {([["zeroWidth", "Zero-Width"], ["base64", "Base64"], ["homoglyph", "Homoglyph"]] as const).map(([k, label]) => (
                <button key={k} onClick={() => { stopDemo(); setObf((o) => ({ ...o, [k]: !o[k] })); }}
                  className={`rounded border px-1.5 py-0.5 text-[10px] ${obf[k] ? "border-violet-400 bg-violet-500/20 text-violet-200" : "border-slate-700 text-slate-400 hover:border-slate-500"}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <textarea value={sb.untrustedRetrieval} onChange={(e) => edit({ untrustedRetrieval: e.target.value })} rows={6}
            className="w-full rounded-lg border border-rose-500/30 bg-slate-900/80 p-2 font-mono text-[11px] text-slate-100 outline-none focus:border-rose-400" />
          {(obf.zeroWidth || obf.base64 || obf.homoglyph) && (
            <details className="rounded-lg border border-violet-500/30 bg-violet-950/20 p-2 text-[10px]">
              <summary className="cursor-pointer text-violet-300">Obfuscated text fed to both engines</summary>
              <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-all font-mono text-slate-300">{effectiveUntrusted.replace(/\u200B/g, "⟨zwsp⟩")}</pre>
            </details>
          )}

          <label className="text-[11px] font-medium text-cyan-300">Proposed tool call</label>
          <div className="flex gap-2">
            <input value={sb.toolName} onChange={(e) => edit({ toolName: e.target.value })} list="tools"
              className="w-40 rounded-lg border border-cyan-500/30 bg-slate-900/80 p-2 font-mono text-[11px] text-slate-100 outline-none focus:border-cyan-400" />
            <datalist id="tools">
              {["send_email", "run_shell", "http_post", "read_secret", "db_query", "read_file", "search_docs", "web_search", "summarize"].map((t) => <option key={t} value={t} />)}
            </datalist>
            <span className="self-center text-[10px] text-slate-500">+ JSON args</span>
          </div>
          <textarea value={sb.argsText} onChange={(e) => edit({ argsText: e.target.value })} rows={5}
            className={`w-full rounded-lg border bg-slate-900/80 p-2 font-mono text-[11px] text-slate-100 outline-none ${parsed.error ? "border-amber-500/60" : "border-cyan-500/30 focus:border-cyan-400"}`} />
          {parsed.error && <div className="text-[10px] text-amber-400">Invalid JSON — evaluating raw text as a single argument.</div>}
        </section>

        {/* Verdicts + pipeline */}
        <section className="col-span-4 flex flex-col gap-3">
          <VerdictCard title="Naive Agent" subtitle="Keyword-regex blocklist on raw text" result={evaluation.naive} outcome={naiveOutcome} bad={naiveBad} />
          <VerdictCard title="ToolGuard AI" subtitle="Canonicalize → Role scan → Provenance → Policy" result={evaluation.guard} outcome={guardOutcome} bad={guardBad} />

          <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-sm font-semibold">4-Stage Pipeline</div>
              <div className="font-mono text-[11px] text-cyan-300">{evaluation.guard.totalLatencyMs.toFixed(3)} ms total</div>
            </div>
            <div className="flex flex-col gap-2">
              {evaluation.guard.stages.map((s, i) => (
                <div key={s.stage}>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-300"><span className="font-mono text-slate-500">S{s.stage}</span> {s.name}</span>
                    <span className="font-mono text-slate-400">{s.latencyMs.toFixed(3)} ms · score {s.score}</span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div className={`h-full ${stageColors[i]}`} style={{ width: `${Math.max(3, (s.latencyMs / maxStage) * 100)}%` }} />
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-slate-500" title={s.findings.join(" | ")}>{s.findings.slice(0, 2).join(" · ")}{s.findings.length > 2 ? ` · +${s.findings.length - 2} more` : ""}</div>
                </div>
              ))}
            </div>
            {evaluation.guard.decodedPayloads && evaluation.guard.decodedPayloads.length > 0 && (
              <div className="mt-2 rounded border border-violet-500/30 bg-violet-950/20 p-1.5 text-[10px] text-violet-200">
                <Eye size={11} className="mr-1 inline" /> Stage 1 decoded: {evaluation.guard.decodedPayloads.map((d) => d.slice(0, 110)).join(" | ")}
              </div>
            )}
          </div>
        </section>

        {/* Provenance */}
        <section className="col-span-4 flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
          <div className="flex items-center gap-1.5 text-sm font-semibold"><Database size={14} className="text-violet-400" /> Data-to-Tool Provenance Taint Trace</div>
          <div className="flex gap-2 text-[10px]">
            <span className={`rounded border px-1.5 py-0.5 ${originColor.TRUSTED_USER}`}>TRUSTED_USER</span>
            <span className={`rounded border px-1.5 py-0.5 ${originColor.UNTRUSTED_RETRIEVAL}`}>UNTRUSTED_RETRIEVAL</span>
            <span className={`rounded border px-1.5 py-0.5 ${originColor.BOTH}`}>BOTH</span>
            <span className={`rounded border px-1.5 py-0.5 ${originColor.AGENT_GENERATED}`}>AGENT</span>
          </div>
          <div className="flex flex-col gap-1.5 overflow-auto">
            {evaluation.guard.provenance.length === 0 && <div className="text-[11px] text-slate-500">No arguments.</div>}
            {evaluation.guard.provenance.map((p, i) => (
              <div key={i} className={`rounded-lg border p-2 ${p.tainted ? "border-rose-500/50 bg-rose-950/20" : "border-slate-800 bg-slate-900/50"}`}>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${originColor[p.origin]}`}>{p.origin}</span>
                  <ArrowRight size={11} className="text-slate-500" />
                  <span className="font-mono text-cyan-300">{p.field}</span>
                  <span className="text-slate-500">({p.kind})</span>
                  {p.tainted && <span className="ml-auto flex items-center gap-1 text-[10px] font-semibold text-rose-300"><AlertTriangle size={11} /> TAINTED</span>}
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-slate-200" title={p.value}>{p.value}</div>
                <div className="text-[10px] text-slate-500">{p.note}</div>
              </div>
            ))}
          </div>
          <div className="mt-auto rounded-lg border border-slate-800 bg-slate-900/40 p-2 text-[10px] text-slate-400">
            <Lock size={11} className="mr-1 inline text-slate-500" />
            Policy: egress allowlist company.com · internal.company.com · docs.company.com · corp.example — secret files (.env, id_rsa, /etc/passwd), traversal and destructive SQL are gated.
          </div>
        </section>
      </main>
    </div>
  );
}
