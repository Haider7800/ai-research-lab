import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { renderSceneById, SCENE_LIST, W, H, type Scene } from "./cv/scenes";
import {
  labelWithGroundTruth, naivePipeline, sketchflowPipeline, TYPE_COLORS, TYPE_NAMES,
  type PipelineResult, type ShapeType,
} from "./cv/pipeline";
import { scoreScene, type SceneScore } from "./cv/metrics";

type Mode = "demo" | "sketch" | "camera";
type Tool = ShapeType | "arrow" | "pen" | "eraser";

const WORK = { w: W, h: H };

// ---------------------------------------------------------------- helpers
function drawRGBA(canvas: HTMLCanvasElement | null, rgba: Uint8ClampedArray, w = W, h = H) {
  if (!canvas) return;
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
}
function drawBinary(canvas: HTMLCanvasElement | null, bin: Uint8Array, w = W, h = H) {
  if (!canvas) return;
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < bin.length; i++) {
    const v = bin[i] ? 0 : 255;
    img.data[i * 4] = bin[i] ? 15 : 241;
    img.data[i * 4 + 1] = bin[i] ? 23 : 245;
    img.data[i * 4 + 2] = bin[i] ? 42 : 249;
    img.data[i * 4 + 3] = 255;
    void v;
  }
  ctx.putImageData(img, 0, 0);
}

/** Harsh shadow & glare simulation: diagonal shadow gradient + specular glare blob + vignette. */
function applyHarshLighting(src: Uint8ClampedArray, strength: number): Uint8ClampedArray {
  if (strength <= 0) return src;
  const out = new Uint8ClampedArray(src.length);
  const s = strength;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = (x / W) * 0.55 + (y / H) * 0.45;
      const shadow = 1 - s * 0.68 * Math.max(0, t - 0.22) / 0.78;
      const glare = s * 0.25 * Math.exp(-((x - 30) ** 2 + (y - 20) ** 2) / (2 * 90 * 90));
      const l = Math.min(1.15, shadow + glare);
      const i = (y * W + x) * 4;
      out[i] = src[i] * l; out[i + 1] = src[i + 1] * l; out[i + 2] = src[i + 2] * l; out[i + 3] = 255;
    }
  }
  return out;
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const ms = (v: number) => v.toFixed(2);

