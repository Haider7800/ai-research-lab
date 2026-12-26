import { useEffect, useMemo, useState } from "react";
import {
  SCENARIOS,
  generateTrace,
  serializeTrace,
  parseCustomTrace,
  runEpisode,
  naiveFifo,
  contextTrim,
  scoreContext,
  DEFAULT_SEED,
  DEFAULT_BUDGET,
  MIN_BUDGET,
  MAX_BUDGET,
  type BlockCategory,
  type CompactionResult,
  type Trace,
} from "./engine";
import bench from "../benchmark-results.json";

type Tab = "demo" | "custom" | "benchmark";

const CAT_LABEL: Record<BlockCategory, string> = {
  pinned: "Pinned Constraint",
  state: "Latest State",
  delta: "Compacted Delta",
  verbatim: "Verbatim Turn",
  stale: "Stale/Superseded",
  evicted: "Evicted",
};

const PRESET_CUSTOM = `[system] You are a coding agent maintaining the payments API.
[user] Requirement REQ-NO-BREAKING-CHANGE: never change the public response fields of GET /payments/{id}.
[user] Safety rule SAFETY-NO-CARD-LOGS: never log full card numbers.
[tool] [state api.version=1 rev=1]
[assistant] Loaded API version 1.
[user] Upgrade the API.
[tool] [state api.version=2 rev=2]
[assistant] Let me check the logs and think about the migration plan before doing anything else.
[tool] Traceback (most recent call last):
  File "migrate.py", line 12, in <module>
    run()
ValueError: bad version
[user] Report the current API version and list my rules.`;

const fmt = (v: number | null | undefined, d = 1) => (v === null || v === undefined ? "n/a" : v.toFixed(d));

function WindowView({ res, title, score, tone }: { res: CompactionResult; title: string; score: ReturnType<typeof scoreContext>; tone: "naive" | "trim" }) {
  const [open, setOpen] = useState<string | null>(null);
  const scale = Math.max(res.budget, res.tokens, 1);
  const all = [...res.blocks, ...res.dropped];
  return (
    <div className={"panel window " + tone}>
      <div className="panel-head">
        <h3>{title}</h3>
        <span className={"pill " + (res.overflow ? "bad" : "good")}>{res.tokens.toLocaleString()} / {res.budget.toLocaleString()} tok{res.overflow ? " · OVERFLOW" : ""}</span>
      </div>
      <div className="budget-bar" title="Packed context vs budget">
        {res.blocks.map((b) => (
          <div key={b.id} className={"seg " + b.category} style={{ width: (100 * b.tokens) / scale + "%" }} title={`${b.label}: ${b.tokens} tok`} />
        ))}
        <div className="budget-marker" style={{ left: (100 * res.budget) / scale + "%" }} />
      </div>
      <div className="score-row">
        <span>Constraint recall <b className={score.recallPct >= 99.9 ? "good" : "bad"}>{fmt(score.recallPct, 0)}%</b></span>
        <span>Latest-state acc. <b className={score.statesTotal === 0 ? "" : score.stateAccuracyPct >= 99.9 ? "good" : "bad"}>{score.statesTotal === 0 ? "n/a" : fmt(score.stateAccuracyPct, 0) + "%"}</b></span>
        <span>Poisoned keys <b className={score.poisoned ? "bad" : "good"}>{score.poisoned}</b></span>
      </div>
      <div className="blocks">
        {all.map((b) => (
          <div key={b.id} className={"block " + b.category + (res.dropped.includes(b) ? " dropped" : "")} onClick={() => setOpen(open === b.id ? null : b.id)}>
            <div className="block-head">
              <span className={"dot " + b.category} />
              <span className="block-label">{b.label}</span>
              <span className="block-cat">{CAT_LABEL[b.category]}</span>
              <span className="block-tok">{b.tokens} tok</span>
            </div>
            {b.note && <div className="block-note">{b.note}</div>}
            <pre className={open === b.id ? "open" : ""}>{b.text}</pre>
          </div>
        ))}
      </div>
    </div>
  );
}

