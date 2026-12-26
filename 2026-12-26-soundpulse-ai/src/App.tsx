import { useCallback, useEffect, useRef, useState } from "react";
import { SCENES, generateScene } from "./engine/scenes";
import { SoundPulseDetector, NaiveRmsDetector } from "./engine/pipelines";
import {
  CLASS_COLOR, CLASS_LABEL, EVENT_CLASSES, FFT_SIZE, HOP, SAMPLE_RATE, SCENE_SECONDS,
  type DetectedEvent, type EventClass, type Features, type Scene, type StageTimings,
} from "./engine/types";

type Mode = "demo" | "mic";

interface LogEntry extends DetectedEvent { id: number; scene: string }
interface Counts { clap: number; glass: number; siren: number; knock: number; total: number; fp: number; tp: number }
const zeroCounts = (): Counts => ({ clap: 0, glass: 0, siren: 0, knock: 0, total: 0, fp: 0, tp: 0 });
const zeroT = (): StageTimings => ({ stage1: 0, stage2: 0, stage3: 0, stage4: 0, total: 0 });
const emaT = (p: StageTimings, c: StageTimings): StageTimings => ({
  stage1: p.stage1 * 0.9 + c.stage1 * 0.1, stage2: p.stage2 * 0.9 + c.stage2 * 0.1,
  stage3: p.stage3 * 0.9 + c.stage3 * 0.1, stage4: p.stage4 * 0.9 + c.stage4 * 0.1, total: p.total * 0.9 + c.total * 0.1,
});

const SPEC_COLS = 375; // 6 s of history at 16 ms hops
const WAVE_SAMPLES = SAMPLE_RATE * 6;

interface Marker { time: number; cls: EventClass; double?: boolean; fp?: boolean }

function colorMap(v: number): [number, number, number] {
  // dark navy -> violet -> magenta -> amber -> white
  const stops: [number, number, number, number][] = [
    [0, 6, 10, 24], [0.25, 40, 20, 90], [0.5, 150, 40, 120], [0.75, 240, 120, 50], [1, 255, 245, 200],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const a = stops[i - 1], b = stops[i];
      const t = (v - a[0]) / (b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
    }
  }
  return [255, 245, 200];
}

interface Engine {
  mode: Mode;
  scene: Scene;
  sp: SoundPulseDetector;
  naive: NaiveRmsDetector;
  hop: number;
  playing: boolean;
  listen: boolean;
  acc: number;
  lastT: number;
  spec: Float32Array[]; // columns, newest last
  wave: Float32Array;
  spMarkers: Marker[];
  nvMarkers: Marker[];
  gtMarkers: Marker[];
  spLog: LogEntry[];
  nvLog: LogEntry[];
  spCounts: Counts;
  nvCounts: Counts;
  spLat: StageTimings;
  nvLat: StageTimings;
  fps: number;
  fpsCount: number;
  fpsTime: number;
  features: Features | null;
  sirenActive: boolean;
  fluxHist: number[];
  matchedGt: Set<number>;
  logId: number;
  micQueue: Float32Array[];
  micTime: number;
  reset: boolean;
}

function freshScene(id: string): Scene {
  return generateScene(SCENES.find((s) => s.id === id)!);
}