// ---------------------------------------------------------------- components
function Panel({ title, right, children, className = "" }: { title: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-slate-800 bg-[#0b1220] p-3 ${className}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-[12px] font-semibold uppercase tracking-wider text-slate-300">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value, sub, tone = "text-slate-100" }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-[#0b1220] px-3 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-slate-400">{label}</div>
      <div className={`font-mono text-lg font-semibold leading-tight tabular-nums ${tone}`}>{value}</div>
      {sub && <div className="truncate text-[10px] text-slate-500">{sub}</div>}
    </div>
  );
}

function CompareCard({ title, res, score, tone }: { title: string; res: PipelineResult | null; score: SceneScore | null; tone: "bad" | "good" }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (res) drawBinary(ref.current, res.binary); }, [res]);
  const border = tone === "good" ? "border-emerald-500/40" : "border-rose-500/40";
  const accent = tone === "good" ? "text-emerald-300" : "text-rose-300";
  return (
    <div className={`rounded-lg border ${border} bg-[#080e1a] p-2`}>
      <div className={`mb-1 text-[11px] font-semibold ${accent}`}>{title}</div>
      <canvas ref={ref} className="mx-auto block rounded border border-slate-800" style={{ aspectRatio: "3/2", height: 118 }} />
      {res && (
        <div className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-[10.5px] text-slate-300">
          <span>nodes: <b className="text-slate-100">{res.nodes.length}</b>{score ? ` / ${score.gtNodes} GT` : ""}</span>
          <span>edges: <b className="text-slate-100">{res.edges.length}</b>{score ? ` / ${score.gtEdges} GT` : ""}</span>
          {score ? (
            <>
              <span>shape acc: <b className={accent}>{pct(score.shapeAccuracy)}</b></span>
              <span>arrow acc: <b className={accent}>{pct(score.arrowAccuracy)}</b></span>
              <span>false blobs: <b className={accent}>{score.falseBlobs}</b></span>
              <span>shape F1: <b className="text-slate-100">{score.shapeF1.toFixed(2)}</b></span>
            </>
          ) : (
            <>
              <span>shapes: <b className="text-slate-100">{[...new Set(res.nodes.map((n) => n.type))].map((t) => TYPE_NAMES[t]).join(", ") || "—"}</b></span>
              <span>rejected junk: <b className="text-slate-100">{res.falseBlobs}</b></span>
            </>
          )}
          <span className="col-span-2 text-slate-500">{ms(res.timings.total)} ms</span>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- app
export default function App() {
  const [mode, setMode] = useState<Mode>("demo");
  const [sceneId, setSceneId] = useState(SCENE_LIST[0].id);
  const [shadow, setShadow] = useState(0);
  const [tool, setTool] = useState<Tool>("process");
  const [tick, setTick] = useState(0);
  const [cameraOn, setCameraOn] = useState(false);
  const [copied, setCopied] = useState(false);

  const scene: Scene = useMemo(() => renderSceneById(sceneId), [sceneId]);

  // sketch layer: ink darkness mask drawn by user (whiteboard strokes), stored as RGBA whiteboard
  const sketchRef = useRef<Uint8ClampedArray>(blankBoard());
  const drawCanvas = useRef<HTMLCanvasElement>(null);
  const inputCanvas = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const drag = useRef<{ x: number; y: number; snapshot: Uint8ClampedArray } | null>(null);
  const penPath = useRef<[number, number][]>([]);

  const [sf, setSf] = useState<PipelineResult | null>(null);
  const [nv, setNv] = useState<PipelineResult | null>(null);
  const [wallMs, setWallMs] = useState(0);

  function blankBoard() {
    const a = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { a[i * 4] = 238; a[i * 4 + 1] = 240; a[i * 4 + 2] = 242; a[i * 4 + 3] = 255; }
    return a;
  }

  // current input frame
  const getFrame = useCallback((): Uint8ClampedArray => {
    if (mode === "demo") return scene.rgba;
    if (mode === "sketch") return applyHarshLighting(sketchRef.current, shadow);
    return cameraFrame.current ?? blankBoard();
  }, [mode, scene, shadow, tick]);
  const cameraFrame = useRef<Uint8ClampedArray | null>(null);

  // run pipelines whenever input changes
  useEffect(() => {
    const frame = getFrame();
    const t0 = performance.now();
    const a = sketchflowPipeline(frame, W, H);
    const wall = performance.now() - t0;
    const b = naivePipeline(frame, W, H);
    if (mode === "demo") {
      labelWithGroundTruth(a, scene.nodes);
      labelWithGroundTruth(b, scene.nodes);
    }
    setSf(a); setNv(b); setWallMs(wall);
    drawRGBA(inputCanvas.current, frame);
    if (mode === "sketch") drawRGBA(drawCanvas.current, frame);
  }, [getFrame, mode, scene]);

  const scores = useMemo(() => {
    if (mode !== "demo" || !sf || !nv) return null;
    return { sf: scoreScene(scene, sf), nv: scoreScene(scene, nv) };
  }, [mode, sf, nv, scene]);

  // ---------------- sketch drawing ----------------
  const toLocal = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };
  const stamp = (buf: Uint8ClampedArray, x: number, y: number, rad: number, erase = false) => {
    for (let yy = Math.floor(y - rad - 1); yy <= Math.ceil(y + rad + 1); yy++)
      for (let xx = Math.floor(x - rad - 1); xx <= Math.ceil(x + rad + 1); xx++) {
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const cov = Math.max(0, Math.min(1, rad + 0.5 - Math.hypot(xx - x, yy - y)));
        if (cov <= 0) continue;
        const i = (yy * W + xx) * 4;
        const ink = [34, 50, 120];
        for (let c = 0; c < 3; c++) {
          if (erase) buf[i + c] = buf[i + c] * (1 - cov) + [238, 240, 242][c] * cov;
          else { const v = buf[i + c] * (1 - cov) + ink[c] * cov; buf[i + c] = Math.min(buf[i + c], v + (1 - cov) * 0); }
        }
      }
  };
  const strokeLine = (buf: Uint8ClampedArray, a: [number, number], b: [number, number], rad = 1.6, erase = false) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(len * 2));
    for (let s = 0; s <= n; s++) stamp(buf, a[0] + ((b[0] - a[0]) * s) / n, a[1] + ((b[1] - a[1]) * s) / n, erase ? 8 : rad, erase);
  };
  const strokePoly = (buf: Uint8ClampedArray, pts: [number, number][], close = true) => {
    for (let i = 0; i < pts.length - (close ? 0 : 1); i++) strokeLine(buf, pts[i], pts[(i + 1) % pts.length]);
  };
  const shapePts = (t: ShapeType, x0: number, y0: number, x1: number, y1: number): [number, number][] => {
    const xa = Math.min(x0, x1), xb = Math.max(x0, x1), ya = Math.min(y0, y1), yb = Math.max(y0, y1);
    const cx = (xa + xb) / 2, cy = (ya + yb) / 2, w = xb - xa, h = yb - ya;
    if (t === "process") return [[xa, ya], [xb, ya], [xb, yb], [xa, yb]];
    if (t === "decision") return [[cx, ya], [xb, cy], [cx, yb], [xa, cy]];
    if (t === "io") { const s = w * 0.16; return [[xa + s, ya], [xb, ya], [xb - s, yb], [xa, yb]]; }
    const pts: [number, number][] = [];
    const r = h / 2, straight = Math.max(0, w / 2 - r);
    for (let i = 0; i <= 16; i++) { const a = -Math.PI / 2 + (Math.PI * i) / 16; pts.push([cx + straight + r * Math.cos(a), cy + r * Math.sin(a)]); }
    for (let i = 0; i <= 16; i++) { const a = Math.PI / 2 + (Math.PI * i) / 16; pts.push([cx - straight + r * Math.cos(a), cy + r * Math.sin(a)]); }
    return pts;
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode !== "sketch") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toLocal(e);
    drag.current = { x: p[0], y: p[1], snapshot: new Uint8ClampedArray(sketchRef.current) };
    penPath.current = [p];
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode !== "sketch" || !drag.current) return;
    const p = toLocal(e);
    const buf = new Uint8ClampedArray(drag.current.snapshot);
    const a: [number, number] = [drag.current.x, drag.current.y];
    if (tool === "pen" || tool === "eraser") {
      sketchRef.current = new Uint8ClampedArray(drag.current.snapshot);
      const path = penPath.current; path.push(p);
      for (let i = 1; i < path.length; i++) strokeLine(sketchRef.current, path[i - 1], path[i], 1.6, tool === "eraser");
      drag.current.snapshot = new Uint8ClampedArray(drag.current.snapshot); // keep original; pen redraws from path over original
      // redraw: start from snapshot at pointer-down stored separately
      setTick((t) => t + 1);
      return;
    }
    if (tool === "arrow") {
      strokeLine(buf, a, p);
      const ang = Math.atan2(p[1] - a[1], p[0] - a[0]);
      for (const off of [Math.PI * 0.82, -Math.PI * 0.82]) strokeLine(buf, p, [p[0] + 12 * Math.cos(ang + off), p[1] + 12 * Math.sin(ang + off)]);
    } else {
      strokePoly(buf, shapePts(tool, a[0], a[1], p[0], p[1]));
    }
    sketchRef.current = buf;
    setTick((t) => t + 1);
  };
  const penBase = useRef<Uint8ClampedArray | null>(null);
  const onDownPen = (e: React.PointerEvent<HTMLCanvasElement>) => {
    penBase.current = new Uint8ClampedArray(sketchRef.current);
    onDown(e);
  };
  const onMovePen = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode !== "sketch" || !drag.current) return;
    if (tool !== "pen" && tool !== "eraser") return onMove(e);
    const p = toLocal(e);
    penPath.current.push(p);
    const buf = new Uint8ClampedArray(penBase.current ?? sketchRef.current);
    const path = penPath.current;
    for (let i = 1; i < path.length; i++) strokeLine(buf, path[i - 1], path[i], 1.6, tool === "eraser");
    sketchRef.current = buf;
    setTick((t) => t + 1);
  };
  const onUp = () => { drag.current = null; };

  const loadSampleSketch = () => {
    // copy a demo scene's strokes onto the sketch board by thresholding locally (keeps ink only)
    const s = renderSceneById(sceneId);
    const clean = renderCleanInk(s.rgba);
    sketchRef.current = clean;
    setTick((t) => t + 1);
  };
  const clearSketch = () => { sketchRef.current = blankBoard(); setTick((t) => t + 1); };

  // ---------------- camera / upload ----------------
  const stopCamera = () => { streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null; setCameraOn(false); };
  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play(); }
      setCameraOn(true);
    } catch (err) {
      console.warn("camera unavailable", err);
    }
  };
  useEffect(() => {
    if (!cameraOn || mode !== "camera") return;
    let raf = 0;
    const tmp = document.createElement("canvas");
    tmp.width = W; tmp.height = H;
    const ctx = tmp.getContext("2d", { willReadFrequently: true })!;
    let last = 0;
    const loop = (t: number) => {
      const v = videoRef.current;
      if (v && v.videoWidth && t - last > 120) {
        last = t;
        const s = Math.max(W / v.videoWidth, H / v.videoHeight);
        const dw = v.videoWidth * s, dh = v.videoHeight * s;
        ctx.drawImage(v, (W - dw) / 2, (H - dh) / 2, dw, dh);
        cameraFrame.current = new Uint8ClampedArray(ctx.getImageData(0, 0, W, H).data);
        setTick((x) => x + 1);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [cameraOn, mode]);
  useEffect(() => { if (mode !== "camera") stopCamera(); }, [mode]);

  const onUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    stopCamera();
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      const tmp = document.createElement("canvas");
      tmp.width = W; tmp.height = H;
      const ctx = tmp.getContext("2d", { willReadFrequently: true })!;
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, W, H);
      const s = Math.min(W / img.width, H / img.height);
      const dw = img.width * s, dh = img.height * s;
      ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
      cameraFrame.current = new Uint8ClampedArray(ctx.getImageData(0, 0, W, H).data);
      URL.revokeObjectURL(url);
      setTick((x) => x + 1);
    };
    img.src = url;
  };

  const copyMermaid = async () => {
    if (!sf) return;
    try { await navigator.clipboard.writeText(sf.mermaid); setCopied(true); setTimeout(() => setCopied(false), 1200); } catch { /* ignore */ }
  };

  const stages = sf ? [
    { name: "S1 · Integral Binarize", v: sf.timings.binarize, c: "bg-cyan-400" },
    { name: "S2 · Morph Close + CCL", v: sf.timings.morph, c: "bg-violet-400" },
    { name: "S3 · RDP Shape Classify", v: sf.timings.classify, c: "bg-amber-400" },
    { name: "S4 · Arrowhead + Graph", v: sf.timings.graph, c: "bg-emerald-400" },
  ] : [];
  const stageMax = Math.max(0.001, ...stages.map((s) => s.v));
  const total = sf?.timings.total ?? 0;

  const modeBtn = (m: Mode, label: string) => (
    <button
      key={m}
      data-testid={`mode-${m}`}
      onClick={() => setMode(m)}
      className={`rounded-lg border px-3 py-1.5 text-[12.5px] font-medium transition ${mode === m ? "border-transparent bg-gradient-to-r from-cyan-600 to-violet-600 text-white shadow" : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500"}`}
    >{label}</button>
  );

  const tools: { id: Tool; label: string }[] = [
    { id: "terminal", label: "Oval" }, { id: "process", label: "Box" }, { id: "decision", label: "Diamond" },
    { id: "io", label: "Parallelogram" }, { id: "arrow", label: "Arrow" }, { id: "pen", label: "Pen" }, { id: "eraser", label: "Eraser" },
  ];

  return (
    <div className="mx-auto max-w-[1280px] px-4 pt-2 pb-0">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-bold tracking-tight">
            <span className="mr-2">✏️</span>SketchFlow <span className="bg-gradient-to-r from-cyan-400 to-violet-400 bg-clip-text text-transparent">AI</span>
            <span className="ml-3 text-[13px] font-medium text-slate-400">Real-Time Whiteboard Sketch → Flowchart & Architecture Diagrammer</span>
          </h1>
          <p className="text-[12px] text-slate-400">4-stage Canvas CV on raw RGBA pixels · Bradley-Roth integral binarization · morphology + CCL · RDP shape grammar · arrowhead directionality</p>
        </div>
        <div className="flex shrink-0 gap-2 whitespace-nowrap text-[11px] font-semibold">
          <span className="rounded-full border border-cyan-800 bg-cyan-950/60 px-2.5 py-1 text-cyan-300">100% Client-Side</span>
          <span className="rounded-full border border-violet-800 bg-violet-950/60 px-2.5 py-1 text-violet-300">Zero API Keys</span>
          <span className="rounded-full border border-emerald-800 bg-emerald-950/60 px-2.5 py-1 text-emerald-300">480×320 CV Core</span>
        </div>
      </header>

      <div className="mt-2 grid grid-cols-6 gap-2">
        <Stat label="Total CV latency" value={`${ms(total)} ms`} sub={`wall ${ms(wallMs)} ms incl. SVG/Mermaid`} tone="text-cyan-300" />
        <Stat label="Throughput" value={`${total ? (1000 / total).toFixed(0) : "—"} FPS`} sub="single-thread JS" tone="text-emerald-300" />
        <Stat label="Nodes detected" value={`${sf?.nodes.length ?? 0}`} sub={scores ? `ground truth ${scores.sf.gtNodes}` : "SketchFlow"} />
        <Stat label="Directed edges" value={`${sf?.edges.length ?? 0}`} sub={scores ? `ground truth ${scores.sf.gtEdges}` : "arrowhead-oriented"} />
        <Stat label="Shape accuracy" value={scores ? pct(scores.sf.shapeAccuracy) : "—"} sub={scores ? `naive ${pct(scores.nv.shapeAccuracy)}` : "demo scenes only"} tone="text-amber-300" />
        <Stat label="Arrow topology acc." value={scores ? pct(scores.sf.arrowAccuracy) : "—"} sub={scores ? `naive ${pct(scores.nv.arrowAccuracy)}` : "demo scenes only"} tone="text-violet-300" />
      </div>

      <div className="my-2 flex flex-wrap items-center gap-2">
        {modeBtn("demo", "▶ 1-Click Demo Mode")}
        {modeBtn("sketch", "✎ Live Sketch Canvas")}
        {modeBtn("camera", "📷 Webcam / Upload")}
        {mode === "demo" && (
          <div className="ml-2 flex flex-wrap gap-1.5">
            {SCENE_LIST.map((s, i) => (
              <button
                key={s.id}
                data-testid={`scene-${s.id}`}
                onClick={() => setSceneId(s.id)}
                title={s.artefact}
                className={`rounded-md border px-2.5 py-1 text-[11.5px] ${sceneId === s.id ? "border-cyan-400 bg-cyan-950 text-cyan-200" : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"}`}
              >{i + 1}. {s.name}</button>
            ))}
          </div>
        )}
        {mode === "sketch" && (
          <div className="ml-2 flex flex-wrap items-center gap-1.5">
            {tools.map((t) => (
              <button key={t.id} onClick={() => setTool(t.id)} className={`rounded-md border px-2 py-1 text-[11.5px] ${tool === t.id ? "border-violet-400 bg-violet-950 text-violet-200" : "border-slate-700 bg-slate-900 text-slate-400"}`}>{t.label}</button>
            ))}
            <label className="ml-2 flex items-center gap-2 text-[11.5px] text-slate-300">
              Simulate Harsh Shadow & Glare
              <input data-testid="shadow-slider" type="range" min={0} max={1} step={0.05} value={shadow} onChange={(e) => setShadow(Number(e.target.value))} className="w-28 accent-cyan-400" />
              <span className="w-8 font-mono">{Math.round(shadow * 100)}%</span>
            </label>
            <button onClick={loadSampleSketch} className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11.5px] text-slate-300">Load scene ink</button>
            <button onClick={clearSketch} className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11.5px] text-slate-300">Clear</button>
          </div>
        )}
        {mode === "camera" && (
          <div className="ml-2 flex items-center gap-2">
            {!cameraOn ? <button onClick={startCamera} className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11.5px] text-slate-300">Start webcam</button>
              : <button onClick={stopCamera} className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11.5px] text-slate-300">Stop webcam</button>}
            <label className="cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11.5px] text-slate-300">
              Upload image<input type="file" accept="image/*" className="hidden" onChange={onUpload} />
            </label>
          </div>
        )}
      </div>

      <main className="grid grid-cols-12 gap-2.5">
        <div className="col-span-5 flex flex-col gap-2.5">
          <Panel
            title={mode === "demo" ? `Whiteboard input — ${scene.name}` : mode === "sketch" ? "Live sketch board (drag to draw)" : "Camera / uploaded frame"}
            right={<span className="text-[10.5px] text-slate-500">{mode === "demo" ? scene.artefact : "480×320 working frame"}</span>}
          >
            {mode === "sketch" ? (
              <canvas
                ref={drawCanvas}
                data-testid="sketch-canvas"
                className="mx-auto block cursor-crosshair rounded-lg border border-slate-700"
                style={{ aspectRatio: "3/2", height: 262 }}
                onPointerDown={onDownPen}
                onPointerMove={onMovePen}
                onPointerUp={onUp}
                onPointerLeave={onUp}
              />
            ) : (
              <canvas ref={inputCanvas} data-testid="input-canvas" className="mx-auto block rounded-lg border border-slate-700" style={{ aspectRatio: "3/2", height: 262 }} />
            )}
            <video ref={videoRef} muted playsInline className="hidden" />
            {mode === "demo" && (
              <div className="mt-1.5 flex flex-wrap gap-1 text-[10.5px]">
                {scene.nodes.map((n) => (
                  <span key={n.id} className="rounded border border-slate-700 px-1.5 py-0.5 font-mono" style={{ color: TYPE_COLORS[n.type] }}>{n.label}·{n.type}</span>
                ))}
                <span className="px-1.5 py-0.5 font-mono text-slate-500">GT edges: {scene.edges.map((e) => `${e.from}→${e.to}`).join(", ")}</span>
              </div>
            )}
          </Panel>

          <Panel title="Stage latency breakdown (live)">
            <div className="space-y-1">
              {stages.map((s) => (
                <div key={s.name} className="flex items-center gap-2 text-[11px]">
                  <span className="w-40 text-slate-400">{s.name}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded bg-slate-800"><div className={`h-full ${s.c}`} style={{ width: `${(s.v / stageMax) * 100}%` }} /></div>
                  <span className="w-16 text-right font-mono tabular-nums text-slate-200">{ms(s.v)} ms</span>
                </div>
              ))}
            </div>
          </Panel>
        </div>

        <div className="col-span-4 flex flex-col gap-2.5">
          <Panel title="Detected flowchart — clean SVG" right={<span className="font-mono text-[10.5px] text-emerald-300">{sf ? `${sf.nodes.length} nodes · ${sf.edges.length} arrows` : ""}</span>}>
            <div data-testid="svg-output" className="flex justify-center overflow-hidden rounded-lg border border-slate-700 [&>svg]:h-[200px] [&>svg]:w-auto" dangerouslySetInnerHTML={{ __html: sf?.svg ?? "" }} />
            <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10.5px]">
              {sf?.nodes.map((n) => (
                <span key={n.id} className="rounded border border-slate-700 px-1.5 py-0.5 font-mono" style={{ color: TYPE_COLORS[n.type] }}>{n.id}:{n.label}·{n.type}</span>
              ))}
            </div>
          </Panel>
          <Panel title="Mermaid.js code (flowchart LR)" right={<button onClick={copyMermaid} className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10.5px] text-slate-300">{copied ? "Copied!" : "Copy"}</button>}>
            <pre data-testid="mermaid-output" className="max-h-[160px] overflow-auto rounded-lg border border-slate-800 bg-[#060b15] p-2 font-mono text-[10.5px] leading-[1.22] text-cyan-100">{sf?.mermaid}</pre>
          </Panel>
        </div>

        <div className="col-span-3 flex flex-col gap-2.5">
          <Panel title="Naive vs SketchFlow" right={<span className="text-[10px] text-slate-500">binarized masks</span>}>
            <div className="flex flex-col gap-2">
              <CompareCard title="Naive: global Otsu + bbox aspect ratio" res={nv} score={scores?.nv ?? null} tone="bad" />
              <CompareCard title="SketchFlow: 4-stage adaptive CV" res={sf} score={scores?.sf ?? null} tone="good" />
            </div>
          </Panel>
        </div>
      </main>

    </div>
  );
}

/** Extract ink from a rendered scene with the adaptive pipeline and repaint it on a clean board (for "Load scene ink"). */
function renderCleanInk(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const res = sketchflowPipeline(rgba, W, H);
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const ink = res.binary[i];
    out[i * 4] = ink ? 34 : 238; out[i * 4 + 1] = ink ? 50 : 240; out[i * 4 + 2] = ink ? 120 : 242; out[i * 4 + 3] = 255;
  }
  return out;
}