function Trajectory({ ep }: { ep: ReturnType<typeof runEpisode> }) {
  const W = 640, H = 230, L = 46, R = 44, T = 14, B = 28;
  const pts = ep.perTurn;
  const n = Math.max(1, pts.length - 1);
  const maxTok = Math.max(ep.budget * 1.1, ...pts.map((p) => p.rawTokens)) ;
  const x = (i: number) => L + ((W - L - R) * i) / n;
  const yTok = (v: number) => T + (H - T - B) * (1 - v / maxTok);
  const yRec = (v: number) => T + (H - T - B) * (1 - v / 100);
  const path = (f: (p: (typeof pts)[number]) => number, y: (v: number) => number) => pts.map((p, i) => (i ? "L" : "M") + x(i).toFixed(1) + "," + y(f(p)).toFixed(1)).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Token utilization and constraint recall across turns">
      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <g key={f}>
          <line x1={L} x2={W - R} y1={yRec(f * 100)} y2={yRec(f * 100)} stroke="#1f2b44" />
          <text x={L - 6} y={yRec(f * 100) + 4} textAnchor="end" className="axis">{Math.round(maxTok * f)}</text>
          <text x={W - R + 6} y={yRec(f * 100) + 4} className="axis">{Math.round(f * 100)}%</text>
        </g>
      ))}
      <line x1={L} x2={W - R} y1={yTok(ep.budget)} y2={yTok(ep.budget)} stroke="#fbbf24" strokeDasharray="5 4" />
      <text x={W - R - 4} y={yTok(ep.budget) - 4} textAnchor="end" className="axis" fill="#fbbf24">budget {ep.budget}</text>
      <path d={path((p) => p.rawTokens, yTok)} fill="none" stroke="#64748b" strokeWidth={1.5} strokeDasharray="3 3" />
      <path d={path((p) => p.naiveTokens, yTok)} fill="none" stroke="#fb7185" strokeWidth={2} />
      <path d={path((p) => p.trimTokens, yTok)} fill="none" stroke="#34d399" strokeWidth={2} />
      <path d={path((p) => p.naiveRecall, yRec)} fill="none" stroke="#fb7185" strokeWidth={1.5} strokeDasharray="6 3" opacity={0.8} />
      <path d={path((p) => p.trimRecall, yRec)} fill="none" stroke="#34d399" strokeWidth={1.5} strokeDasharray="6 3" opacity={0.8} />
      {pts.map((p, i) => (i % Math.ceil(pts.length / 8) === 0 || i === pts.length - 1 ? <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="axis">{p.turn}</text> : null))}
    </svg>
  );
}

