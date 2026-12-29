import { useCallback, useEffect, useRef, useState } from "react";
import { runDepthDoubt } from "./engine/pipeline";
import { IouTracker } from "./engine/tracker";
import { cameraFromPreset, type CameraModel, type FrameResult } from "./engine/types";
import { detectVehicles, loadYolo, type YoloSession } from "./engine/yolo";

type Mode = "live" | "game";
type Source = "sample" | "camera" | "file";

interface Round {
  id: string;
  image: string;
  highlight: [number, number, number, number];
  gtM: number;
  naiveM: number;
  fusedM: number;
  band: [number, number];
  doubt: number;
  note: string;
}

const PRESETS = [
  { id: "dashcam", label: "Dashcam", heightM: 1.25, hfov: 120 },
  { id: "phone", label: "Phone rear", heightM: 1.2, hfov: 70 },
  { id: "windshield", label: "Windshield", heightM: 1.4, hfov: 78 },
  { id: "kitti", label: "KITTI-like", heightM: 1.65, hfov: 81 },
];

function drawBev(canvas: HTMLCanvasElement, result: FrameResult | null) {
  const ctx = canvas.getContext("2d")!;
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = "#071018";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "#1d3348";
  ctx.lineWidth = 1;
  for (let z = 10; z <= 50; z += 10) {
    const y = h - (z / 55) * (h - 16) - 8;
    ctx.beginPath();
    ctx.moveTo(12, y);
    ctx.lineTo(w - 12, y);
    ctx.stroke();
    ctx.fillStyle = "#6b849c";
    ctx.font = "10px sans-serif";
    ctx.fillText(`${z} m`, 14, y - 3);
  }
  const xToPx = (x: number) => w / 2 + (x / 8) * (w / 2 - 16);
  ctx.strokeStyle = "#2dd4bf55";
  ctx.beginPath();
  ctx.moveTo(xToPx(-1.7), h - 8);
  ctx.lineTo(xToPx(-1.7), 10);
  ctx.moveTo(xToPx(1.7), h - 8);
  ctx.lineTo(xToPx(1.7), 10);
  ctx.stroke();
  ctx.fillStyle = "#5eead4";
  ctx.beginPath();
  ctx.moveTo(w / 2, h - 10);
  ctx.lineTo(w / 2 - 7, h - 22);
  ctx.lineTo(w / 2 + 7, h - 22);
  ctx.fill();
  if (!result) return;
  for (const v of result.vehicles) {
    if (!Number.isFinite(v.bevZ)) continue;
    const px = xToPx(v.bevX);
    const py = h - (Math.min(v.bevZ, 55) / 55) * (h - 16) - 8;
    const band = Math.max(3, ((v.bandHighM - v.bandLowM) / 55) * (h - 16) * 0.5);
    ctx.fillStyle = v.lowConfidence ? "#fbbf2466" : "#34d39955";
    ctx.fillRect(px - 7, py - band, 14, band * 2);
    ctx.fillStyle = v.inEgoLane ? "#fb7185" : "#e2e8f0";
    ctx.fillRect(px - 6, py - 4, 12, 8);
  }
}

function drawOverlay(canvas: HTMLCanvasElement, video: HTMLVideoElement, result: FrameResult | null) {
  const ctx = canvas.getContext("2d")!;
  canvas.width = video.videoWidth || 960;
  canvas.height = video.videoHeight || 540;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  if (!result) return;
  if (result.lane.vanishing) {
    ctx.strokeStyle = "#5eead488";
    ctx.beginPath();
    ctx.moveTo(0, result.lane.horizonV);
    ctx.lineTo(canvas.width, result.lane.horizonV);
    ctx.stroke();
  }
  for (const v of result.vehicles) {
    const d = v.detection;
    ctx.strokeStyle = v.lowConfidence ? "#fbbf24" : v.inEgoLane ? "#fb7185" : "#5eead4";
    ctx.lineWidth = 2;
    ctx.strokeRect(d.x1, d.y1, d.x2 - d.x1, d.y2 - d.y1);
    const label = Number.isFinite(v.fusedM)
      ? `${v.fusedM.toFixed(1)} m  [${v.bandLowM.toFixed(0)}–${v.bandHighM.toFixed(0)}]`
      : "no range";
    ctx.fillStyle = "#041018cc";
    ctx.fillRect(d.x1, Math.max(0, d.y1 - 18), Math.max(92, label.length * 6.2), 16);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "12px sans-serif";
    ctx.fillText(label, d.x1 + 4, Math.max(12, d.y1 - 6));
  }
}

