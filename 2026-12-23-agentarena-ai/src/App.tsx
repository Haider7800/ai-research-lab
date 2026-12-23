import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Swords, Play, Zap, ShieldAlert, Cpu, Timer, Coins, Gauge, Scale, Gavel, SkipForward,
  AlertTriangle, CheckCircle2, Sparkles, Activity, GitCompareArrows, SlidersHorizontal, Radio,
} from "lucide-react";
import {
  SCENARIOS, TOPOLOGIES, TOPOLOGY_LABELS, PERSONAS, SPECIALISTS, AXES, DEFAULT_THRESHOLD,
  DEFAULT_STRAGGLER_TIMEOUT_MS, analyzeCustomTopic, runArena,
  type ArenaEvent, type ArenaResult, type Claim, type Scenario, type Topology, type AgentId,
} from "./engine/arenaEngine";

type TopoState = {
  status: "idle" | "running" | "done";
  claims: Claim[];
  active: Partial<Record<AgentId, 1 | 2 | 3>>;
  timedOut: AgentId[];
  entropy: number | null;
  contradictions: number;
  skipped: boolean;
  result: ArenaResult | null;
  startedAt: number;
  elapsed: number;
};

const emptyState = (): TopoState => ({
  status: "idle", claims: [], active: {}, timedOut: [], entropy: null, contradictions: 0,
  skipped: false, result: null, startedAt: 0, elapsed: 0,
});

const TOPO_COLORS: Record<Topology, string> = {
  sequential: "#94a3b8",
  parallel: "#60a5fa",
  early_exit_parallel: "#34d399",
};

const TOPO_DESC: Record<Topology, string> = {
  sequential: "Proposer → Critic → Pragmatist → Round 2 (always) → Judge",
  parallel: "3 specialists ∥ → Round 2 ∥ (always) → Judge",
  early_exit_parallel: "3 specialists ∥ + straggler breaker → H ≤ τ ? skip Round 2 → Judge",
};

const fmtMs = (v: number | null | undefined, d = 0) => (v === null || v === undefined ? "—" : v.toFixed(d) + " ms");
const pct = (v: number) => Math.round(v * 100) + "%";

function AgentIcon({ id, size = 14 }: { id: AgentId; size?: number }) {
  if (id === "architect") return <Cpu size={size} />;
  if (id === "security") return <ShieldAlert size={size} />;
  if (id === "pragmatist") return <Gauge size={size} />;
  return <Gavel size={size} />;
}