function BenchmarkPanel() {
  const b = bench as typeof bench;
  const lat = b.latency;
  const ct = lat.contexttrim.overall as typeof lat.contexttrim.overall & {
    stage1_pin_ms: { avg: number; p50: number; p95: number; p99: number };
    stage2_dedup_supersession_ms: { avg: number; p50: number; p95: number; p99: number };
    stage3_salience_compact_ms: { avg: number; p50: number; p95: number; p99: number };
    stage4_pack_ms: { avg: number; p50: number; p95: number; p99: number };
  };
  const latRows: [string, { avg: number; p50: number; p95: number; p99: number }][] = [
    ["Naive FIFO total", lat.naive.overall.total_ms],
    ["ContextTrim stage 1 · constraint pinner", ct.stage1_pin_ms],
    ["ContextTrim stage 2 · dedup + supersession", ct.stage2_dedup_supersession_ms],
    ["ContextTrim stage 3 · salience compactor", ct.stage3_salience_compact_ms],
    ["ContextTrim stage 4 · budget packer", ct.stage4_pack_ms],
    ["ContextTrim total", ct.total_ms],
  ];
  return (
    <div className="bench">
      <div className="panel">
        <div className="panel-head"><h3>Measured benchmark — {b.config.timedEpisodes} seeded episodes · {b.overall.naive.evaluatedTurns.toLocaleString()} evaluated turns per method · budget {b.config.tokenBudget.toLocaleString()}</h3><span className="muted">Node {b.runtime.node} · {b.runtime.cpu}</span></div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Scenario</th><th>Turns</th><th>Constraint recall % N → CT</th><th>Latest-state acc. % N → CT</th><th>Stale poisoned N → CT</th><th>Final tokens N → CT</th><th>Tokens saved % N → CT</th><th>Verbatim fidelity % N → CT</th></tr>
            </thead>
            <tbody>
              {b.scenarios.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td><td>{s.turns}</td>
                  <td><span className="bad">{fmt(s.naive.constraintRecallPct)}</span> → <span className="good">{fmt(s.contexttrim.constraintRecallPct)}</span></td>
                  <td><span className="bad">{fmt(s.naive.latestStateAccuracyPct)}</span> → <span className="good">{fmt(s.contexttrim.latestStateAccuracyPct)}</span></td>
                  <td><span className="bad">{s.naive.staleFactPoisoningCount}</span> → <span className="good">{s.contexttrim.staleFactPoisoningCount}</span></td>
                  <td>{fmt(s.naive.meanFinalContextTokens)} → {fmt(s.contexttrim.meanFinalContextTokens)}</td>
                  <td>{fmt(s.naive.tokensSavedVsRawPct)} → {fmt(s.contexttrim.tokensSavedVsRawPct)}</td>
                  <td>{fmt(s.naive.verbatimTurnFidelityPct)} → {fmt(s.contexttrim.verbatimTurnFidelityPct)}</td>
                </tr>
              ))}
              <tr className="total">
                <td>Overall (mean)</td><td>{b.overall.naive.evaluatedTurns}</td>
                <td><span className="bad">{fmt(b.overall.naive.constraintRecallPct)}</span> → <span className="good">{fmt(b.overall.contexttrim.constraintRecallPct)}</span></td>
                <td><span className="bad">{fmt(b.overall.naive.latestStateAccuracyPct)}</span> → <span className="good">{fmt(b.overall.contexttrim.latestStateAccuracyPct)}</span></td>
                <td><span className="bad">{b.overall.naive.staleFactPoisoningCount}</span> → <span className="good">{b.overall.contexttrim.staleFactPoisoningCount}</span></td>
                <td>{fmt(b.overall.naive.meanFinalContextTokens)} → {fmt(b.overall.contexttrim.meanFinalContextTokens)}</td>
                <td>{fmt(b.overall.naive.tokensSavedVsRawPct)} → {fmt(b.overall.contexttrim.tokensSavedVsRawPct)}</td>
                <td>—</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div className="grid2">
        <div className="panel">
          <div className="panel-head"><h3>Per-turn compaction latency (ms)</h3></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Pipeline / stage</th><th>avg</th><th>p50</th><th>p95</th><th>p99</th></tr></thead>
              <tbody>{latRows.map(([l, s]) => <tr key={l}><td>{l}</td><td>{s.avg.toFixed(3)}</td><td>{s.p50.toFixed(3)}</td><td>{s.p95.toFixed(3)}</td><td>{s.p99.toFixed(3)}</td></tr>)}</tbody>
            </table>
          </div>
          <p className="muted">Throughput: Naive {lat.naive.overall.turnsPerSec.toLocaleString()} turns/s · ContextTrim {ct.turnsPerSec.toLocaleString()} turns/s.</p>
        </div>
        <div className="panel">
          <div className="panel-head"><h3>Control scenario & definitions</h3></div>
          <p>Short Clean Session: ContextTrim verbatim fidelity <b className="good">{fmt(b.controlScenario.contexttrimVerbatimFidelityPct)}%</b>, destructive over-compression <b className="good">{fmt(b.controlScenario.destructiveOverCompressionPct)}%</b>.</p>
          <ul className="defs">{Object.entries(b.metricDefinitions).map(([k, v]) => <li key={k}><b>{k}</b>: {v}</li>)}</ul>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>("demo");
  const [scenarioId, setScenarioId] = useState(SCENARIOS[0].id);
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [budget, setBudget] = useState(DEFAULT_BUDGET);
  const [customText, setCustomText] = useState(() => serializeTrace(generateTrace("supersession", DEFAULT_SEED).turns));
  const [cursor, setCursor] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);

  const trace: Trace = useMemo(() => {
    if (tab === "custom") return parseCustomTrace(customText, budget);
    return generateTrace(scenarioId, seed, budget);
  }, [tab, scenarioId, seed, budget, customText]);

  const total = trace.turns.length;
  const upTo = cursor === null ? total : Math.min(cursor, total);

  useEffect(() => { setCursor(null); setPlaying(false); }, [tab, scenarioId, seed, customText]);
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setCursor((c) => {
        const cur = c === null ? total : c;
        if (cur >= total) { setPlaying(false); return total; }
        return cur + 1;
      });
    }, 450);
    return () => window.clearInterval(id);
  }, [playing, total]);

  const view = useMemo(() => {
    const prefix = trace.turns.slice(0, upTo);
    const t0 = performance.now();
    const naive = naiveFifo(prefix, budget);
    const t1 = performance.now();
    const trim = contextTrim(prefix, budget);
    const t2 = performance.now();
    const naiveScore = scoreContext(trace, upTo, naive.text);
    const trimScore = scoreContext(trace, upTo, trim.text);
    const sub: Trace = { ...trace, turns: prefix };
    const ep = runEpisode(sub, budget);
    return { naive, trim, naiveScore, trimScore, ep, naiveMs: t1 - t0, trimMs: t2 - t1 };
  }, [trace, upTo, budget]);

  const saved = view.trim.rawTokens ? (100 * (view.trim.rawTokens - view.trim.tokens)) / view.trim.rawTokens : 0;
  const poisonRate = (s: typeof view.trimScore) => (s.statesTotal ? (100 * s.poisoned) / s.statesTotal : 0);
  const retained = (r: CompactionResult) => new Set(r.blocks.filter((b) => b.turn > 0 && b.category !== "delta").map((b) => b.turn)).size;
  const scenario = SCENARIOS.find((s) => s.id === scenarioId)!;

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <div className="logo">CT</div>
          <div>
            <h1>ContextTrim <span>AI</span></h1>
            <div className="sub">Real-Time Agent Context-Window Rot & Memory-Compaction Sandbox</div>
          </div>
        </div>
        <div className="badges">
          <span className="badge">Pure <b>TypeScript</b> engine</span>
          <span className="badge"><b>4-stage</b> salience + supersession compactor</span>
          <span className="badge">Zero API keys</span>
        </div>
      </header>

      <nav className="controls">
        <div className="tabs">
          <button className={tab === "demo" ? "active" : ""} onClick={() => setTab("demo")}>Demo Mode</button>
          <button className={tab === "custom" ? "active" : ""} onClick={() => setTab("custom")}>Test Your Own Trace</button>
          <button className={tab === "benchmark" ? "active" : ""} onClick={() => setTab("benchmark")}>Benchmark</button>
        </div>
        {tab !== "benchmark" && (
          <>
            <span className="sep" />
            {tab === "demo" && (
              <>
                <label>Scenario</label>
                <select value={scenarioId} onChange={(e) => setScenarioId(e.target.value)}>
                  {SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.turns} turns)</option>)}
                </select>
                <label>Seed</label>
                <input className="seed" type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value) || 0)} />
              </>
            )}
            <label>Token budget <b className="accent">{budget.toLocaleString()}</b></label>
            <input type="range" min={MIN_BUDGET} max={MAX_BUDGET} step={256} value={budget} onChange={(e) => setBudget(Number(e.target.value))} />
            <span className="sep" />
            <button onClick={() => { setCursor(0); setPlaying(false); }}>⏮</button>
            <button className="primary" onClick={() => { if (upTo >= total) setCursor(0); setPlaying((p) => !p); }}>{playing ? "Pause" : "▶ Play turns"}</button>
            <label>Turn <b>{upTo}</b>/{total}</label>
            <input type="range" min={0} max={Math.max(total, 1)} step={1} value={upTo} onChange={(e) => { setPlaying(false); setCursor(Number(e.target.value)); }} />
          </>
        )}
      </nav>

      {tab === "benchmark" ? <BenchmarkPanel /> : (
        <>
          {tab === "demo" ? <div className="desc-line">{scenario.description}</div> : (
            <div className="panel custom">
              <div className="panel-head">
                <h3>Paste a multi-turn log</h3>
                <div className="presets">
                  <span className="muted">Presets:</span>
                  {SCENARIOS.map((s) => <button key={s.id} onClick={() => setCustomText(serializeTrace(generateTrace(s.id, seed).turns))}>{s.name}</button>)}
                  <button onClick={() => setCustomText(PRESET_CUSTOM)}>Mini example</button>
                </div>
              </div>
              <textarea value={customText} onChange={(e) => setCustomText(e.target.value)} spellCheck={false} />
              <div className="muted small">Headers: <code>### turn N | role | kind | source</code> or <code>[user]</code> / <code>assistant:</code>. Mark state with <code>[state key=value rev=N]</code>; constraint IDs like <code>REQ-…</code>, <code>SAFETY-…</code>, <code>CONTRACT-…</code> are tracked for recall. Parsed {total} turns, {trace.constraints.length} constraints, {trace.states.length} state keys.</div>
            </div>
          )}

          <section className="telemetry">
            <div className="kpi"><div className="kpi-label">Constraint Recall</div><div className="kpi-val"><span className="bad">{fmt(view.naiveScore.recallPct, 0)}%</span><span className="arrow">→</span><span className="good">{fmt(view.trimScore.recallPct, 0)}%</span></div><div className="kpi-sub">Naive → ContextTrim · {view.trimScore.constraintsRecalled}/{view.trimScore.constraintsTotal} pinned</div></div>
            <div className="kpi"><div className="kpi-label">Stale-Fact Poisoning Rate</div><div className="kpi-val"><span className="bad">{fmt(poisonRate(view.naiveScore), 0)}%</span><span className="arrow">→</span><span className="good">{fmt(poisonRate(view.trimScore), 0)}%</span></div><div className="kpi-sub">{view.naiveScore.poisoned} → {view.trimScore.poisoned} poisoned keys of {view.trimScore.statesTotal}</div></div>
            <div className="kpi"><div className="kpi-label">Tokens Saved</div><div className="kpi-val"><span className="good">{fmt(saved)}%</span></div><div className="kpi-sub">vs raw history {view.trim.rawTokens.toLocaleString()} tok · packed {view.trim.tokens.toLocaleString()}</div></div>
            <div className="kpi"><div className="kpi-label">Compaction Latency</div><div className="kpi-val"><span className="accent">{view.trimMs.toFixed(3)} ms</span></div><div className="kpi-sub">Naive {view.naiveMs.toFixed(3)} ms · this browser</div></div>
            <div className="kpi"><div className="kpi-label">Active Turns Retained</div><div className="kpi-val"><span className="bad">{retained(view.naive)}</span><span className="arrow">→</span><span className="good">{retained(view.trim)}</span></div><div className="kpi-sub">verbatim turns kept of {upTo} · +{view.trim.blocks.filter((b) => b.category === "delta").length} compacted deltas</div></div>
          </section>

          <section className="stages">
            {[
              ["1", "Constraint & Invariant Pinner", "Pins requirements, safety rules, API/schema contracts"],
              ["2", "Dedup & Supersession Resolver", "Collapses repeated reads; invalidates stale state"],
              ["3", "Salience Episodic Compactor", "Compresses chatter, logs, stack traces into deltas"],
              ["4", "Budget-Bounded Packer", "Packs pinned + latest state + deltas within budget"],
            ].map(([n, t, d]) => (
              <div className="stage" key={n}><span className="stage-n">{n}</span><div><b>{t}</b><div className="muted small">{d}</div></div></div>
            ))}
            {view.trim.stageStats && view.trim.compacted && (
              <div className="stage stats"><div className="small">Pinned <b>{view.trim.stageStats.pinnedTurns}</b> · Duplicates collapsed <b>{view.trim.stageStats.duplicatesCollapsed}</b> · Stale re-reads neutralized <b>{view.trim.stageStats.staleRereadsNeutralized}</b> · Superseded facts <b>{view.trim.stageStats.supersededInvalidated}</b> · Deltas <b>{view.trim.stageStats.deltasCompressed}</b></div></div>
            )}
            {!view.trim.compacted && upTo > 0 && <div className="stage stats"><div className="small good">Passthrough: history fits the budget — 0% compression, verbatim context.</div></div>}
          </section>

          <section className="main-grid">
            <WindowView res={view.naive} title="Naive FIFO Sliding-Window Baseline" score={view.naiveScore} tone="naive" />
            <WindowView res={view.trim} title="ContextTrim AI — 4-Stage Compactor" score={view.trimScore} tone="trim" />
            <div className="panel chart-panel">
              <div className="panel-head"><h3>Trajectory across turns</h3></div>
              <Trajectory ep={view.ep} />
              <div className="legend">
                <span><i style={{ background: "#64748b" }} />Raw history tokens</span>
                <span><i style={{ background: "#fb7185" }} />Naive tokens</span>
                <span><i style={{ background: "#34d399" }} />ContextTrim tokens</span>
                <span><i className="dash" style={{ background: "#fb7185" }} />Naive recall %</span>
                <span><i className="dash" style={{ background: "#34d399" }} />ContextTrim recall %</span>
                <span><i className="dash" style={{ background: "#fbbf24" }} />Budget</span>
              </div>
              <div className="legend cats">
                {(Object.keys(CAT_LABEL) as BlockCategory[]).map((c) => <span key={c}><i className={"dot " + c} />{CAT_LABEL[c]}</span>)}
              </div>
            </div>
          </section>
        </>
      )}
      <footer className="foot">Built by Hafiz Haider Ali · Hafiz-builds-ai · Deterministic synthetic traces; token counts use a deterministic BPE-like estimator.</footer>
    </div>
  );
}
