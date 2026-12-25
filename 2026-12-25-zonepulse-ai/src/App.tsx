import { useCallback, useEffect, useRef, useState } from "react";
import { SCENARIOS, SceneRenderer } from "./engine/scenes";
import { NaivePipeline, ZonePulsePipeline, type Pipeline } from "./engine/pipelines";
import { PROC_W as W, PROC_H as H, SIM_FPS, type PipelineOutput, type Scenario, type StageTimings } from "./engine/types";

type Mode = "demo" | "webcam";
type Overlay = "both" | "naive" | "zonepulse";

interface LiveStats {
  naive: PipelineOutput | null;
  zp: PipelineOutput | null;
  gtIn: number;
  gtOut: number;
  naiveLat: StageTimings;
  zpLat: StageTimings;
  fps: number;
  frame: number;
}

const zeroT = (): StageTimings => ({ stage1: 0, stage2: 0, stage3: 0, stage4: 0, total: 0 });
const ema = (prev: StageTimings, cur: StageTimings): StageTimings => ({
  stage1: prev.stage1 * 0.9 + cur.stage1 * 0.1,
  stage2: prev.stage2 * 0.9 + cur.stage2 * 0.1,
  stage3: prev.stage3 * 0.9 + cur.stage3 * 0.1,
  stage4: prev.stage4 * 0.9 + cur.stage4 * 0.1,
  total: prev.total * 0.9 + cur.total * 0.1,
});

