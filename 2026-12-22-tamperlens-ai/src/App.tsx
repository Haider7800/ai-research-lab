import React, { useEffect, useRef, useState } from "react";
import { ANALYSIS_H, ANALYSIS_W, inspectFrames, InspectionResult } from "./cvEngine";
import { generateScenePair, SCENES, SceneId } from "./scenes";

type InputMode = "demo" | "webcam" | "upload";
type ViewMode = "overlay" | "naive" | "split" | "side";

export default function App() {
  const [inputMode, setInputMode] = useState<InputMode>("demo");
  const [viewMode, setViewMode] = useState<ViewMode>("overlay");
  const [sceneId, setSceneId] = useState<SceneId>("pcb");
  const [dxOverride, setDxOverride] = useState<number>(4);
  const [dyOverride, setDyOverride] = useState<number>(-3);
  const [brightOverride, setBrightOverride] = useState<number>(18);
  const [liveStress, setLiveStress] = useState<boolean>(true);
  const [splitPos, setSplitPos] = useState<number>(50);

  const [result, setResult] = useState<InspectionResult | null>(null);
  const [fps, setFps] = useState<number>(0);
  const [avgMs, setAvgMs] = useState<number>(0);
  const [p95Ms, setP95Ms] = useState<number>(0);
  const [webcamStatus, setWebcamStatus] = useState<string>("Idle");
  const [hasWebcamRef, setHasWebcamRef] = useState<boolean>(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const webcamRefFrame = useRef<Uint8ClampedArray | null>(null);
  const uploadRefFrame = useRef<Uint8ClampedArray | null>(null);
  const uploadTestFrame = useRef<Uint8ClampedArray | null>(null);
  const latenciesRef = useRef<number[]>([]);
  const frameTimesRef = useRef<number[]>([]);

  const selectScene = (id: SceneId) => {
    const meta = SCENES.find((s) => s.id === id) ?? SCENES[0];
    setSceneId(id);
    setDxOverride(meta.defaultDx);
    setDyOverride(meta.defaultDy);
    setBrightOverride(meta.defaultBrightness);
    setInputMode("demo");
  };

  // Render helper onto main canvas
  const drawViewport = (
    refRgba: Uint8ClampedArray,
    testRgba: Uint8ClampedArray,
    res: InspectionResult
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = ANALYSIS_W;
    const H = ANALYSIS_H;
    const out = new Uint8ClampedArray(W * H * 4);

    if (viewMode === "overlay") {
      // Base: aligned test frame + translucent SSIM anomaly heatmap
      for (let y = 0; y < H; y++) {
        const ty = Math.floor(y / res.tileSize);
        for (let x = 0; x < W; x++) {
          const tx = Math.floor(x / res.tileSize);
          const p = (y * W + x) * 4;
          const score = res.heatmap[ty * res.tileW + tx] ?? 0;
          let r = res.alignedRgba[p];
          let g = res.alignedRgba[p + 1];
          let b = res.alignedRgba[p + 2];
          if (score >= 0.24) {
            const alpha = Math.min(0.75, (score - 0.18) * 1.15);
            r = Math.round(r * (1 - alpha) + 251 * alpha);
            g = Math.round(g * (1 - alpha) + 60 * alpha);
            b = Math.round(b * (1 - alpha) + 110 * alpha);
          }
          out[p] = r;
          out[p + 1] = g;
          out[p + 2] = b;
          out[p + 3] = 255;
        }
      }
      ctx.putImageData(new ImageData(out, W, H), 0, 0);

      // Draw crisp bounding boxes over detected tamper regions
      for (const reg of res.regions) {
        ctx.strokeStyle = reg.severity === "HIGH" ? "#fb7185" : "#fbbf24";
        ctx.lineWidth = 2;
        ctx.strokeRect(reg.x, reg.y, reg.w, reg.h);
        ctx.fillStyle = "rgba(7, 11, 20, 0.85)";
        const label = `#${reg.id} ${reg.severity} ${reg.areaPct}%`;
        ctx.fillRect(reg.x, Math.max(0, reg.y - 13), 86, 12);
        ctx.fillStyle = reg.severity === "HIGH" ? "#fda4af" : "#fde68a";
        ctx.font = "bold 9px monospace";
        ctx.fillText(label, reg.x + 3, Math.max(9, reg.y - 4));
      }
    } else if (viewMode === "naive") {
      // Raw Naive |A - B| pixel diff highlighting false-alarm explosion
      for (let i = 0, p = 0; i < W * H; i++, p += 4) {
        if (res.naiveMask[i]) {
          out[p] = 244;
          out[p + 1] = 63;
          out[p + 2] = 94;
          out[p + 3] = 255;
        } else {
          out[p] = Math.round(testRgba[p] * 0.45);
          out[p + 1] = Math.round(testRgba[p + 1] * 0.45);
          out[p + 2] = Math.round(testRgba[p + 2] * 0.45);
          out[p + 3] = 255;
        }
      }
      ctx.putImageData(new ImageData(out, W, H), 0, 0);
    } else if (viewMode === "split") {
      const splitX = Math.floor((splitPos / 100) * W);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const p = (y * W + x) * 4;
          const src = x < splitX ? refRgba : res.alignedRgba;
          out[p] = src[p];
          out[p + 1] = src[p + 1];
          out[p + 2] = src[p + 2];
          out[p + 3] = 255;
        }
      }
      ctx.putImageData(new ImageData(out, W, H), 0, 0);
      ctx.strokeStyle = "#22d3ee";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(splitX, 0);
      ctx.lineTo(splitX, H);
      ctx.stroke();
    } else {
      // Side-by-Side Reference (left half) vs Aligned Test (right half)
      const half = W >> 1;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const p = (y * W + x) * 4;
          const sx = (x % half) * 2;
          const sp = (y * W + sx) * 4;
          const src = x < half ? refRgba : res.alignedRgba;
          out[p] = src[sp];
          out[p + 1] = src[sp + 1];
          out[p + 2] = src[sp + 2];
          out[p + 3] = 255;
        }
      }
      ctx.putImageData(new ImageData(out, W, H), 0, 0);
      ctx.strokeStyle = "#22d3ee";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(half, 0);
      ctx.lineTo(half, H);
      ctx.stroke();
    }
  };

  // Start/stop webcam when mode changes
  useEffect(() => {
    if (inputMode !== "webcam") return;
    let stream: MediaStream | null = null;
    let cancelled = false;

    async function startCam() {
      try {
        setWebcamStatus("Requesting camera...");
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: 640, height: 360 },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setWebcamStatus("Live — Click Capture Reference");
        }
      } catch {
        setWebcamStatus("Camera unavailable — Switch to 1-Click Demo Mode");
      }
    }
    startCam();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [inputMode]);

  // Main real-time animation loop
  useEffect(() => {
    let rafId = 0;
    let frameIdx = 0;

    const tick = (now: number) => {
      frameIdx++;
      frameTimesRef.current.push(now);
      while (frameTimesRef.current.length > 0 && now - frameTimesRef.current[0] > 1000) {
        frameTimesRef.current.shift();
      }
      if (frameIdx % 6 === 0) {
        setFps(frameTimesRef.current.length);
      }

      let refFrame: Uint8ClampedArray | null = null;
      let testFrame: Uint8ClampedArray | null = null;

      if (inputMode === "demo") {
        const wobbleDx = liveStress ? Math.round(Math.sin(now / 700) * 1.4) : 0;
        const wobbleDy = liveStress ? Math.round(Math.cos(now / 900) * 1.1) : 0;
        const wobbleBr = liveStress ? Math.round(Math.sin(now / 550) * 4) : 0;
        const pair = generateScenePair(sceneId, {
          dx: Math.max(-10, Math.min(10, dxOverride + wobbleDx)),
          dy: Math.max(-10, Math.min(10, dyOverride + wobbleDy)),
          brightness: brightOverride + wobbleBr,
        });
        refFrame = pair.ref;
        testFrame = pair.test;
      } else if (inputMode === "webcam" && videoRef.current && videoRef.current.readyState >= 2) {
        if (!offscreenRef.current) {
          offscreenRef.current = document.createElement("canvas");
          offscreenRef.current.width = ANALYSIS_W;
          offscreenRef.current.height = ANALYSIS_H;
        }
        const octx = offscreenRef.current.getContext("2d");
        if (octx) {
          octx.drawImage(videoRef.current, 0, 0, ANALYSIS_W, ANALYSIS_H);
          const current = octx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H).data;
          testFrame = current;
          refFrame = webcamRefFrame.current ?? current;
        }
      } else if (inputMode === "upload" && uploadRefFrame.current && uploadTestFrame.current) {
        refFrame = uploadRefFrame.current;
        testFrame = uploadTestFrame.current;
      }

      if (refFrame && testFrame) {
        const res = inspectFrames(refFrame, testFrame, ANALYSIS_W, ANALYSIS_H);
        drawViewport(refFrame, testFrame, res);
        latenciesRef.current.push(res.timings.totalMs);
        if (latenciesRef.current.length > 60) latenciesRef.current.shift();

        if (frameIdx % 4 === 1 || inputMode === "upload") {
          const sorted = [...latenciesRef.current].sort((a, b) => a - b);
          const mean = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
          const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
          setAvgMs(Number(mean.toFixed(2)));
          setP95Ms(Number(p95.toFixed(2)));
          setResult(res);
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [inputMode, viewMode, sceneId, dxOverride, dyOverride, brightOverride, liveStress, splitPos]);

  const captureWebcamRef = () => {
    if (!videoRef.current || videoRef.current.readyState < 2) return;
    if (!offscreenRef.current) {
      offscreenRef.current = document.createElement("canvas");
      offscreenRef.current.width = ANALYSIS_W;
      offscreenRef.current.height = ANALYSIS_H;
    }
    const octx = offscreenRef.current.getContext("2d");
    if (!octx) return;
    octx.drawImage(videoRef.current, 0, 0, ANALYSIS_W, ANALYSIS_H);
    webcamRefFrame.current = new Uint8ClampedArray(
      octx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H).data
    );
    setHasWebcamRef(true);
    setWebcamStatus("Reference Locked — Move or remove an object!");
  };

  const handleUpload = (which: "ref" | "test", file: File | undefined) => {
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = ANALYSIS_W;
      c.height = ANALYSIS_H;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, ANALYSIS_W, ANALYSIS_H);
      const data = new Uint8ClampedArray(ctx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H).data);
      if (which === "ref") uploadRefFrame.current = data;
      else uploadTestFrame.current = data;
    };
    img.src = URL.createObjectURL(file);
  };

  const activeMeta = SCENES.find((s) => s.id === sceneId) ?? SCENES[0];
  const stageMax = Math.max(0.5, result?.timings.totalMs ?? 1);

  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <div className="brand-icon">TL</div>
          <div>
            <h1>TamperLens AI</h1>
            <p>Real-Time Visual Tamper &amp; Spot-the-Difference CV Inspector · 100% Client-Side · Zero API Keys</p>
          </div>
        </div>
        <div className="tabs">
          <button className={`btn ${inputMode === "demo" ? "active" : ""}`} onClick={() => setInputMode("demo")}>
            1-Click Demo
          </button>
          <button className={`btn ${inputMode === "webcam" ? "active" : ""}`} onClick={() => setInputMode("webcam")}>
            Live Webcam
          </button>
          <button className={`btn ${inputMode === "upload" ? "active" : ""}`} onClick={() => setInputMode("upload")}>
            Upload Pair
          </button>
          <div className="pill-live">
            <span className="dot" />
            <span>{fps} FPS · {avgMs.toFixed(2)} ms</span>
          </div>
        </div>
      </header>

      <video ref={videoRef} style={{ display: "none" }} playsInline muted />

      <div className="grid">
        {/* Left: Live CV Viewport & Controls */}
        <section className="card">
          <div className="toolbar">
            <div className="tabs">
              <button className={`btn ${viewMode === "overlay" ? "active" : ""}`} onClick={() => setViewMode("overlay")}>
                TamperLens Overlay
              </button>
              <button className={`btn danger ${viewMode === "naive" ? "active" : ""}`} onClick={() => setViewMode("naive")}>
                Naive |A - B| Diff
              </button>
              <button className={`btn ${viewMode === "split" ? "active" : ""}`} onClick={() => setViewMode("split")}>
                Split Curtain
              </button>
              <button className={`btn ${viewMode === "side" ? "active" : ""}`} onClick={() => setViewMode("side")}>
                Side-by-Side
              </button>
            </div>
            {inputMode === "demo" && (
              <button className={`btn ${liveStress ? "active" : ""}`} onClick={() => setLiveStress((v) => !v)}>
                {liveStress ? "Live Jitter + Flicker: ON" : "Live Jitter + Flicker: OFF"}
              </button>
            )}
          </div>

          {inputMode === "webcam" && (
            <div className="upload-bar">
              <button className="btn active" onClick={captureWebcamRef}>
                {hasWebcamRef ? "Re-Capture Reference Frame" : "Capture Reference Frame"}
              </button>
              <span style={{ fontSize: 12, color: "#94a3b8" }}>{webcamStatus}</span>
            </div>
          )}

          {inputMode === "upload" && (
            <div className="upload-bar">
              <label className="btn">
                Reference Image <input type="file" accept="image/*" hidden onChange={(e) => handleUpload("ref", e.target.files?.[0])} />
              </label>
              <label className="btn">
                Test Image <input type="file" accept="image/*" hidden onChange={(e) => handleUpload("test", e.target.files?.[0])} />
              </label>
              <span style={{ fontSize: 12, color: "#94a3b8" }}>Upload both frames to run 4-stage inspection</span>
            </div>
          )}

          <div className="viewport-wrap">
            <canvas ref={canvasRef} width={ANALYSIS_W} height={ANALYSIS_H} />
            <div className="viewport-badge">
              {viewMode === "overlay" && `TAMPERLENS 4-STAGE CV · ${activeMeta.name.toUpperCase()}`}
              {viewMode === "naive" && `NAIVE |A - B| PIXEL DIFF · ${result?.naiveDiffPct ?? 0}% FLAGGED`}
              {viewMode === "split" && "SPLIT CURTAIN: REF (LEFT) vs ALIGNED TEST (RIGHT)"}
              {viewMode === "side" && "SIDE-BY-SIDE: REFERENCE vs ALIGNED TEST"}
            </div>
          </div>

          {viewMode === "split" && (
            <div className="slider-box" style={{ marginTop: 10 }}>
              <label><span>Split Curtain Position</span><span>{splitPos}%</span></label>
              <input type="range" min={5} max={95} value={splitPos} onChange={(e) => setSplitPos(Number(e.target.value))} />
            </div>
          )}

          {inputMode === "demo" && (
            <>
              <div className="controls-row">
                <div className="slider-box">
                  <label><span>Camera Shift X</span><span>{dxOverride > 0 ? `+${dxOverride}` : dxOverride} px</span></label>
                  <input type="range" min={-8} max={8} value={dxOverride} onChange={(e) => setDxOverride(Number(e.target.value))} />
                </div>
                <div className="slider-box">
                  <label><span>Camera Shift Y</span><span>{dyOverride > 0 ? `+${dyOverride}` : dyOverride} px</span></label>
                  <input type="range" min={-8} max={8} value={dyOverride} onChange={(e) => setDyOverride(Number(e.target.value))} />
                </div>
                <div className="slider-box">
                  <label><span>Lighting Exposure Drift</span><span>{brightOverride > 0 ? `+${brightOverride}` : brightOverride}</span></label>
                  <input type="range" min={-32} max={32} value={brightOverride} onChange={(e) => setBrightOverride(Number(e.target.value))} />
                </div>
              </div>

              <div className="scenes-strip">
                {SCENES.map((s) => (
                  <button
                    key={s.id}
                    className={`scene-btn ${sceneId === s.id ? "active" : ""}`}
                    onClick={() => selectScene(s.id)}
                  >
                    <div className="scene-title">{s.name}</div>
                    <div className="scene-sub">{s.subtitle}</div>
                  </button>
                ))}
              </div>
            </>
          )}
        </section>

        {/* Right: Real-Time Telemetry & Comparison */}
        <aside className="card">
          <div className={`verdict ${result?.verdict === "TAMPER DETECTED" ? "tamper" : "clean"}`}>
            <div>
              <div className="verdict-title">{result?.verdict ?? "INITIALIZING..."}</div>
              <div style={{ fontSize: 12, color: "#cbd5e1", marginTop: 2 }}>
                {result?.regions.length ?? 0} structural tamper region{(result?.regions.length ?? 0) === 1 ? "" : "s"} isolated
              </div>
            </div>
            <div style={{ textAlign: "right", fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
              <div style={{ color: "#94a3b8" }}>Shift Lock</div>
              <div style={{ fontWeight: 700, color: "#22d3ee" }}>
                dx={result?.dx ?? 0}px, dy={result?.dy ?? 0}px
              </div>
            </div>
          </div>

          <div className="kpi-grid">
            <div className="kpi">
              <div className="kpi-label">Naive |A - B| Diff Flagged</div>
              <div className="kpi-val" style={{ color: "#fb7185" }}>{result?.naiveDiffPct ?? 0}%</div>
              <div className="kpi-sub">Raw pixels &gt; 24 luma delta</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">TamperLens Flagged Area</div>
              <div className="kpi-val" style={{ color: "#34d399" }}>{result?.tamperAreaPct ?? 0}%</div>
              <div className="kpi-sub">-{result?.falseAlarmReductionPct ?? 0}% false-alarm noise</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Frame Latency (Avg / p95)</div>
              <div className="kpi-val" style={{ color: "#22d3ee" }}>{avgMs} / {p95Ms} ms</div>
              <div className="kpi-sub">384x216 Canvas ImageData</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Illumination Gain / Offset</div>
              <div className="kpi-val">{result?.gainApplied ?? 1}x</div>
              <div className="kpi-sub">Offset {result?.offsetApplied ?? 0} luma</div>
            </div>
          </div>

          <div className="section-title">Per-Stage CV Pipeline Latency</div>
          {[
            { label: "1. Illumination Normalization", ms: result?.timings.normalizeMs ?? 0 },
            { label: "2. Coarse-to-Fine Shift Alignment", ms: result?.timings.alignMs ?? 0 },
            { label: "3. Windowed SSIM + Sobel Edge Diff", ms: result?.timings.ssimEdgeMs ?? 0 },
            { label: "4. Connected-Component Clustering", ms: result?.timings.clusterMs ?? 0 },
          ].map((st) => (
            <div className="stage-row" key={st.label}>
              <div className="stage-head">
                <span>{st.label}</span>
                <span style={{ color: "#22d3ee" }}>{st.ms.toFixed(2)} ms</span>
              </div>
              <div className="bar-bg">
                <div className="bar-fill" style={{ width: `${Math.min(100, (st.ms / stageMax) * 100)}%` }} />
              </div>
            </div>
          ))}

          <div className="section-title">Detected Tamper Regions</div>
          <div className="regions-list">
            {result && result.regions.length > 0 ? (
              result.regions.map((r) => (
                <div className="region-item" key={r.id}>
                  <span>
                    <strong>#{r.id}</strong> ({r.x},{r.y}) {r.w}x{r.h}px
                  </span>
                  <span>
                    {r.areaPct}% · peak {r.peakScore} ·{" "}
                    <span className={r.severity === "HIGH" ? "badge-high" : "badge-med"}>{r.severity}</span>
                  </span>
                </div>
              ))
            ) : (
              <div className="region-item" style={{ color: "#34d399" }}>
                <span>Zero structural anomalies detected after shift &amp; illumination lock.</span>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