export default function App() {
  const [scenarioId, setScenarioId] = useState<string>(SCENARIOS[0].id);
  const [customText, setCustomText] = useState("");
  const [customScenario, setCustomScenario] = useState<Scenario | null>(null);
  const [focus, setFocus] = useState<Topology>("early_exit_parallel");
  const [straggler, setStraggler] = useState(false);
  const [threshold, setThreshold] = useState(DEFAULT_THRESHOLD);
  const [breakerMs, setBreakerMs] = useState(DEFAULT_STRAGGLER_TIMEOUT_MS);
  const [latencyMode, setLatencyMode] = useState<"async" | "cpu">("async");
  const [states, setStates] = useState<Record<Topology, TopoState>>({
    sequential: emptyState(), parallel: emptyState(), early_exit_parallel: emptyState(),
  });
  const [running, setRunning] = useState(false);
  const [demoActive, setDemoActive] = useState(false);
  const [raceCount, setRaceCount] = useState(0);
  const runIdRef = useRef(0);
  const demoRef = useRef(false);
  const tickRef = useRef<number | null>(null);

  const scenario: Scenario = useMemo(() => {
    if (scenarioId === "custom" && customScenario) return customScenario;
    return SCENARIOS.find((s) => s.id === scenarioId) ?? SCENARIOS[0];
  }, [scenarioId, customScenario]);

  const applyEvent = useCallback((t: Topology, e: ArenaEvent, runId: number) => {
    if (runId !== runIdRef.current) return;
    setStates((prev) => {
      const s = { ...prev[t] };
      switch (e.type) {
        case "agent_start":
          if (e.agent && e.round) s.active = { ...s.active, [e.agent]: e.round };
          break;
        case "claim":
          if (e.claim) s.claims = [...s.claims, e.claim];
          if (e.agent) {
            const a = { ...s.active };
            delete a[e.agent];
            s.active = a;
          }
          break;
        case "agent_timeout":
          if (e.agent) {
            s.timedOut = [...s.timedOut, e.agent];
            const a = { ...s.active };
            delete a[e.agent];
            s.active = a;
          }
          break;
        case "analysis":
          s.entropy = e.entropy ?? null;
          s.contradictions = e.contradictions?.length ?? 0;
          break;
        case "round2_skip":
          s.skipped = true;
          break;
      }
      return { ...prev, [t]: s };
    });
  }, []);

  const runRace = useCallback(
    async (sc: Scenario, opts?: { straggler?: boolean; mode?: "async" | "cpu" }) => {
      const runId = ++runIdRef.current;
      const inj = opts?.straggler ?? straggler;
      const mode = opts?.mode ?? latencyMode;
      setRunning(true);
      const t0 = performance.now();
      const init = {} as Record<Topology, TopoState>;
      for (const t of TOPOLOGIES) init[t] = { ...emptyState(), status: "running", startedAt: t0 };
      setStates(init);
      if (tickRef.current) window.clearInterval(tickRef.current);
      tickRef.current = window.setInterval(() => {
        if (runId !== runIdRef.current) return;
        setStates((prev) => {
          const next = { ...prev };
          for (const t of TOPOLOGIES) if (next[t].status === "running") next[t] = { ...next[t], elapsed: performance.now() - t0 };
          return next;
        });
      }, 40);

      await Promise.all(
        TOPOLOGIES.map(async (t) => {
          const res = await runArena(sc, {
            topology: t,
            latency: { mode, injectStraggler: inj },
            consensusThreshold: threshold,
            stragglerTimeoutMs: breakerMs,
            onEvent: (e) => applyEvent(t, e, runId),
          });
          if (runId !== runIdRef.current) return;
          setStates((prev) => ({
            ...prev,
            [t]: { ...prev[t], status: "done", result: res, elapsed: res.wallClockMs, active: {} },
          }));
        }),
      );
      if (runId === runIdRef.current) {
        if (tickRef.current) window.clearInterval(tickRef.current);
        setRunning(false);
        setRaceCount((c) => c + 1);
      }
    },
    [applyEvent, breakerMs, latencyMode, straggler, threshold],
  );

  // Latest-settings ref so Demo Mode always uses current controls without stale closures.
  const settingsRef = useRef({ straggler, latencyMode });
  settingsRef.current = { straggler, latencyMode };

  const demoLoop = useCallback(async () => {
    demoRef.current = true;
    setDemoActive(true);
    let i = 0;
    while (demoRef.current) {
      const sc = SCENARIOS[i % SCENARIOS.length];
      const inj = i % 2 === 1; // alternate clean / straggler fault injection
      setScenarioId(sc.id);
      setStraggler(inj);
      setFocus("early_exit_parallel");
      await runRace(sc, { straggler: inj, mode: "async" });
      if (!demoRef.current) break;
      await new Promise((r) => setTimeout(r, 3200));
      i++;
    }
    setDemoActive(false);
  }, [runRace]);

  const stopDemo = useCallback(() => {
    demoRef.current = false;
    setDemoActive(false);
  }, []);

  // 1-Click Demo Mode auto-runs on load.
  useEffect(() => {
    void demoLoop();
    return () => {
      demoRef.current = false;
      runIdRef.current++;
      if (tickRef.current) window.clearInterval(tickRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const manual = (fn: () => void) => {
    stopDemo();
    fn();
  };

  const runCustom = () => {
    const text = customText.trim();
    if (!text) return;
    const sc = analyzeCustomTopic(text);
    manual(() => {
      setCustomScenario(sc);
      setScenarioId("custom");
      void runRace(sc);
    });
  };

  const focusState = states[focus];
  const focusResult = focusState.result;
  const seqResult = states.sequential.result;
  const maxWall = Math.max(1, ...TOPOLOGIES.map((t) => (states[t].result ? states[t].result!.wallClockMs : states[t].elapsed)));
  const early = states.early_exit_parallel.result;
  const speedup = seqResult && focusResult ? seqResult.wallClockMs / focusResult.wallClockMs : null;
  const verdict = focusResult?.verdict ?? null;

  const claimsFor = (agent: AgentId, round: 1 | 2 | 3) => focusState.claims.find((c) => c.agent === agent && c.round === round);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="logo"><Swords size={20} /></div>
          <div>
            <h1>AgentArena <span>AI</span></h1>
            <p>Multi-agent debate & orchestration arena · entropy-gated early exit · straggler circuit breaker</p>
          </div>
        </div>
        <div className="topbar-right">
          <span className="pill ok"><CheckCircle2 size={12} /> 0 API keys · 100% in-browser</span>
          <span className={"pill " + (running ? "live" : "")}><Radio size={12} /> {running ? "Debate live" : "Idle"}</span>
          <button
            className={"btn demo " + (demoActive ? "on" : "")}
            onClick={() => (demoActive ? stopDemo() : void demoLoop())}
          >
            <Sparkles size={15} /> {demoActive ? "Stop Demo" : "1-Click Demo Mode"}
          </button>
          <button className="btn primary" disabled={running && !demoActive} onClick={() => manual(() => void runRace(scenario))}>
            <Play size={15} /> Run 3-Topology Race
          </button>
        </div>
      </header>

      <section className="controls">
        <div className="scenario-tabs">
          {SCENARIOS.map((s, i) => (
            <button
              key={s.id}
              className={"tab " + (scenarioId === s.id ? "active" : "")}
              onClick={() => manual(() => { setScenarioId(s.id); void runRace(s); })}
              title={s.context}
            >
              <span className="tab-n">{i + 1}</span>{s.title}
            </button>
          ))}
          {customScenario && (
            <button className={"tab custom " + (scenarioId === "custom" ? "active" : "")} onClick={() => manual(() => { setScenarioId("custom"); void runRace(customScenario); })}>
              <span className="tab-n">✦</span>{customScenario.title}
            </button>
          )}
        </div>
        <div className="custom-row">
          <input
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") runCustom(); }}
            placeholder="Custom topic, e.g. GraphQL vs REST for a small mobile team with latency budget"
          />
          <button className="btn" onClick={runCustom}><Zap size={14} /> Analyze topic</button>
        </div>
      </section>

      <main className="grid">
        {/* LEFT: scenario + chaos controls */}
        <aside className="col left">
          <div className="card scenario-card">
            <div className="card-h"><GitCompareArrows size={14} /> Scenario {scenario.custom && <span className="pill tiny">custom analyzer</span>}</div>
            <h2>{scenario.title}</h2>
            <p className="ctx">{scenario.context}</p>
            <div className="chips">{scenario.constraints.map((c) => <span key={c} className="chip">{c}</span>)}</div>
            <div className="weights">
              {AXES.map((a) => (
                <div key={a} className="w-row">
                  <span>{a}</span>
                  <div className="w-bar"><div style={{ width: pct(scenario.weights[a] / 0.5) }} /></div>
                  <b>{pct(scenario.weights[a])}</b>
                </div>
              ))}
            </div>
            <table className="rubric">
              <thead><tr><th>Axis score</th><th>{scenario.options[0].name}</th><th>{scenario.options[1].name}</th></tr></thead>
              <tbody>
                {AXES.map((a) => {
                  const A = scenario.options[0].scores[a], B = scenario.options[1].scores[a];
                  return (
                    <tr key={a}><td>{a}</td><td className={A > B ? "win" : ""}>{A.toFixed(1)}</td><td className={B > A ? "win" : ""}>{B.toFixed(1)}</td></tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="card">
            <div className="card-h"><SlidersHorizontal size={14} /> Chaos & consensus controls</div>
            <label className={"toggle " + (straggler ? "on" : "")}>
              <input type="checkbox" checked={straggler} onChange={(e) => { const v = e.target.checked; manual(() => { setStraggler(v); void runRace(scenario, { straggler: v }); }); }} />
              <AlertTriangle size={14} /> Inject 650 ms straggler ({PERSONAS.security.name})
            </label>
            <div className="slider">
              <div className="s-label"><span>Consensus threshold τ (entropy)</span><b>{threshold.toFixed(2)}</b></div>
              <input type="range" min={0} max={1} step={0.01} value={threshold} onChange={(e) => setThreshold(parseFloat(e.target.value))} onMouseUp={() => manual(() => void runRace(scenario))} onTouchEnd={() => manual(() => void runRace(scenario))} />
              <small>Early-exit skips Round 2 when H ≤ τ (default 0.35)</small>
            </div>
            <div className="slider">
              <div className="s-label"><span>Straggler breaker timeout</span><b>{breakerMs} ms</b></div>
              <input type="range" min={150} max={800} step={10} value={breakerMs} onChange={(e) => setBreakerMs(parseInt(e.target.value, 10))} onMouseUp={() => manual(() => void runRace(scenario))} onTouchEnd={() => manual(() => void runRace(scenario))} />
            </div>
            <div className="seg">
              <button className={latencyMode === "async" ? "active" : ""} onClick={() => manual(() => { setLatencyMode("async"); void runRace(scenario, { mode: "async" }); })}><Timer size={13} /> Realistic async latency</button>
              <button className={latencyMode === "cpu" ? "active" : ""} onClick={() => manual(() => { setLatencyMode("cpu"); void runRace(scenario, { mode: "cpu" }); })}><Cpu size={13} /> Pure CPU</button>
            </div>
          </div>
        </aside>

        {/* CENTER: telemetry, race, debate */}
        <section className="col center">
          <div className="telemetry">
            <div className="metric"><div className="m-l"><Timer size={13} /> Wall clock</div><div className="m-v">{focusResult ? fmtMs(focusResult.wallClockMs) : fmtMs(focusState.elapsed)}</div><div className="m-s">{TOPOLOGY_LABELS[focus]}</div></div>
            <div className="metric"><div className="m-l"><Zap size={13} /> TTFT</div><div className="m-v">{focusResult ? fmtMs(focusResult.ttftMs) : "—"}</div><div className="m-s">first specialist claim</div></div>
            <div className="metric"><div className="m-l"><Activity size={13} /> Speedup</div><div className="m-v accent">{speedup ? speedup.toFixed(2) + "x" : "—"}</div><div className="m-s">vs sequential</div></div>
            <div className="metric"><div className="m-l"><Scale size={13} /> Entropy H</div><div className={"m-v " + (focusState.entropy !== null && focusState.entropy > threshold ? "warn" : "good")}>{focusState.entropy !== null ? focusState.entropy.toFixed(3) : "—"}</div><div className="m-s">τ = {threshold.toFixed(2)} · {focusState.contradictions} contradiction{focusState.contradictions === 1 ? "" : "s"}</div></div>
            <div className="metric"><div className="m-l"><Coins size={13} /> Token savings</div><div className="m-v good">{focusResult ? focusResult.tokenSavingsPct.toFixed(1) + "%" : "—"}</div><div className="m-s">{focusResult ? focusResult.tokensUsed + " / " + focusResult.tokensFullDebate + " tok" : "vs full debate"}</div></div>
            <div className="metric"><div className="m-l"><SkipForward size={13} /> Round 2</div><div className="m-v">{focusResult ? (focusResult.round2Skipped ? "Skipped" : "Debated") : focusState.skipped ? "Skipped" : "—"}</div><div className="m-s">{focusState.timedOut.length ? "breaker: " + focusState.timedOut.map((a) => PERSONAS[a].name).join(", ") : "no stragglers cut"}</div></div>
          </div>

          <div className="card race">
            <div className="card-h"><Swords size={14} /> 3-topology comparison race {straggler && <span className="pill tiny warn">straggler injected</span>} <span className="muted right">race #{raceCount} · click a lane to inspect</span></div>
            {TOPOLOGIES.map((t) => {
              const s = states[t];
              const w = s.result ? s.result.wallClockMs : s.elapsed;
              const width = Math.min(100, (w / maxWall) * 100);
              const sp = seqResult && s.result ? seqResult.wallClockMs / s.result.wallClockMs : null;
              return (
                <div key={t} className={"lane " + (focus === t ? "focus" : "")} onClick={() => setFocus(t)}>
                  <div className="lane-name"><b style={{ color: TOPO_COLORS[t] }}>{TOPOLOGY_LABELS[t]}</b><small>{TOPO_DESC[t]}</small></div>
                  <div className="lane-track">
                    <div className={"lane-fill " + s.status} style={{ width: width + "%", background: TOPO_COLORS[t] }} />
                    {s.result?.ttftMs !== undefined && s.result && (
                      <div className="ttft-mark" style={{ left: Math.min(100, (s.result.ttftMs / maxWall) * 100) + "%" }} title="TTFT" />
                    )}
                  </div>
                  <div className="lane-stats">
                    <span className="mono">{s.status === "idle" ? "—" : fmtMs(w)}</span>
                    <span className="mono sp">{sp ? sp.toFixed(2) + "x" : ""}</span>
                    <span className={"badge " + (s.result ? (s.result.round2Skipped ? "skip" : "ran") : "")}>{s.result ? (s.result.round2Skipped ? "R2 skipped" : "R2 ran") : s.status}</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="card debate">
            <div className="card-h">
              <Activity size={14} /> Live agent debate · <span style={{ color: TOPO_COLORS[focus] }}>{TOPOLOGY_LABELS[focus]}</span>
              <div className="seg small right">
                {TOPOLOGIES.map((t) => <button key={t} className={focus === t ? "active" : ""} onClick={() => setFocus(t)}>{TOPOLOGY_LABELS[t]}</button>)}
              </div>
            </div>
            <div className="agents">
              {SPECIALISTS.map((a) => {
                const r1 = claimsFor(a, 1);
                const r2 = claimsFor(a, 2);
                const timedOut = focusState.timedOut.includes(a);
                const activeRound = focusState.active[a];
                return (
                  <div key={a} className={"agent " + (timedOut ? "timedout" : "")} style={{ borderTopColor: PERSONAS[a].color }}>
                    <div className="agent-h">
                      <span className="avatar" style={{ background: PERSONAS[a].color + "22", color: PERSONAS[a].color }}><AgentIcon id={a} /></span>
                      <div><b>{PERSONAS[a].name}</b><small>{PERSONAS[a].role}</small></div>
                      {timedOut && <span className="badge cut">⏱ cut by breaker</span>}
                    </div>
                    <ClaimBlock label="Round 1" claim={r1} thinking={activeRound === 1} timedOut={timedOut && !r1} scenario={scenario} />
                    <ClaimBlock
                      label="Round 2 · rebuttal"
                      claim={r2}
                      thinking={activeRound === 2}
                      skipped={focusState.skipped && !r2}
                      scenario={scenario}
                    />
                  </div>
                );
              })}
            </div>
            {focusState.entropy !== null && (
              <div className="graph-line">
                <Scale size={13} /> Claim graph: <b>{focusState.contradictions}</b> contradiction edge{focusState.contradictions === 1 ? "" : "s"} · disagreement entropy <b>H = {focusState.entropy.toFixed(3)}</b>{" "}
                {focusState.entropy > threshold ? <span className="warn">&gt; τ → rebuttal round required</span> : <span className="good">≤ τ → consensus, early exit eligible</span>}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT: verdict */}
        <aside className="col right-col">
          <div className="card verdict">
            <div className="card-h"><Gavel size={14} /> Arbiter Judge verdict</div>
            {verdict ? (
              <>
                <div className="winner">
                  <small>Consensus decision</small>
                  <div className="winner-name">{verdict.winnerName}</div>
                  <div className="conf"><div className="conf-bar"><div style={{ width: pct(verdict.confidence) }} /></div><span>{pct(verdict.confidence)} confidence</span></div>
                </div>
                <div className="axis-cmp">
                  {AXES.map((a) => {
                    const c = verdict.axisComparison[a];
                    const tot = c.A + c.B || 1;
                    return (
                      <div key={a} className="ax">
                        <div className="ax-l"><span>{scenario.options[0].name} {c.A.toFixed(1)}</span><b>{a}</b><span>{c.B.toFixed(1)} {scenario.options[1].name}</span></div>
                        <div className="ax-bar"><div className="ax-a" style={{ width: (c.A / tot) * 100 + "%" }} /><div className="ax-b" style={{ width: (c.B / tot) * 100 + "%" }} /></div>
                      </div>
                    );
                  })}
                </div>
                <ul className="rationale">{verdict.rationale.map((r, i) => <li key={i}>{r}</li>)}</ul>
                {verdict.risks.length > 0 && <div className="risks"><b>Risks to watch</b>{verdict.risks.map((r, i) => <div key={i}>• {r}</div>)}</div>}
                {verdict.dissenting.length > 0 && <div className="dissent">Dissent: {verdict.dissenting.map((d) => PERSONAS[d].name).join(", ")}</div>}
              </>
            ) : (
              <div className="placeholder">{focusState.status === "running" ? "Judge is waiting for the debate rounds…" : "Run a race to see the verdict."}</div>
            )}
          </div>

          <div className="card">
            <div className="card-h"><GitCompareArrows size={14} /> Verdict agreement across topologies</div>
            <div className="agree">
              {TOPOLOGIES.map((t) => {
                const r = states[t].result;
                const match = r && seqResult ? r.verdict.winnerName === seqResult.verdict.winnerName : null;
                return (
                  <div key={t} className="agree-row">
                    <span style={{ color: TOPO_COLORS[t] }}>{TOPOLOGY_LABELS[t]}</span>
                    <b>{r ? r.verdict.winnerName : "…"}</b>
                    <span className={"badge " + (match === null ? "" : match ? "skip" : "cut")}>{match === null ? "" : match ? "match" : "differs"}</span>
                  </div>
                );
              })}
            </div>
            {early && seqResult && (
              <div className="summary-note">
                Early-exit finished <b>{(seqResult.wallClockMs / early.wallClockMs).toFixed(2)}x</b> faster than sequential and saved <b>{early.tokenSavingsPct.toFixed(1)}%</b> tokens.
              </div>
            )}
          </div>
        </aside>
      </main>
      <footer className="foot">AgentArena AI · deterministic TypeScript engine (src/engine/arenaEngine.ts) shared by the UI and scripts/benchmark.ts · Hafiz-builds-ai</footer>
    </div>
  );
}

function ClaimBlock({ label, claim, thinking, skipped, timedOut, scenario }: { label: string; claim?: Claim; thinking?: boolean; skipped?: boolean; timedOut?: boolean; scenario: Scenario }) {
  const pos = claim ? (claim.position + 1) / 2 : 0.5;
  return (
    <div className={"claim " + (claim ? "has" : "") + (skipped ? " skipped" : "")}>
      <div className="claim-l">
        <span>{label}</span>
        {claim && <span className={"stance " + claim.option}>{claim.optionName}</span>}
      </div>
      {claim ? (
        <>
          <p>{claim.text}</p>
          <div className="pos"><span>{scenario.options[0].name}</span><div className="pos-track"><i style={{ left: pos * 100 + "%" }} /></div><span>{scenario.options[1].name}</span></div>
          <div className="claim-meta"><span>conf {pct(claim.confidence)}</span><span>{claim.tokens} tok</span><span>focus: {claim.axisFocus}</span></div>
        </>
      ) : timedOut ? (
        <p className="muted">No response before the straggler timeout — excluded from consensus.</p>
      ) : skipped ? (
        <p className="skip-note"><SkipForward size={12} /> Skipped: H ≤ τ, consensus already reached.</p>
      ) : thinking ? (
        <p className="thinking"><i /><i /><i /> reasoning…</p>
      ) : (
        <p className="muted">waiting…</p>
      )}
    </div>
  );
}