export default function App() {
  const [mode, setMode] = useState<Mode>("live");
  const [source, setSource] = useState<Source>("sample");
  const [preset, setPreset] = useState(PRESETS[0]);
  const [status, setStatus] = useState("Loading detector…");
  const [provider, setProvider] = useState("—");
  const [result, setResult] = useState<FrameResult | null>(null);
  const [fps, setFps] = useState(0);
  const [inferMs, setInferMs] = useState(0);
  const [running, setRunning] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const bevRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const yoloRef = useRef<YoloSession | null>(null);
  const trackerRef = useRef(new IouTracker());
  const loopRef = useRef(0);
  const busyRef = useRef(false);
  const camRef = useRef<CameraModel | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadYolo()
      .then((y) => {
        if (cancelled) return;
        yoloRef.current = y;
        setProvider(y.provider);
        setStatus("Detector ready. Video stays on this device.");
      })
      .catch((err) => setStatus(`Detector failed: ${err}`));
    return () => {
      cancelled = true;
    };
  }, []);

  const stopCamera = () => {
    const video = videoRef.current;
    const stream = video?.srcObject as MediaStream | null;
    stream?.getTracks().forEach((t) => t.stop());
    if (video) video.srcObject = null;
  };

  const startSample = useCallback(async () => {
    stopCamera();
    const video = videoRef.current!;
    video.srcObject = null;
    video.src = "./sample/dashcam.webm";
    video.loop = true;
    video.muted = true;
    await video.play();
    setSource("sample");
    setRunning(true);
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    const video = videoRef.current!;
    video.removeAttribute("src");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      video.srcObject = stream;
      await video.play();
      setSource("camera");
      setRunning(true);
      setStatus("Live camera. Nothing is uploaded.");
    } catch {
      setStatus("Camera unavailable. Playing the bundled sample clip instead.");
      await startSample();
    }
  }, [startSample]);

  const onFile = async (file: File) => {
    stopCamera();
    const video = videoRef.current!;
    video.src = URL.createObjectURL(file);
    video.loop = true;
    video.muted = true;
    await video.play();
    setSource("file");
    setRunning(true);
  };

  useEffect(() => {
    if (mode === "live") void startSample();
  }, [mode, startSample]);

  useEffect(() => {
    let frames = 0;
    let last = performance.now();
    const tick = async () => {
      loopRef.current = requestAnimationFrame(() => void tick());
      const video = videoRef.current;
      const overlay = overlayRef.current;
      const yolo = yoloRef.current;
      if (!running || !video || !overlay || !yolo || video.readyState < 2 || busyRef.current) return;
      busyRef.current = true;
      try {
        const work = document.createElement("canvas");
        work.width = video.videoWidth;
        work.height = video.videoHeight;
        const wctx = work.getContext("2d")!;
        wctx.drawImage(video, 0, 0);
        camRef.current = cameraFromPreset(work.width, work.height, preset.heightM, preset.hfov);
        const t0 = performance.now();
        const dets = await detectVehicles(yolo, work);
        const infer = performance.now() - t0;
        const image = wctx.getImageData(0, 0, work.width, work.height);
        const prelim = runDepthDoubt(image, dets, camRef.current, new Map());
        const distMap = new Map(prelim.vehicles.map((v) => [v.detection, v.fusedM]));
        const tracked = trackerRef.current.update(dets, performance.now(), distMap);
        const next = runDepthDoubt(image, tracked.dets, camRef.current, tracked.closing);
        next.latencyMs = infer + next.latencyMs;
        setResult(next);
        setInferMs(next.latencyMs);
        drawOverlay(overlay, video, next);
        if (bevRef.current) drawBev(bevRef.current, next);
        frames += 1;
        const now = performance.now();
        if (now - last > 500) {
          setFps((frames * 1000) / (now - last));
          frames = 0;
          last = now;
        }
      } finally {
        busyRef.current = false;
      }
    };
    loopRef.current = requestAnimationFrame(() => void tick());
    return () => cancelAnimationFrame(loopRef.current);
  }, [running, preset]);

  const fcwClass = result?.fcw === "WARN" ? "warn" : result?.fcw === "LOW_CONFIDENCE" ? "low" : result?.fcw === "WATCH" ? "watch" : "clear";

  return (
    <div className="app">
      <header>
        <div>
          <p className="kicker">Camera-only research demo · not a driving aid</p>
          <h1>DepthDoubt <span>AI</span></h1>
          <p className="sub">Live vehicle distance with a doubt band. When the cues disagree, the warning refuses to sound confident.</p>
        </div>
        <nav>
          <button className={mode === "live" ? "active" : ""} onClick={() => setMode("live")}>Live</button>
          <button className={mode === "game" ? "active" : ""} onClick={() => setMode("game")}>Beat the AI</button>
        </nav>
      </header>

      {mode === "live" ? (
        <main className="live">
          <section className="stage">
            <video ref={videoRef} playsInline muted />
            <canvas ref={overlayRef} />
            <div className={`fcw ${fcwClass}`}>{result?.fcw ?? "…"}</div>
          </section>
          <aside>
            <div className="card">
              <h2>Bird’s-eye view</h2>
              <canvas ref={bevRef} width={280} height={320} />
            </div>
            <div className="card meters">
              <div>
                <span>Lead</span>
                <b>{result?.leadM != null ? `${result.leadM.toFixed(1)} m` : "—"}</b>
              </div>
              <div>
                <span>TTC</span>
                <b>{result?.leadTtc != null ? `${result.leadTtc.toFixed(1)} s` : "—"}</b>
              </div>
              <div>
                <span>Doubt</span>
                <b>{result ? result.frameDoubt.toFixed(2) : "—"}</b>
              </div>
              <div className="bar"><i style={{ width: `${Math.round((result?.frameDoubt ?? 0) * 100)}%` }} /></div>
            </div>
            <div className="card">
              <h2>Camera setup</h2>
              <p className="hint">Height and field of view set the ground-plane scale. Lane cues re-estimate pitch every frame. If lanes are weak, doubt rises.</p>
              <div className="presets">
                {PRESETS.map((p) => (
                  <button key={p.id} className={preset.id === p.id ? "active" : ""} onClick={() => setPreset(p)}>{p.label}</button>
                ))}
              </div>
              <p className="hint">{preset.heightM.toFixed(2)} m · {preset.hfov}° HFOV · pitch {result ? ((result.lane.pitchRad * 180) / Math.PI).toFixed(1) : "0.0"}° · lane conf {result ? result.lane.confidence.toFixed(2) : "—"}</p>
            </div>
            <div className="card controls">
              <button onClick={() => void startSample()}>Sample clip</button>
              <button onClick={() => void startCamera()}>Use camera</button>
              <button onClick={() => fileRef.current?.click()}>Drop a video</button>
              <input ref={fileRef} type="file" accept="video/*" hidden onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])} />
            </div>
            <p className="privacy">Privacy: camera and video frames are processed in this browser. Nothing is uploaded. {status}</p>
            <p className="telemetry">{fps.toFixed(1)} FPS · {inferMs.toFixed(0)} ms/frame · {provider} · {source}</p>
          </aside>
        </main>
      ) : (
        <BeatGame />
      )}
      <footer>Research demo by Hafiz Haider Ali. Not affiliated with any vehicle manufacturer. Do not use while driving.</footer>
    </div>
  );
}

