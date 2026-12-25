import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CafeClearEngine, NaiveHardGateEngine, SAMPLE_RATE, HOP_SIZE, FFT_SIZE, NUM_BINS, FRAME_MS, OLA_DELAY,
  snrDb, logSpectralDistanceDb, speechFrameRetention, segmentalSnrDb,
} from "./engine/dsp";
import { generateScene, SCENES, type SceneId, type Scene } from "./engine/scenes";
import { previewCaptions, getSpeechRecognition } from "./engine/captions";

type Listen = "muted" | "raw" | "naive" | "cafeclear";
type Mode = "demo" | "mic";

interface Telemetry {
  frameMs: number; rtf: number; fps: number; inputSnr: number; outputSnr: number; gain: number; lsd: number; vad: boolean;
}

interface Summary {
  inputSnr: number; naiveSnr: number; ccSnr: number; naiveLsd: number; ccLsd: number; naiveRet: number; ccRet: number;
}

const HISTORY = 220;

function drawWave(cv: HTMLCanvasElement | null, data: Float32Array, color: string, label: string) {
  if (!cv) return;
  const ctx = cv.getContext("2d");
  if (!ctx) return;
  const W = cv.width, H = cv.height;
  ctx.fillStyle = "#070d1a";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#16233a";
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  const n = data.length;
  for (let x = 0; x < W; x++) {
    const i = Math.floor((x / W) * n);
    const y = H / 2 - Math.max(-1, Math.min(1, data[i] * 2.2)) * (H / 2 - 6);
    if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.font = "600 13px Inter, system-ui, sans-serif";
  ctx.fillText(label, 10, 18);
}

function drawSpectrum(cv: HTMLCanvasElement | null, inp: Float32Array, out: Float32Array, noise: Float32Array, gain: Float32Array) {
  if (!cv) return;
  const ctx = cv.getContext("2d");
  if (!ctx) return;
  const W = cv.width, H = cv.height;
  ctx.fillStyle = "#070d1a";
  ctx.fillRect(0, 0, W, H);
  const top = 26, bot = H - 20;
  const dbMin = -110, dbMax = -10;
  const xOf = (k: number) => (k / (NUM_BINS - 1)) * W;
  const yOf = (db: number) => top + (1 - (Math.max(dbMin, Math.min(dbMax, db)) - dbMin) / (dbMax - dbMin)) * (bot - top);
  ctx.strokeStyle = "#16233a";
  for (let f = 0; f <= 8000; f += 2000) {
    const x = (f / 8000) * W;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bot); ctx.stroke();
    ctx.fillStyle = "#64748b"; ctx.font = "11px Inter, system-ui, sans-serif";
    ctx.fillText(f / 1000 + "k", Math.min(W - 18, x + 2), H - 6);
  }
  const line = (arr: Float32Array, color: string, width: number, dash: number[] = []) => {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash);
    ctx.beginPath();
    for (let k = 0; k < NUM_BINS; k++) { const x = xOf(k), y = yOf(arr[k]); if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    ctx.stroke(); ctx.setLineDash([]);
  };
  line(inp, "#f87171", 1.4);
  line(noise, "#fbbf24", 1.4, [5, 4]);
  line(out, "#34d399", 1.8);
  // Wiener gain curve (0..1) mapped onto plot height
  ctx.strokeStyle = "#22d3ee"; ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let k = 0; k < NUM_BINS; k++) { const x = xOf(k), y = bot - Math.max(0, Math.min(1, gain[k])) * (bot - top); if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
  ctx.stroke();
  ctx.font = "600 12px Inter, system-ui, sans-serif";
  const legend: [string, string][] = [["Raw noisy", "#f87171"], ["CafeClear cleaned", "#34d399"], ["Noise floor", "#fbbf24"], ["Wiener gain", "#22d3ee"]];
  let lx = 10;
  for (const [t, c] of legend) { ctx.fillStyle = c; ctx.fillRect(lx, 9, 12, 4); ctx.fillStyle = "#cbd5e1"; ctx.fillText(t, lx + 16, 16); lx += 16 + ctx.measureText(t).width + 16; }
}