export default function App() {
  const [mode, setMode] = useState<Mode>("demo");
  const [sceneId, setSceneId] = useState(SCENES[0].id);
  const [playing, setPlaying] = useState(true);
  const [listen, setListen] = useState(false);
  const [micMsg, setMicMsg] = useState("");
  const [, force] = useState(0);

  const specRef = useRef<HTMLCanvasElement>(null);
  const waveRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<{ ctx: AudioContext; gain: GainNode; src: AudioBufferSourceNode | null; startCtx: number; startHop: number } | null>(null);
  const micRef = useRef<{ stream: MediaStream; ctx: AudioContext; node: ScriptProcessorNode } | null>(null);

  const eng = useRef<Engine | null>(null);
  if (!eng.current) {
    const scene = freshScene(SCENES[0].id);
    eng.current = {
      mode: "demo", scene, sp: new SoundPulseDetector(), naive: new NaiveRmsDetector(), hop: 0, playing: true, listen: false,
      acc: 0, lastT: performance.now(), spec: [], wave: new Float32Array(WAVE_SAMPLES), spMarkers: [], nvMarkers: [], gtMarkers: [],
      spLog: [], nvLog: [], spCounts: zeroCounts(), nvCounts: zeroCounts(), spLat: zeroT(), nvLat: zeroT(), fps: 0, fpsCount: 0,
      fpsTime: performance.now(), features: null, sirenActive: false, fluxHist: [], matchedGt: new Set(), logId: 0, micQueue: [], micTime: 0, reset: false,
    };
  }

  const resetEngine = useCallback((scene: Scene) => {
    const e = eng.current!;
    e.scene = scene;
    e.sp.reset(); e.naive.reset(); e.hop = 0;
    e.spec = []; e.wave = new Float32Array(WAVE_SAMPLES);
    e.spMarkers = []; e.nvMarkers = []; e.gtMarkers = [];
    e.spLog = []; e.nvLog = []; e.spCounts = zeroCounts(); e.nvCounts = zeroCounts();
    e.matchedGt = new Set(); e.fluxHist = []; e.features = null; e.sirenActive = false;
  }, []);

  // ---------- audio output (demo listen) ----------
  const ensureAudio = () => {
    if (!audioRef.current) {
      const ctx = new AudioContext();
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(ctx.destination);
      audioRef.current = { ctx, gain, src: null, startCtx: 0, startHop: 0 };
    }
    return audioRef.current;
  };
  const stopPlayback = () => {
    const a = audioRef.current;
    if (a?.src) { try { a.src.stop(); } catch { /* already stopped */ } a.src = null; }
  };
  const startPlayback = (fromHop: number) => {
    const a = ensureAudio();
    stopPlayback();
    const e = eng.current!;
    const buf = a.ctx.createBuffer(1, e.scene.samples.length, SAMPLE_RATE);
    buf.getChannelData(0).set(e.scene.samples);
    const src = a.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(a.gain);
    src.start(0, (fromHop * HOP) / SAMPLE_RATE);
    a.src = src; a.startCtx = a.ctx.currentTime; a.startHop = fromHop;
    void a.ctx.resume();
  };

  useEffect(() => {
    const a = audioRef.current;
    if (a) a.gain.gain.setTargetAtTime(listen && mode === "demo" ? 0.9 : 0, a.ctx.currentTime, 0.02);
    eng.current!.listen = listen;
  }, [listen, mode]);

  // ---------- hop processing ----------
  const scoreEvent = (e: Engine, d: DetectedEvent, which: "sp" | "nv") => {
    const counts = which === "sp" ? e.spCounts : e.nvCounts;
    counts.total++;
    counts[d.cls]++;
    let fp = false;
    if (e.mode === "demo") {
      // live scoring against ground truth: match if reported within [-0.1, +0.6] s of an unmatched GT onset
      let best = -1, bestDt = Infinity;
      e.scene.truth.forEach((g, i) => {
        if (e.matchedGt.has(i * 2 + (which === "sp" ? 0 : 1))) return;
        const dt = d.onsetTime - g.time;
        if (dt >= -0.1 && dt <= 0.6 && Math.abs(dt) < Math.abs(bestDt)) { best = i; bestDt = dt; }
      });
      if (best >= 0) { e.matchedGt.add(best * 2 + (which === "sp" ? 0 : 1)); counts.tp++; }
      else { fp = true; counts.fp++; }
    }
    const m: Marker = { time: d.onsetTime, cls: d.cls, double: d.double, fp };
    (which === "sp" ? e.spMarkers : e.nvMarkers).push(m);
    const log = which === "sp" ? e.spLog : e.nvLog;
    log.unshift({ ...d, id: e.logId++, scene: e.mode === "demo" ? e.scene.def.name : "Live microphone", ...(fp ? { fp: true } : {}) } as LogEntry);
    if (log.length > 40) log.pop();
  };

  const processHop = (e: Engine, hopData: Float32Array, hopIdx: number) => {
    const nv = e.naive.processHop(hopData);
    const sp = e.sp.processHop(hopData);
    e.nvLat = emaT(e.nvLat, nv.timings);
    e.spLat = emaT(e.spLat, sp.timings);
    e.features = sp.features;
    e.sirenActive = sp.activeSiren;
    e.fluxHist.push(sp.features.flux);
    if (e.fluxHist.length > SPEC_COLS) e.fluxHist.shift();
    e.spec.push(sp.spectrum);
    if (e.spec.length > SPEC_COLS) e.spec.shift();
    e.wave.copyWithin(0, HOP);
    e.wave.set(hopData, WAVE_SAMPLES - HOP);
    for (const d of nv.events) scoreEvent(e, d, "nv");
    for (const d of sp.events) scoreEvent(e, d, "sp");
    if (e.mode === "demo") {
      for (const g of e.scene.truth) {
        const gh = Math.round((g.time * SAMPLE_RATE) / HOP);
        if (gh === hopIdx) e.gtMarkers.push({ time: g.time, cls: g.cls });
      }
    }
    const horizon = (hopIdx * HOP) / SAMPLE_RATE - 6.5;
    e.spMarkers = e.spMarkers.filter((m) => m.time > horizon);
    e.nvMarkers = e.nvMarkers.filter((m) => m.time > horizon);
    e.gtMarkers = e.gtMarkers.filter((m) => m.time > horizon);
  };

  // ---------- main loop ----------
  useEffect(() => {
    let raf = 0;
    const hopDur = (HOP / SAMPLE_RATE) * 1000;
    const buf = new Float32Array(HOP);
    const tick = (tnow: number) => {
      const e = eng.current!;
      const dt = Math.min(100, tnow - e.lastT);
      e.lastT = tnow;
      let stepped = false;
      if (e.mode === "demo" && e.playing) {
        e.acc += dt;
        let guard = 0;
        const totalHops = Math.floor(e.scene.samples.length / HOP);
        while (e.acc >= hopDur && guard < 8) {
          e.acc -= hopDur; guard++;
          if (e.hop >= totalHops) {
            // end of scene: hold the final state (results stay visible) until Play / scene change
            e.playing = false;
            e.acc = 0;
            setPlaying(false);
            stopPlayback();
            break;
          }
          buf.set(e.scene.samples.subarray(e.hop * HOP, e.hop * HOP + HOP));
          processHop(e, buf, e.hop);
          e.hop++;
          e.fpsCount++;
          stepped = true;
        }
      } else if (e.mode === "mic") {
        while (e.micQueue.length) {
          const h = e.micQueue.shift()!;
          processHop(e, h, e.hop);
          e.hop++;
          e.fpsCount++;
          stepped = true;
        }
      }
      if (tnow - e.fpsTime >= 1000) {
        e.fps = (e.fpsCount * 1000) / (tnow - e.fpsTime);
        e.fpsCount = 0; e.fpsTime = tnow;
      }
      drawSpec(e);
      drawWave(e);
      if (stepped) force((x) => x + 1);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // auto-start demo playback (muted until listen)
  useEffect(() => {
    // no AudioContext until user gesture; playback clock is simulated by rAF
  }, []);

  const drawSpec = (e: Engine) => {
    const c = specRef.current; if (!c) return;
    const ctx = c.getContext("2d")!;
    const Wp = c.width, Hp = c.height;
    ctx.fillStyle = "#060a14"; ctx.fillRect(0, 0, Wp, Hp);
    const cols = e.spec.length;
    const cw = Wp / SPEC_COLS;
    const maxBin = 256; // 8 kHz
    const img = ctx.createImageData(Wp, Hp);
    for (let i = 0; i < cols; i++) {
      const col = e.spec[i];
      const x0 = Math.floor((SPEC_COLS - cols + i) * cw), x1 = Math.max(x0 + 1, Math.floor((SPEC_COLS - cols + i + 1) * cw));
      for (let y = 0; y < Hp; y++) {
        const bin = Math.floor(((Hp - 1 - y) / Hp) * maxBin);
        const m = col[bin] ?? 0;
        const db = 20 * Math.log10(m + 1e-7);
        const v = Math.max(0, Math.min(1, (db + 62) / 70));
        const [r, g, b] = colorMap(v);
        for (let x = x0; x < x1 && x < Wp; x++) {
          const o = (y * Wp + x) * 4;
          img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    // frequency grid
    ctx.font = "10px Inter, system-ui, sans-serif";
    ctx.fillStyle = "rgba(226,232,240,0.65)";
    ctx.strokeStyle = "rgba(148,163,184,0.18)";
    for (const hz of [1000, 2000, 3100, 3500, 5000, 7000]) {
      const y = Hp - (hz / 8000) * Hp;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(Wp, y); ctx.stroke();
      ctx.fillText(hz >= 1000 ? `${(hz / 1000).toFixed(1)}k` : String(hz), 4, y - 2);
    }
    const nowT = (e.hop * HOP) / SAMPLE_RATE;
    const xOf = (t: number) => Wp - ((nowT - t) / 6) * Wp;
    // ground truth markers (top ticks)
    for (const m of e.gtMarkers) {
      const x = xOf(m.time);
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(x - 1, 0, 2, 10);
      ctx.beginPath(); ctx.moveTo(x - 4, 10); ctx.lineTo(x + 4, 10); ctx.lineTo(x, 15); ctx.fill();
    }
    for (const m of e.spMarkers) {
      const x = xOf(m.time);
      ctx.strokeStyle = CLASS_COLOR[m.cls]; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, Hp); ctx.stroke();
      ctx.fillStyle = CLASS_COLOR[m.cls];
      const label = CLASS_LABEL[m.cls] + (m.double ? " ×2" : "");
      const w = ctx.measureText(label).width + 8;
      ctx.fillRect(Math.min(x + 2, Wp - w), Hp - 30, w, 14);
      ctx.fillStyle = "#04101c"; ctx.font = "bold 10px Inter, system-ui, sans-serif";
      ctx.fillText(label, Math.min(x + 6, Wp - w + 4), Hp - 19);
    }
    for (const m of e.nvMarkers) {
      const x = xOf(m.time);
      ctx.strokeStyle = "rgba(251,113,133,0.85)"; ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, Hp); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#fb7185";
      ctx.fillRect(x - 3, Hp - 8, 6, 6);
    }
  };

  const drawWave = (e: Engine) => {
    const c = waveRef.current; if (!c) return;
    const ctx = c.getContext("2d")!;
    const Wp = c.width, Hp = c.height;
    ctx.fillStyle = "#060a14"; ctx.fillRect(0, 0, Wp, Hp);
    const mid = Hp * 0.42;
    ctx.strokeStyle = "rgba(148,163,184,0.25)";
    ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(Wp, mid); ctx.stroke();
    const n = e.wave.length;
    const step = Math.max(1, Math.floor(n / Wp));
    ctx.strokeStyle = "#22d3ee"; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x < Wp; x++) {
      let mn = 1, mx = -1;
      for (let k = 0; k < step; k++) { const v = e.wave[x * step + k] ?? 0; if (v < mn) mn = v; if (v > mx) mx = v; }
      ctx.moveTo(x + 0.5, mid - mx * mid * 0.92);
      ctx.lineTo(x + 0.5, mid - mn * mid * 0.92);
    }
    ctx.stroke();
    // spectral flux trace along the bottom
    const top = Hp * 0.8;
    ctx.strokeStyle = "#fbbf24"; ctx.beginPath();
    const fh = e.fluxHist;
    let fmax = 1; for (const v of fh) fmax = Math.max(fmax, v);
    fh.forEach((v, i) => {
      const x = ((SPEC_COLS - fh.length + i) / SPEC_COLS) * Wp;
      const y = Hp - 4 - (v / fmax) * (Hp - top - 6);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = "rgba(251,191,36,0.9)"; ctx.font = "10px Inter, system-ui, sans-serif";
    ctx.fillText("spectral flux (onset function)", 6, top + 2);
    const nowT = (e.hop * HOP) / SAMPLE_RATE;
    const xOf = (t: number) => Wp - ((nowT - t) / 6) * Wp;
    for (const m of e.gtMarkers) { const x = xOf(m.time); ctx.fillStyle = "#f8fafc"; ctx.fillRect(x - 1, 0, 2, 8); }
    for (const m of e.spMarkers) { const x = xOf(m.time); ctx.strokeStyle = CLASS_COLOR[m.cls]; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, Hp * 0.78); ctx.stroke(); }
    for (const m of e.nvMarkers) { const x = xOf(m.time); ctx.fillStyle = "#fb7185"; ctx.fillRect(x - 3, Hp * 0.78 - 6, 6, 6); }
  };

  // ---------- controls ----------
  const selectScene = (id: string) => {
    setSceneId(id);
    const e = eng.current!;
    resetEngine(freshScene(id));
    if (audioRef.current?.src) startPlayback(0);
    setPlaying(true); e.playing = true;
  };

  const togglePlay = () => {
    const e = eng.current!;
    const next = !playing;
    const totalHops = Math.floor(e.scene.samples.length / HOP);
    if (next && e.hop >= totalHops) resetEngine(e.scene); // replay from the start
    setPlaying(next); e.playing = next;
    if (audioRef.current?.src || listen) {
      if (!next) stopPlayback(); else startPlayback(e.hop);
    }
  };

  const toggleListen = () => {
    const next = !listen;
    setListen(next);
    const a = ensureAudio();
    void a.ctx.resume();
    if (next && playing && mode === "demo") startPlayback(eng.current!.hop);
    if (!next) stopPlayback();
  };

  const stopMic = () => {
    const m = micRef.current;
    if (m) { m.node.disconnect(); m.stream.getTracks().forEach((t) => t.stop()); void m.ctx.close(); micRef.current = null; }
  };

  const startMic = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("no mediaDevices");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const ctx = new AudioContext();
      const srcNode = ctx.createMediaStreamSource(stream);
      const node = ctx.createScriptProcessor(4096, 1, 1);
      const ratio = ctx.sampleRate / SAMPLE_RATE;
      let pending: number[] = [];
      let pos = 0; // fractional read position in the incoming buffer (resample to 16 kHz by linear interpolation)
      let hopBuf: number[] = [];
      node.onaudioprocess = (ev) => {
        const inp = ev.inputBuffer.getChannelData(0);
        const all = pending.concat(Array.from(inp));
        while (pos + 1 < all.length) {
          const i = Math.floor(pos), fr = pos - i;
          const v = all[i] * (1 - fr) + all[i + 1] * fr;
          hopBuf.push(v);
          if (hopBuf.length === HOP) { eng.current!.micQueue.push(Float32Array.from(hopBuf)); hopBuf = []; }
          pos += ratio;
        }
        const consumed = Math.floor(pos);
        pending = all.slice(consumed);
        pos -= consumed;
      };
      srcNode.connect(node);
      const mute = ctx.createGain(); mute.gain.value = 0;
      node.connect(mute); mute.connect(ctx.destination);
      micRef.current = { stream, ctx, node };
      const e = eng.current!;
      stopPlayback();
      e.mode = "mic"; e.micQueue = [];
      resetEngine(e.scene);
      setMode("mic"); setMicMsg(`Live microphone · ${ctx.sampleRate} Hz → 16 kHz · no ground truth`);
    } catch {
      stopMic();
      setMicMsg("Microphone unavailable or permission denied — staying in Demo Mode");
    }
  };

  const backToDemo = () => {
    stopMic();
    const e = eng.current!;
    e.mode = "demo";
    resetEngine(freshScene(sceneId));
    setMode("demo"); setMicMsg("");
  };

  useEffect(() => () => { stopMic(); stopPlayback(); }, []);

  const e = eng.current!;
  const sc = SCENES.find((s) => s.id === sceneId)!;
  const f = e.features;
  const demo = mode === "demo";
  const spMs = e.spLat.total, nvMs = e.nvLat.total;
  const rtf = spMs / 16;
  const fmtMs = (v: number) => v.toFixed(3);
  const gtTotal = demo ? e.scene.truth.length : 0;
  const pct = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(0) + "%" : "—");

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <div className="logo">SP</div>
          <div>
            <h1>SoundPulse <span>AI</span></h1>
            <div className="sub">Real-time Voice AI acoustic anomaly &amp; clap/event detector · 4-stage 512-pt FFT pipeline in pure TypeScript</div>
          </div>
        </div>
        <div className="badges">
          <span className="badge"><b>100%</b> client-side</span>
          <span className="badge"><b>Zero</b> API keys</span>
          <span className="badge">16 kHz · FFT <b>512</b> · hop <b>16 ms</b></span>
          <span className="badge">Mode: <b>{demo ? "Demo (synthetic scenes)" : "Live Microphone"}</b></span>
        </div>
      </header>

      <div className="controls">
        <button className={demo ? "active" : ""} onClick={backToDemo} data-testid="mode-demo">Demo Mode</button>
        <button className={!demo ? "active" : ""} onClick={startMic} data-testid="mode-mic">🎙 Live Microphone</button>
        <span className="sep" />
        {SCENES.map((s) => (
          <button key={s.id} className={`scene ${demo && s.id === sceneId ? "active" : ""}`} disabled={!demo} onClick={() => selectScene(s.id)} data-testid={`scene-${s.id}`}>
            {s.name}
          </button>
        ))}
        <span className="sep" />
        <button onClick={togglePlay} disabled={!demo} data-testid="play">{playing ? "❚❚ Pause" : "▶ Play"}</button>
        <button className={listen ? "active" : ""} onClick={toggleListen} disabled={!demo} data-testid="listen">{listen ? "🔊 Listening" : "🔈 Listen: off"}</button>
        <span className="desc">{micMsg || (demo ? sc.description : "")}</span>
      </div>

      <div className="main">
        <div className="card viz">
          <div className="cardhead">
            <h2>Live spectrogram <span className="tag">· 0–8 kHz · last 6 s</span></h2>
            <div className="legend">
              <span><i className="gt" /> ground truth</span>
              {EVENT_CLASSES.map((c) => <span key={c}><i style={{ background: CLASS_COLOR[c] }} /> {CLASS_LABEL[c]}</span>)}
              <span><i className="nv" /> Naive RMS trigger</span>
            </div>
          </div>
          <canvas ref={specRef} width={1000} height={230} className="spec" data-testid="spectrogram" />
          <canvas ref={waveRef} width={1000} height={96} className="wave" data-testid="waveform" />
          <div className="feats" data-testid="features">
            <div><span>RMS</span><b>{f ? f.rmsDb.toFixed(1) : "—"} dB</b></div>
            <div><span>Spectral flux</span><b>{f ? f.flux.toFixed(2) : "—"}</b></div>
            <div><span>Centroid</span><b>{f ? f.centroid.toFixed(0) : "—"} Hz</b></div>
            <div><span>Flatness</span><b>{f ? f.flatness.toFixed(3) : "—"}</b></div>
            <div><span>HF ratio ≥3.5k</span><b>{f ? f.hfRatio.toFixed(2) : "—"}</b></div>
            <div><span>ZCR</span><b>{f ? f.zcr.toFixed(2) : "—"}</b></div>
            <div><span>Crest</span><b>{f ? f.crest.toFixed(2) : "—"}</b></div>
            <div><span>Periodicity</span><b>{f ? f.periodicity.toFixed(2) : "—"}</b></div>
            <div><span>Siren state</span><b className={e.sirenActive ? "warn" : ""}>{e.sirenActive ? "ACTIVE" : "idle"}</b></div>
          </div>
        </div>

        <div className="card hud" data-testid="telemetry">
          <div className="cardhead"><h2>Live telemetry</h2><span className="tag">t = {((e.hop * HOP) / SAMPLE_RATE).toFixed(2)} s</span></div>
          <div className="hudgrid">
            <div className="stat"><div className="k">Frame latency</div><div className="v">{fmtMs(spMs)} <small>ms/hop</small></div></div>
            <div className="stat"><div className="k">RTF</div><div className="v">{rtf.toFixed(4)} <small>×16 ms</small></div></div>
            <div className="stat"><div className="k">Hops / s</div><div className="v">{e.fps.toFixed(1)}</div></div>
            <div className="stat"><div className="k">Naive latency</div><div className="v">{fmtMs(nvMs)} <small>ms</small></div></div>
          </div>
          <div className="stages">
            {[
              ["S1", "Pre-emphasis + spectral-flux onset", e.spLat.stage1],
              ["S2", "Multi-band spectral & temporal features", e.spLat.stage2],
              ["S3", "Multi-class scorer + hysteresis", e.spLat.stage3],
              ["S4", "Refractory debounce + false-alarm gate", e.spLat.stage4],
            ].map(([n, t, v]) => (
              <div className="stage" key={n as string}>
                <div className="sn">{n}</div>
                <div className="st">{t}</div>
                <div className="sl">{fmtMs(v as number)} ms</div>
                <div className="bar"><i style={{ width: `${Math.min(100, ((v as number) / Math.max(1e-6, spMs)) * 100)}%` }} /></div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="bottom">
        <div className="card naive">
          <div className="cardhead"><h2>Naive RMS amplitude threshold</h2><span className="tag">−26 dBFS rising edge · 192 ms refractory</span></div>
          <Compare counts={e.nvCounts} gt={gtTotal} demo={demo} pct={pct} />
          <div className="clsrow">{EVENT_CLASSES.map((c) => <span key={c}><i style={{ background: CLASS_COLOR[c] }} />{CLASS_LABEL[c]} <b>{e.nvCounts[c]}</b></span>)}</div>
        </div>
        <div className="card zp">
          <div className="cardhead"><h2>SoundPulse AI · 4-stage detector</h2><span className="tag">flux onset + features + hysteresis + gate</span></div>
          <Compare counts={e.spCounts} gt={gtTotal} demo={demo} pct={pct} />
          <div className="clsrow">{EVENT_CLASSES.map((c) => <span key={c}><i style={{ background: CLASS_COLOR[c] }} />{CLASS_LABEL[c]} <b>{e.spCounts[c]}</b></span>)}</div>
        </div>
        <div className="card log">
          <div className="cardhead"><h2>Live detected event log</h2><span className="tag">newest first</span></div>
          <div className="loglist" data-testid="event-log">
            {e.spLog.length === 0 && e.nvLog.length === 0 && <div className="empty">No events yet…</div>}
            {[...e.spLog.map((l) => ({ ...l, who: "SP" })), ...e.nvLog.map((l) => ({ ...l, who: "Naive" }))]
              .sort((a, b) => b.id - a.id).slice(0, 9)
              .map((l) => (
                <div className="logrow" key={`${l.who}-${l.id}`}>
                  <span className={`who ${l.who === "SP" ? "sp" : "nv"}`}>{l.who}</span>
                  <span className="lt">{l.time.toFixed(2)}s</span>
                  <span className="lc" style={{ color: CLASS_COLOR[l.cls] }}>{CLASS_LABEL[l.cls]}{l.double ? " · double-clap" : ""}</span>
                  {demo && <span className={`verd ${(l as LogEntry & { fp?: boolean }).fp ? "bad" : "good"}`}>{(l as LogEntry & { fp?: boolean }).fp ? "false alarm" : "✓ matched"}</span>}
                </div>
              ))}
          </div>
        </div>
      </div>

      <footer>
        <span>Built by Hafiz Haider Ali · Hafiz-builds-ai · synthetic scenes are deterministic (seeded PRNG) with ground-truth event onsets</span>
        <span>Scene length {SCENE_SECONDS}s · analysis window {FFT_SIZE} samples</span>
      </footer>
    </div>
  );
}

function Compare({ counts, gt, demo, pct }: { counts: Counts; gt: number; demo: boolean; pct: (a: number, b: number) => string }) {
  const precision = counts.total ? counts.tp / counts.total : 1;
  return (
    <div className="counts">
      <div className="stat"><div className="k">Detections</div><div className="v">{counts.total}</div></div>
      <div className="stat"><div className="k">GT events</div><div className="v">{demo ? gt : "—"}</div></div>
      <div className="stat"><div className="k">Matched (TP)</div><div className="v good">{demo ? counts.tp : "—"}</div></div>
      <div className="stat"><div className="k">False alarms</div><div className="v bad">{demo ? counts.fp : "—"}</div></div>
      <div className="stat"><div className="k">Precision</div><div className="v">{demo ? pct(Math.round(precision * 1000), 1000) : "—"}</div></div>
    </div>
  );
}