function drawView(
  canvas: HTMLCanvasElement,
  rgba: Uint8ClampedArray,
  mask: Uint8Array,
  out: PipelineOutput | null,
  sc: Scenario,
  kind: "naive" | "zp",
  showMask: boolean,
) {
  const ctx = canvas.getContext("2d")!;
  const off = drawView.offscreen ?? (drawView.offscreen = document.createElement("canvas"));
  off.width = W; off.height = H;
  const octx = off.getContext("2d")!;
  const img = octx.createImageData(W, H);
  img.data.set(rgba);
  if (showMask) {
    for (let i = 0; i < W * H; i++) {
      if (mask[i]) {
        img.data[i * 4] = img.data[i * 4] * 0.45 + (kind === "zp" ? 20 : 200);
        img.data[i * 4 + 1] = img.data[i * 4 + 1] * 0.45 + (kind === "zp" ? 200 : 60);
        img.data[i * 4 + 2] = img.data[i * 4 + 2] * 0.45 + (kind === "zp" ? 220 : 80);
      }
    }
  }
  octx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
  const sx = canvas.width / W, sy = canvas.height / H;
  ctx.lineWidth = 1.5;
  ctx.font = "600 11px Inter, system-ui, sans-serif";

  // Zones
  for (const z of sc.zones) {
    ctx.beginPath();
    z.polygon.forEach((p, i) => (i ? ctx.lineTo(p.x * sx, p.y * sy) : ctx.moveTo(p.x * sx, p.y * sy)));
    ctx.closePath();
    ctx.strokeStyle = z.color + "aa";
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
    const st = out?.zones.find((q) => q.id === z.id);
    const label = st ? `${z.name}: ${kind === "zp" ? st.occupancy : st.occupancy.toFixed(1)}` : z.name;
    ctx.fillStyle = st?.alert ? "#fbbf24" : z.color;
    ctx.fillText(label + (st?.alert ? " ⚠" : ""), z.polygon[0].x * sx + 5, z.polygon[0].y * sy + 13);
  }

  // Tripwire + deadband
  const tx = sc.tripwire.x * sx;
  if (kind === "zp") {
    ctx.fillStyle = "rgba(34, 211, 238, 0.12)";
    ctx.fillRect((sc.tripwire.x - sc.tripwire.deadband) * sx, 0, sc.tripwire.deadband * 2 * sx, canvas.height);
  }
  ctx.strokeStyle = kind === "zp" ? "#22d3ee" : "#fb7185";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(tx, 0); ctx.lineTo(tx, canvas.height); ctx.stroke();
  ctx.fillStyle = ctx.strokeStyle;
  ctx.fillText("TRIPWIRE", tx + 5, canvas.height - 8);
  ctx.fillText("◀ OUT", tx - 44, canvas.height - 8);
  ctx.fillText("IN ▶", tx + 66, canvas.height - 8);

  if (!out) return;
  if (kind === "naive") {
    for (const b of out.blobs) {
      ctx.strokeStyle = "#fb7185";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(b.x0 * sx, b.y0 * sy, (b.x1 - b.x0 + 1) * sx, (b.y1 - b.y0 + 1) * sy);
    }
    for (const t of out.tracks) {
      ctx.fillStyle = "#fecdd3";
      ctx.fillText(`#${t.id}`, t.x * sx + 8, t.y * sy - 6);
    }
  } else {
    for (const t of out.tracks) {
      if (!t.confirmed) {
        ctx.strokeStyle = "rgba(148, 163, 184, 0.7)";
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(t.x0 * sx, t.y0 * sy, (t.x1 - t.x0 + 1) * sx, (t.y1 - t.y0 + 1) * sy);
        ctx.setLineDash([]);
        continue;
      }
      ctx.strokeStyle = t.coasting ? "#fbbf24" : "#34d399";
      ctx.lineWidth = 2;
      ctx.strokeRect(t.x0 * sx, t.y0 * sy, (t.x1 - t.x0 + 1) * sx, (t.y1 - t.y0 + 1) * sy);
      ctx.fillStyle = t.coasting ? "#fde68a" : "#a7f3d0";
      const dwell = Object.values(t.dwell).reduce((a, b) => a + b, 0);
      ctx.fillText(`ID ${t.id}${t.coasting ? " (coast)" : ""}${dwell > 0.5 ? " · " + dwell.toFixed(1) + "s" : ""}`, t.x0 * sx, t.y0 * sy - 4);
      // velocity vector
      ctx.strokeStyle = "#f0abfc";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(t.x * sx, t.y * sy);
      ctx.lineTo((t.x + t.vx * 6) * sx, (t.y + t.vy * 6) * sy);
      ctx.stroke();
      ctx.fillStyle = "#f0abfc";
      ctx.beginPath(); ctx.arc(t.x * sx, t.y * sy, 2.5, 0, Math.PI * 2); ctx.fill();
    }
  }
}
drawView.offscreen = null as HTMLCanvasElement | null;