export default function App() {
  const [mode, setMode] = useState<Mode>("demo");
  const [sceneId, setSceneId] = useState<SceneId>("espresso");
  const [demoOn, setDemoOn] = useState(true);
  const [listen, setListen] = useState<Listen>("muted");
  const [alpha, setAlpha] = useState(2.5);
  const [beta, setBeta] = useState(0.06);
  const [noiseDb, setNoiseDb] = useState(0);
  const [tel, setTel] = useState<Telemetry>({ frameMs: 0, rtf: 0, fps: 0, inputSnr: 0, outputSnr: 0, gain: 0, lsd: 0, vad: false });
  const [summary, setSummary] = useState<Summary | null>(null);
  const [captions, setCaptions] = useState<{ raw: ReturnType<typeof previewCaptions>; naive: ReturnType<typeof previewCaptions>; cc: ReturnType<typeof previewCaptions> } | null>(null);
  const [micStatus, setMicStatus] = useState("Mic idle");
  const [micCaption, setMicCaption] = useState("");

  const rawCv = useRef<HTMLCanvasElement>(null);
  const ccCv = useRef<HTMLCanvasElement>(null);
  const spCv = useRef<HTMLCanvasElement>(null);

  const scene: Scene = useMemo(() => generateScene(sceneId, noiseDb), [sceneId, noiseDb]);
  const processed = useMemo(() => {
    const cc = new CafeClearEngine({ oversubAlpha: alpha, beta });
    const nv = new NaiveHardGateEngine();
    const nH = Math.floor(scene.noisy.length / HOP_SIZE);
    const ccOut = new Float32Array((nH + 1) * HOP_SIZE);
    const nvOut = new Float32Array((nH + 1) * HOP_SIZE);
    const frames: { inp: Float32Array; out: Float32Array; noise: Float32Array; gain: Float32Array; vad: boolean; ms: number }[] = [];
    const hop = new Float32Array(HOP_SIZE);
    for (let h = 0; h < nH + 1; h++) {
      hop.fill(0);
      for (let i = 0; i < HOP_SIZE; i++) { const idx = h * HOP_SIZE + i; hop[i] = idx < scene.noisy.length ? scene.noisy[idx] : 0; }
      const r = cc.processHop(hop);
      ccOut.set(r.outputHop, h * HOP_SIZE);
      frames.push({ inp: Float32Array.from(r.inputSpectrumDb), out: Float32Array.from(r.outputSpectrumDb), noise: Float32Array.from(r.noiseSpectrumDb), gain: Float32Array.from(r.gain), vad: r.vad, ms: r.timing.totalMs });
      const q = nv.processHop(hop);
      nvOut.set(q.outputHop, h * HOP_SIZE);
    }
    return { ccOut, nvOut, frames };
  }, [scene, alpha, beta]);

  useEffect(() => {
    const D = OLA_DELAY;
    const inputSnr = snrDb(scene.clean, scene.noisy, 0);
    const naiveSnr = snrDb(scene.clean, processed.nvOut, D);
    const ccSnr = snrDb(scene.clean, processed.ccOut, D);
    setSummary({
      inputSnr, naiveSnr, ccSnr,
      naiveLsd: logSpectralDistanceDb(scene.clean, processed.nvOut, D),
      ccLsd: logSpectralDistanceDb(scene.clean, processed.ccOut, D),
      naiveRet: speechFrameRetention(scene.clean, processed.nvOut, D, scene.speechMask).retention,
      ccRet: speechFrameRetention(scene.clean, processed.ccOut, D, scene.speechMask).retention,
    });
    const t = scene.info.transcript;
    setCaptions({
      raw: previewCaptions(t, segmentalSnrDb(scene.clean, scene.noisy, 0), sceneId + "raw"),
      naive: previewCaptions(t, segmentalSnrDb(scene.clean, processed.nvOut, D), sceneId + "naive"),
      cc: previewCaptions(t, segmentalSnrDb(scene.clean, processed.ccOut, D), sceneId + "cc"),
    });
  }, [scene, processed, sceneId]);

  // animation
  const posRef = useRef(0);
  const fpsRef = useRef({ last: performance.now(), frames: 0, fps: 60 });
  useEffect(() => {
    if (mode !== "demo") return;
    let raf = 0;
    let lastStep = performance.now();
    const rawHist = new Float32Array(HISTORY * 4);
    const ccHist = new Float32Array(HISTORY * 4);
    const tick = (now: number) => {
      const f = fpsRef.current;
      f.frames++;
      if (now - f.last > 500) { f.fps = (f.frames * 1000) / (now - f.last); f.frames = 0; f.last = now; }
      if (now - lastStep >= FRAME_MS) {
        lastStep = now;
        const nH = processed.frames.length;
        const h = posRef.current % nH;
        posRef.current = (posRef.current + 1) % nH;
        const start = h * HOP_SIZE;
        rawHist.copyWithin(0, 4); ccHist.copyWithin(0, 4);
        for (let i = 0; i < 4; i++) {
          const s0 = start + i * (HOP_SIZE / 4);
          let a = 0, b = 0;
          for (let j = 0; j < HOP_SIZE / 4; j++) {
            const v = scene.noisy[s0 + j - OLA_DELAY] ?? 0; if (Math.abs(v) > Math.abs(a)) a = v;
            const w = processed.ccOut[s0 + j] ?? 0; if (Math.abs(w) > Math.abs(b)) b = w;
          }
          rawHist[rawHist.length - 4 + i] = a;
          ccHist[ccHist.length - 4 + i] = b;
        }
        const fr = processed.frames[h];
        drawWave(rawCv.current, rawHist, "#f87171", "Raw Noisy Input");
        drawWave(ccCv.current, ccHist, "#34d399", "CafeClear Cleaned Output");
        drawSpectrum(spCv.current, fr.inp, fr.out, fr.noise, fr.gain);
        if (summary) {
          setTel({
            frameMs: fr.ms, rtf: fr.ms / FRAME_MS, fps: f.fps,
            inputSnr: summary.inputSnr, outputSnr: summary.ccSnr, gain: summary.ccSnr - summary.inputSnr,
            lsd: summary.ccLsd, vad: fr.vad,
          });
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mode, processed, scene, summary]);

  // demo cycling
  useEffect(() => {
    if (!demoOn || mode !== "demo") return;
    const id = window.setInterval(() => {
      setSceneId((cur) => SCENES[(SCENES.findIndex((s) => s.id === cur) + 1) % SCENES.length].id);
    }, 6000);
    return () => window.clearInterval(id);
  }, [demoOn, mode]);

  // playback
  const audioRef = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode } | null>(null);
  useEffect(() => {
    if (audioRef.current) { try { audioRef.current.src.stop(); } catch { /* stopped */ } audioRef.current = null; }
    if (listen === "muted" || mode !== "demo") return;
    const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    const data = listen === "raw" ? scene.noisy : listen === "naive" ? processed.nvOut.subarray(OLA_DELAY) : processed.ccOut.subarray(OLA_DELAY);
    const buf = ctx.createBuffer(1, data.length, SAMPLE_RATE);
    buf.copyToChannel(Float32Array.from(data), 0);
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true; src.connect(ctx.destination); src.start();
    audioRef.current = { ctx, src };
    return () => { try { src.stop(); } catch { /* stopped */ } void ctx.close(); };
  }, [listen, scene, processed, mode]);

  // live mic
  const micStop = useRef<(() => void) | null>(null);
  const startMic = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const ctx = new AudioContext();
      const srcNode = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(1024, 1, 1);
      const cc = new CafeClearEngine({ oversubAlpha: alpha, beta });
      const ratio = ctx.sampleRate / SAMPLE_RATE;
      let acc: number[] = [];
      proc.onaudioprocess = (e) => {
        const inp = e.inputBuffer.getChannelData(0);
        for (let i = 0; i < inp.length; i += ratio) acc.push(inp[Math.floor(i)]);
        while (acc.length >= HOP_SIZE) {
          const hop = Float32Array.from(acc.splice(0, HOP_SIZE));
          const t0 = performance.now();
          const r = cc.processHop(hop);
          const ms = performance.now() - t0;
          drawSpectrum(spCv.current, r.inputSpectrumDb, r.outputSpectrumDb, r.noiseSpectrumDb, r.gain);
          setTel((p) => ({ ...p, frameMs: ms, rtf: ms / FRAME_MS, vad: r.vad, inputSnr: r.frameSnrDb }));
        }
      };
      srcNode.connect(proc); proc.connect(ctx.destination);
      const SR = getSpeechRecognition();
      let rec: InstanceType<NonNullable<typeof SR>> | null = null;
      if (SR) {
        rec = new SR();
        rec.continuous = true; rec.interimResults = true; rec.lang = "en-US";
        rec.onresult = (ev) => { let s = ""; for (let i = 0; i < ev.results.length; i++) s += ev.results[i][0].transcript + " "; setMicCaption(s.trim()); };
        rec.onerror = (ev) => setMicStatus("Speech recognition error: " + ev.error);
        try { rec.start(); setMicStatus("Live mic + Web Speech captions running"); } catch { setMicStatus("Live mic running (captions unavailable)"); }
      } else setMicStatus("Live mic running — Web Speech API not supported in this browser");
      micStop.current = () => { proc.disconnect(); srcNode.disconnect(); stream.getTracks().forEach((t) => t.stop()); rec?.stop(); void ctx.close(); };
    } catch (err) {
      setMicStatus("Microphone unavailable: " + (err instanceof Error ? err.message : String(err)));
    }
  }, [alpha, beta]);

  useEffect(() => {
    if (mode === "mic") void startMic();
    return () => { micStop.current?.(); micStop.current = null; };
  }, [mode, startMic]);

  const card = "rounded-xl border border-slate-800 bg-[#0b1220]";
  const fmt = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "—");
  const signed = (v: number) => (v >= 0 ? "+" : "") + fmt(v);

  return (
    <div className="min-h-screen bg-[#060a13] text-slate-200 px-4 py-3" style={{ fontFamily: "Inter, system-ui, sans-serif" }}>
      <header className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 flex items-center justify-center text-xl">☕</div>
          <div>
            <h1 className="text-2xl font-extrabold leading-tight">CafeClear <span className="text-cyan-400">AI</span> <span className="ml-2 text-xs font-semibold text-cyan-300 border border-cyan-800 rounded-full px-2 py-0.5 align-middle">4-stage STFT denoiser</span></h1>
            <p className="text-xs text-slate-400">Real-time noisy-cafe voice cleaner & live captions · 16 kHz · 512-pt FFT · 16 ms hop · 100% client-side · zero API keys</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button data-testid="mode-demo" onClick={() => setMode("demo")} className={"px-3 py-1.5 rounded-lg text-sm font-semibold border " + (mode === "demo" ? "bg-cyan-500/20 border-cyan-500 text-cyan-200" : "border-slate-700 text-slate-400")}>Demo Mode</button>
          <button data-testid="mode-mic" onClick={() => setMode("mic")} className={"px-3 py-1.5 rounded-lg text-sm font-semibold border " + (mode === "mic" ? "bg-cyan-500/20 border-cyan-500 text-cyan-200" : "border-slate-700 text-slate-400")}>🎙 Live Mic</button>
          <button data-testid="demo-toggle" onClick={() => setDemoOn((v) => !v)} className={"px-3 py-1.5 rounded-lg text-sm font-bold " + (demoOn ? "bg-cyan-400 text-slate-950 demo-active" : "bg-slate-800 text-slate-300")}>▶ 1-Click Demo {demoOn ? "ON" : "OFF"}</button>
        </div>
      </header>

      <div className="grid grid-cols-8 gap-2 mb-3" data-testid="telemetry">
        {[
          ["Frame Latency", fmt(tel.frameMs, 3) + " ms"],
          ["RTF (vs 16 ms)", fmt(tel.rtf, 4)],
          ["FPS", fmt(tel.fps, 0)],
          ["Input SNR", fmt(tel.inputSnr, 2) + " dB"],
          ["Output SNR", fmt(tel.outputSnr, 2) + " dB"],
          ["SNR Gain", signed(tel.gain) + " dB"],
          ["LSD", fmt(tel.lsd, 2) + " dB"],
          ["VAD", tel.vad ? "SPEECH" : "NOISE"],
        ].map(([k, v]) => (
          <div key={k} className={card + " px-3 py-1.5"}>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">{k}</div>
            <div className={"text-lg font-bold font-mono " + (k === "VAD" ? (tel.vad ? "text-emerald-400" : "text-amber-400") : k === "SNR Gain" ? "text-cyan-300" : "text-slate-100")}>{v}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        {SCENES.map((s, i) => (
          <button key={s.id} data-testid={"scene-" + s.id} onClick={() => setSceneId(s.id)}
            className={"px-3 py-1.5 rounded-lg text-xs font-semibold border " + (sceneId === s.id ? "border-cyan-400 bg-cyan-500/15 text-cyan-100" : "border-slate-800 bg-[#0b1220] text-slate-400")}>
            <span className="text-slate-500 mr-1">{i + 1}</span>{s.name} <span className="text-slate-500">· {s.targetSnrDb} dB</span>
          </button>
        ))}
        <div className="ml-auto flex items-center gap-1 text-xs">
          <span className="text-slate-500 mr-1">Listen:</span>
          {(["muted", "raw", "naive", "cafeclear"] as Listen[]).map((l) => (
            <button key={l} onClick={() => setListen(l)} className={"px-2 py-1 rounded-md border font-semibold " + (listen === l ? "border-emerald-400 bg-emerald-500/15 text-emerald-200" : "border-slate-800 text-slate-400")}>
              {l === "muted" ? "Muted" : l === "raw" ? "Raw Noisy" : l === "naive" ? "Naive Gate" : "CafeClear"}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-12 gap-3">
        <div className="col-span-8 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className={card + " p-2"}><canvas ref={rawCv} width={520} height={150} className="w-full h-[150px] rounded-lg" /></div>
            <div className={card + " p-2"}><canvas ref={ccCv} width={520} height={150} className="w-full h-[150px] rounded-lg" /></div>
          </div>
          <div className={card + " p-2"}><canvas ref={spCv} width={1060} height={210} className="w-full h-[210px] rounded-lg" /></div>
          <div className="grid grid-cols-3 gap-3">
            {[
              ["Raw Noisy Captions", captions?.raw, "border-rose-900/60", "text-rose-300"],
              ["Naive Hard-Gate Captions", captions?.naive, "border-amber-900/60", "text-amber-300"],
              ["CafeClear Live Captions", captions?.cc, "border-emerald-900/60", "text-emerald-300"],
            ].map(([title, cap, border, col]) => {
              const c = cap as ReturnType<typeof previewCaptions> | undefined;
              return (
                <div key={title as string} className={card + " p-3 border " + border}>
                  <div className="flex justify-between text-xs mb-1"><span className={"font-bold " + col}>{title as string}</span><span className="text-slate-400 font-mono">{mode === "demo" && c ? c.readability + "% readable" : ""}</span></div>
                  <p className="text-sm leading-snug min-h-[40px]">
                    {mode === "mic" ? (title === "CafeClear Live Captions" ? micCaption || "…" : "") : c?.words.map((w, i) => <span key={i} className={w.ok ? "text-slate-200" : "text-rose-400 line-through decoration-rose-500/60"}>{w.word} </span>)}
                  </p>
                </div>
              );
            })}
          </div>
          {mode === "mic" && <div className="text-xs text-cyan-300">{micStatus}</div>}
        </div>

        <div className="col-span-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className={card + " p-3 border-rose-900/50"}>
              <div className="text-xs font-bold text-rose-300 mb-1">Naive Hard Gate</div>
              <div className="text-[11px] text-slate-500 mb-2">100 Hz HPF + fixed RMS gate</div>
              <div className="text-2xl font-extrabold font-mono text-rose-300">{summary ? signed(summary.naiveSnr - summary.inputSnr) : "—"}<span className="text-xs ml-1">dB</span></div>
              <div className="text-[11px] text-slate-400">SNR gain · out {summary ? fmt(summary.naiveSnr) : "—"} dB</div>
              <div className="mt-2 text-xs text-slate-300">LSD <span className="font-mono">{summary ? fmt(summary.naiveLsd, 1) : "—"}</span> dB</div>
              <div className="text-xs text-slate-300">Speech kept <span className="font-mono">{summary ? fmt(summary.naiveRet, 1) : "—"}%</span></div>
            </div>
            <div className={card + " p-3 border-emerald-800/60"}>
              <div className="text-xs font-bold text-emerald-300 mb-1">CafeClear AI</div>
              <div className="text-[11px] text-slate-500 mb-2">HPF+notch → MCRA/VAD → DD-Wiener → gate</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-300">{summary ? signed(summary.ccSnr - summary.inputSnr) : "—"}<span className="text-xs ml-1">dB</span></div>
              <div className="text-[11px] text-slate-400">SNR gain · out {summary ? fmt(summary.ccSnr) : "—"} dB</div>
              <div className="mt-2 text-xs text-slate-300">LSD <span className="font-mono">{summary ? fmt(summary.ccLsd, 1) : "—"}</span> dB</div>
              <div className="text-xs text-slate-300">Speech kept <span className="font-mono">{summary ? fmt(summary.ccRet, 1) : "—"}%</span></div>
            </div>
          </div>
          <div className={card + " p-3 space-y-3"}>
            <div className="text-xs font-bold text-slate-300">Interactive Controls</div>
            {[
              ["Aggression α (oversubtraction)", alpha, 0.5, 5, 0.1, setAlpha, alpha.toFixed(1)],
              ["Gain floor β", beta, 0.01, 0.4, 0.01, setBeta, beta.toFixed(2)],
              ["Noise level offset", noiseDb, -6, 12, 1, setNoiseDb, (noiseDb >= 0 ? "+" : "") + noiseDb + " dB"],
            ].map(([label, val, min, max, step, setter, disp]) => (
              <label key={label as string} className="block text-xs text-slate-400">
                <div className="flex justify-between"><span>{label as string}</span><span className="font-mono text-cyan-300">{disp as string}</span></div>
                <input type="range" min={min as number} max={max as number} step={step as number} value={val as number} onChange={(e) => (setter as (v: number) => void)(Number(e.target.value))} className="w-full accent-cyan-400" />
              </label>
            ))}
          </div>
          <div className={card + " p-3"}>
            <div className="text-xs font-bold text-slate-300 mb-1">Scene</div>
            <div className="text-sm text-cyan-200 font-semibold">{scene.info.name}</div>
            <div className="text-xs text-slate-400">{scene.info.description}</div>
            <div className="text-[11px] text-slate-500 mt-1">{scene.durationSec.toFixed(1)} s synthetic · measured input SNR {fmt(scene.inputSnrDb)} dB · FFT {FFT_SIZE}</div>
          </div>
        </div>
      </div>
      <footer className="mt-3 text-center text-[11px] text-slate-500">Hafiz-builds-ai · AI Research Lab · Demo captions are an SNR-gated readability preview computed from the measured segmental SNR of each signal</footer>
    </div>
  );
}