function BeatGame() {
  const [rounds, setRounds] = useState<Round[]>([]);
  const [idx, setIdx] = useState(0);
  const [guess, setGuess] = useState(20);
  const [revealed, setRevealed] = useState(false);
  const [scores, setScores] = useState<number[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("./demo/rounds.json")
      .then((r) => r.json())
      .then((data) => setRounds(data.rounds ?? []))
      .catch(() => setError("Game rounds are generated from measured KITTI outputs. Run the prepare script if this file is missing."));
  }, []);

  const round = rounds[idx];
  const done = rounds.length > 0 && scores.length >= rounds.length;

  const share = async () => {
    const mean = scores.reduce((a, b) => a + b, 0) / Math.max(scores.length, 1);
    const text = `I was within ${mean.toFixed(1)} m of DepthDoubt’s ground truth. Can you beat that?`;
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 630;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#071018";
    ctx.fillRect(0, 0, 1200, 630);
    ctx.fillStyle = "#5eead4";
    ctx.font = "bold 64px sans-serif";
    ctx.fillText("DepthDoubt AI", 72, 160);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "36px sans-serif";
    ctx.fillText(`Mean guess error ${mean.toFixed(1)} m`, 72, 260);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "28px sans-serif";
    ctx.fillText("Real KITTI labels. Research demo, not a driving aid.", 72, 330);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
    if (blob && navigator.share) {
      const file = new File([blob], "depthdoubt-score.png", { type: "image/png" });
      try {
        await navigator.share({ text, files: [file] });
        return;
      } catch {
        /* fall through */
      }
    }
    await navigator.clipboard.writeText(text);
  };

  if (error) return <p className="privacy">{error}</p>;
  if (!round && !done) return <p className="privacy">Loading rounds…</p>;
  if (done) {
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
    return (
      <section className="game card">
        <h2>Score</h2>
        <p className="big">{mean.toFixed(1)} m mean error</p>
        <p>Lower is better. Ground truth is the KITTI 3D label, not the model.</p>
        <button onClick={() => void share()}>Share score card</button>
      </section>
    );
  }

  return (
    <section className="game">
      <div className="stage still">
        <img
          src={round.image}
          alt="KITTI road frame"
          onLoad={(e) => {
            const img = e.currentTarget;
            const svg = img.nextElementSibling as SVGSVGElement | null;
            if (svg) svg.setAttribute("viewBox", `0 0 ${img.naturalWidth} ${img.naturalHeight}`);
          }}
        />
        <svg viewBox="0 0 1242 375" preserveAspectRatio="none">
          <rect x={round.highlight[0]} y={round.highlight[1]} width={round.highlight[2] - round.highlight[0]} height={round.highlight[3] - round.highlight[1]} />
        </svg>
      </div>
      <div className="card">
        <p>Round {idx + 1} / {rounds.length}. How far is the highlighted vehicle?</p>
        <label>Your guess: <b>{guess.toFixed(0)} m</b>
          <input type="range" min={3} max={80} value={guess} onChange={(e) => setGuess(Number(e.target.value))} />
        </label>
        {!revealed ? (
          <button onClick={() => setRevealed(true)}>Reveal</button>
        ) : (
          <div className="reveal">
            <p>Ground truth <b>{round.gtM.toFixed(1)} m</b></p>
            <p>Naive fixed geometry <b>{round.naiveM.toFixed(1)} m</b></p>
            <p>DepthDoubt <b>{round.fusedM.toFixed(1)} m</b> · band {round.band[0].toFixed(1)}–{round.band[1].toFixed(1)} m · doubt {round.doubt.toFixed(2)}</p>
            <p>Your error {Math.abs(guess - round.gtM).toFixed(1)} m</p>
            <button
              onClick={() => {
                setScores((s) => [...s, Math.abs(guess - round.gtM)]);
                setIdx((i) => i + 1);
                setRevealed(false);
                setGuess(20);
              }}
            >
              Next
            </button>
          </div>
        )}
        <p className="hint">{round.note}</p>
      </div>
    </section>
  );
}