export default function App() {
  const [scenarioId, setScenarioId] = useState(SCENARIOS[0].id);
  const [mode, setMode] = useState<Mode>("demo");
  const [playing, setPlaying] = useState(true);
  const [stress, setStress] = useState(false);
  const [overlay, setOverlay] = useState<Overlay>("both");
  const [showMask, setShowMask] = useState(false);
  const [webcamMsg, setWebcamMsg] = useState<string>("");
  const [stats, setStats] = useState<LiveStats>({ naive: null, zp: null, gtIn: 0, gtOut: 0, naiveLat: zeroT(), zpLat: zeroT(), fps: 0, frame: 0 });

  const naiveCanvas = useRef<HTMLCanvasElement>(null);
  const zpCanvas = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const state = useRef({
    scenario: SCENARIOS[0],
    scene: new SceneRenderer(SCENARIOS[0]),
    naive: new NaivePipeline(SCENARIOS[0]) as Pipeline,
    zp: new ZonePulsePipeline(SCENARIOS[0]) as Pipeline,
    playing: true,
    stress: false,
    mode: "demo" as Mode,
    showMask: false,
    acc: 0,
    last: performance.now(),
    naiveLat: zeroT(),
    zpLat: zeroT(),
    fpsCount: 0,
    fpsTime: performance.now(),
    fps: 0,
    gt: { inCount: 0, outCount: 0 },
    rgba: new Uint8ClampedArray(W * H * 4),
    resetBg: false,
  });
  state.current.playing = playing;
  state.current.stress = stress;
  state.current.mode = mode;
  state.current.showMask = showMask;

  const resetSim = useCallback((sc: Scenario) => {
    const s = state.current;
    s.scenario = sc;
    s.scene = new SceneRenderer(sc);
    s.naive = new NaivePipeline(sc);
    s.zp = new ZonePulsePipeline(sc);
    s.naiveLat = zeroT();
    s.zpLat = zeroT();
    s.gt = { inCount: 0, outCount: 0 };
  }, []);

  useEffect(() => { resetSim(SCENARIOS.find((s) => s.id === scenarioId)!); }, [scenarioId, resetSim]);

  // Main loop
  useEffect(() => {
    let raf = 0;
    const grab = document.createElement("canvas");
    grab.width = W; grab.height = H;
    const gctx = grab.getContext("2d", { willReadFrequently: true })!;
    let lastNaive: PipelineOutput | null = null;
    let lastZp: PipelineOutput | null = null;
    let lastRgba: Uint8ClampedArray | null = null;

    const tick = (tnow: number) => {
      const s = state.current;
      const dt = Math.min(0.25, (tnow - s.last) / 1000);
      s.last = tnow;
      let stepped = false;
      if (s.playing) {
        s.acc += dt;
        const stepDur = 1 / SIM_FPS;
        let guard = 0;
        while (s.acc >= stepDur && guard < 3) {
          s.acc -= stepDur;
          guard++;
          let rgba: Uint8ClampedArray | null = null;
          if (s.mode === "webcam" && videoRef.current && videoRef.current.readyState >= 2) {
            gctx.drawImage(videoRef.current, 0, 0, W, H);
            rgba = gctx.getImageData(0, 0, W, H).data;
            s.gt = { inCount: 0, outCount: 0 };
            s.scene.frame++;
          } else {
            const gt = s.scene.step(s.stress);
            rgba = s.scene.rgba;
            s.gt = { inCount: gt.inCount, outCount: gt.outCount };
          }
          if (s.resetBg) { s.zp.reset(); s.naive.reset(); s.resetBg = false; }
          const f = s.scene.frame;
          lastNaive = s.naive.process(rgba, f);
          lastZp = s.zp.process(rgba, f);
          s.naiveLat = ema(s.naiveLat, lastNaive.timings);
          s.zpLat = ema(s.zpLat, lastZp.timings);
          lastRgba = new Uint8ClampedArray(rgba);
          s.fpsCount++;
          stepped = true;
        }
      }
      if (tnow - s.fpsTime >= 1000) {
        s.fps = (s.fpsCount * 1000) / (tnow - s.fpsTime);
        s.fpsCount = 0;
        s.fpsTime = tnow;
      }
      if (lastRgba && lastNaive && lastZp) {
        if (naiveCanvas.current) drawView(naiveCanvas.current, lastRgba, lastNaive.mask, lastNaive, s.scenario, "naive", s.showMask);
        if (zpCanvas.current) drawView(zpCanvas.current, lastRgba, lastZp.mask, lastZp, s.scenario, "zp", s.showMask);
        if (stepped) {
          setStats({ naive: lastNaive, zp: lastZp, gtIn: s.gt.inCount, gtOut: s.gt.outCount, naiveLat: s.naiveLat, zpLat: s.zpLat, fps: s.fps, frame: s.scene.frame });
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const stopWebcam = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const startWebcam = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("getUserMedia unavailable");
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 }, audio: false });
      streamRef.current = stream;
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.srcObject = stream;
      await v.play();
      videoRef.current = v;
      state.current.scene.frame = 0;
      state.current.zp.reset();
      state.current.naive.reset();
      setMode("webcam");
      setWebcamMsg("Live webcam · 384×216 processing");
    } catch {
      stopWebcam();
      setMode("demo");
      setWebcamMsg("Webcam unavailable — fell back to Demo Mode");
    }
  };

  useEffect(() => () => stopWebcam(), []);

  const sc = SCENARIOS.find((s) => s.id === scenarioId)!;
  const n = stats.naive, z = stats.zp;
  const fmt = (v: number) => v.toFixed(2);
  const demo = mode === "demo";

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <div className="logo">ZP</div>
          <div>
            <h1>ZonePulse <span>AI</span></h1>
            <div className="sub">Real-time crowd, directional tripwire &amp; zone dwell-time counter · 4-stage CV pipeline in pure TypeScript</div>
          </div>
        </div>
        <div className="badges">
          <span className="badge"><b>100%</b> client-side</span>
          <span className="badge"><b>Zero</b> API keys</span>
          <span className="badge">Canvas ImageData <b>384×216</b></span>
          <span className="badge">Mode: <b>{demo ? "Demo (synthetic CCTV)" : "Live Webcam"}</b></span>
        </div>
      </header>

      <div className="controls">
        <button className={demo ? "active" : ""} onClick={() => { stopWebcam(); setMode("demo"); setWebcamMsg(""); }}>Demo Mode</button>
        <button className={!demo ? "active" : ""} onClick={startWebcam}>Live Webcam</button>
        <div className="sep" />
        <label htmlFor="scenario">Scenario</label>
        <select id="scenario" value={scenarioId} disabled={!demo} onChange={(e) => setScenarioId(e.target.value)}>
          {SCENARIOS.map((s, i) => <option key={s.id} value={s.id}>{i + 1}. {s.name}</option>)}
        </select>
        <button onClick={() => setPlaying((p) => !p)}>{playing ? "❚❚ Pause" : "▶ Play"}</button>
        <button onClick={() => resetSim(sc)}>↺ Restart</button>
        <button onClick={() => { state.current.resetBg = true; }}>Reset Background</button>
        <div className="sep" />
        <button className={stress ? "active" : ""} disabled={!demo} onClick={() => setStress((s) => !s)}>Lighting-flicker stress: {stress ? "ON" : "OFF"}</button>
        <button className={showMask ? "active" : ""} onClick={() => setShowMask((s) => !s)}>Foreground mask</button>
        <label htmlFor="overlay">Overlay</label>
        <select id="overlay" value={overlay} onChange={(e) => setOverlay(e.target.value as Overlay)}>
          <option value="both">Side-by-side (both)</option>
          <option value="naive">Naive only</option>
          <option value="zonepulse">ZonePulse only</option>
        </select>
        <span className="desc">{webcamMsg || (demo ? sc.description : "")}</span>
      </div>

      <div className="views" style={overlay !== "both" ? { gridTemplateColumns: "1fr" } : undefined}>
        {overlay !== "zonepulse" && (
          <section className="card naive">
            <div className="cardhead">
              <h2>Naive Baseline</h2>
              <span className="tag">fixed frame-diff threshold · unfiltered line crossing · raw pixel-ratio occupancy</span>
            </div>
            <div className="viewrow">
              <canvas ref={naiveCanvas} className="view" width={768} height={432} />
              <Counts out={n} gtIn={stats.gtIn} gtOut={stats.gtOut} demo={demo} kind="naive" />
            </div>
          </section>
        )}
        {overlay !== "naive" && (
          <section className="card zp">
            <div className="cardhead">
              <h2>ZonePulse AI</h2>
              <span className="tag">illumination-compensated BG · morphology + CCL · CV tracker · deadband tripwire + dwell</span>
            </div>
            <div className="viewrow">
              <canvas ref={zpCanvas} className="view" width={768} height={432} />
              <Counts out={z} gtIn={stats.gtIn} gtOut={stats.gtOut} demo={demo} kind="zp" />
            </div>
          </section>
        )}
      </div>

      <div className="bottom">
        <div className="card">
          <h3>Live comparison {demo ? "vs ground truth" : ""} · frame {stats.frame}</h3>
          <table>
            <thead><tr><th>Metric</th>{demo && <th>Ground truth</th>}<th>Naive</th><th>ZonePulse</th></tr></thead>
            <tbody>
              <tr><td>IN crossings</td>{demo && <td>{stats.gtIn}</td>}<td className="n">{n?.inCount ?? 0}</td><td className="z">{z?.inCount ?? 0}</td></tr>
              <tr><td>OUT crossings</td>{demo && <td>{stats.gtOut}</td>}<td className="n">{n?.outCount ?? 0}</td><td className="z">{z?.outCount ?? 0}</td></tr>
              <tr><td>Total crossing absolute error</td>{demo && <td>0</td>}<td className="n">{demo ? Math.abs((n?.inCount ?? 0) - stats.gtIn) + Math.abs((n?.outCount ?? 0) - stats.gtOut) : "—"}</td><td className="z">{demo ? Math.abs((z?.inCount ?? 0) - stats.gtIn) + Math.abs((z?.outCount ?? 0) - stats.gtOut) : "—"}</td></tr>
              <tr><td>Detections (blobs) this frame</td>{demo && <td>—</td>}<td className="n">{n?.detections ?? 0}</td><td className="z">{z?.detections ?? 0}</td></tr>
              <tr><td>Confirmed tracks</td>{demo && <td>—</td>}<td className="n">{n?.tracks.length ?? 0}</td><td className="z">{z?.tracks.filter((t) => t.confirmed).length ?? 0}</td></tr>
              {(z?.zones ?? []).map((zz, i) => (
                <tr key={zz.id}><td>{zz.name} occupancy</td>{demo && <td>—</td>}<td className="n">{(n?.zones[i]?.occupancy ?? 0).toFixed(2)}</td><td className="z">{zz.occupancy}</td></tr>
              ))}
            </tbody>
          </table>
          <div className="stages" style={{ marginTop: 8 }}>
            {[
              ["Stage 1", "Illumination-compensated BG", "Running background + robust global gain/offset fit"],
              ["Stage 2", "Morphology + CCL", "3×3 open/close, 4-connected blobs, area & aspect gating"],
              ["Stage 3", "CV centroid tracker", "Min-cost assignment, velocity prediction, hit/miss hysteresis"],
              ["Stage 4", "Tripwire + zone dwell", "Signed side + deadband, polygon occupancy & dwell timers"],
            ].map(([a, b, c], i) => {
              const key = (["stage1", "stage2", "stage3", "stage4"] as const)[i];
              return (
                <div className="stage" key={a}>
                  <div className="sn">{a}</div>
                  <div className="st">{b}</div>
                  <div className="sd">{c}</div>
                  <div className="sl">{fmt(stats.zpLat[key])} ms <span style={{ color: "var(--muted)" }}>· naive {fmt(stats.naiveLat[key])}</span></div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="card">
          <h3>Latency telemetry (live, EMA)</h3>
          <table>
            <thead><tr><th>Pipeline</th><th>S1</th><th>S2</th><th>S3</th><th>S4</th><th>Total ms/frame</th><th>Capacity FPS</th></tr></thead>
            <tbody>
              <tr><td>Naive</td><td className="n">{fmt(stats.naiveLat.stage1)}</td><td className="n">{fmt(stats.naiveLat.stage2)}</td><td className="n">{fmt(stats.naiveLat.stage3)}</td><td className="n">{fmt(stats.naiveLat.stage4)}</td><td className="n">{fmt(stats.naiveLat.total)}</td><td className="n">{stats.naiveLat.total > 0 ? (1000 / stats.naiveLat.total).toFixed(0) : "—"}</td></tr>
              <tr><td>ZonePulse</td><td className="z">{fmt(stats.zpLat.stage1)}</td><td className="z">{fmt(stats.zpLat.stage2)}</td><td className="z">{fmt(stats.zpLat.stage3)}</td><td className="z">{fmt(stats.zpLat.stage4)}</td><td className="z">{fmt(stats.zpLat.total)}</td><td className="z">{stats.zpLat.total > 0 ? (1000 / stats.zpLat.total).toFixed(0) : "—"}</td></tr>
            </tbody>
          </table>
          <div className="note">
            Render loop: <b style={{ color: "var(--text)" }}>{stats.fps.toFixed(1)} processed FPS</b> (simulation paced at {SIM_FPS} FPS). Capacity FPS = 1000 / total pipeline ms.
          </div>
          <h3 style={{ marginTop: 10 }}>Zone dwell &amp; crowd alerts (ZonePulse)</h3>
          <table>
            <thead><tr><th>Zone</th><th>Occupancy</th><th>Avg dwell</th><th>Max dwell</th><th>Status</th></tr></thead>
            <tbody>
              {(z?.zones ?? []).map((zz) => (
                <tr key={zz.id}>
                  <td>{zz.name}</td><td className="z">{zz.occupancy} / {zz.threshold}</td><td>{zz.avgDwell.toFixed(1)} s</td><td>{zz.maxDwell.toFixed(1)} s</td>
                  <td>{zz.alert ? <span className="alert">CROWD ALERT</span> : <span className="ok">normal</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="note">
            Naive counts every sign change of a blob centroid across the line, so boundary pacing double-counts and lighting flicker floods the foreground mask.
            ZonePulse only counts a confirmed track that clears the deadband on the opposite side, and keeps IDs alive through brief occlusions by coasting on constant-velocity prediction.
          </div>
        </div>
      </div>
      <footer>
        <span>ZonePulse AI · deterministic seeded synthetic overhead CCTV · benchmark: npx tsx scripts/benchmark.ts</span>
        <span>Built by Hafiz-builds-ai</span>
      </footer>
    </div>
  );
}

function Counts({ out, gtIn, gtOut, demo, kind }: { out: PipelineOutput | null; gtIn: number; gtOut: number; demo: boolean; kind: "naive" | "zp" }) {
  const err = out ? Math.abs(out.inCount - gtIn) + Math.abs(out.outCount - gtOut) : 0;
  return (
    <div className="sidestats">
      <div className="counts">
        <div className="stat"><div className="k">IN</div><div className="v">{out?.inCount ?? 0}{demo && <small>/ gt {gtIn}</small>}</div></div>
        <div className="stat"><div className="k">OUT</div><div className="v">{out?.outCount ?? 0}{demo && <small>/ gt {gtOut}</small>}</div></div>
        <div className="stat"><div className="k">Crossing error</div><div className="v" style={{ color: !demo ? undefined : err === 0 ? "var(--good)" : "var(--bad)" }}>{demo ? err : "—"}</div></div>
        <div className="stat"><div className="k">{kind === "zp" ? "Confirmed tracks" : "Tracks (raw)"}</div><div className="v">{kind === "zp" ? out?.tracks.filter((t) => t.confirmed).length ?? 0 : out?.tracks.length ?? 0}</div></div>
      </div>
      <div className="zones">
        {(out?.zones ?? []).map((zz) => (
          <div className="zone" key={zz.id}>
            <div>
              <div className="zn">{zz.name}</div>
              <div className="zm">{kind === "zp" ? `avg dwell ${zz.avgDwell.toFixed(1)}s · max ${zz.maxDwell.toFixed(1)}s` : "pixel-ratio estimate"}</div>
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <b style={{ fontSize: 16 }}>{kind === "zp" ? zz.occupancy : zz.occupancy.toFixed(1)}</b>
              {zz.alert ? <span className="alert">ALERT</span> : <span className="ok">normal</span>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
