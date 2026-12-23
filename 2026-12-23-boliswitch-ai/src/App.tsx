import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  runPipeline,
  evaluateVadFrame,
  type PipelineResult,
  type LidTag,
  type Intent,
} from "./engine/boliswitch";
import { CORPUS, DEMO_COMMANDS } from "./engine/corpus";

const TAG_COLORS: Record<LidTag, string> = { EN: "#38bdf8", UR: "#f59e0b", NUM: "#a78bfa", ENT: "#34d399" };

const INTENT_LABEL: Record<Intent, string> = {
  schedule_meeting: "📅 schedule_meeting",
  devops_ticket: "🛠️ devops_ticket",
  invoice_status: "🧾 invoice_status",
  smart_home: "💡 smart_home",
  flight_status: "✈️ flight_status",
  out_of_domain: "💬 out_of_domain",
};

const PRESETS = [
  "Kal 5 baje Ahmed ke sath meeting set karo",
  "btti bnd krdo",
  "inv 2201 ka status btao",
  "Kamre ki light band kar do",
  "PA-210 ki flight ka status dkhao",
  "Meri light si tabiyat kharab hai aaj",
  "Turn off the bedroom light",
  "BUG-77 ko Ali ko assign krdo",
];

type Mode = "demo" | "mic" | "sandbox";

/** Deterministic pseudo-speech envelope for the demo waveform. */
function demoSample(t: number, speaking: boolean): number {
  if (!speaking) return (Math.random() - 0.5) * 0.02;
  const env = 0.45 + 0.35 * Math.sin(t * 2.1) ** 2 + 0.2 * Math.sin(t * 5.3 + 1) ** 2;
  const voiced =
    Math.sin(2 * Math.PI * 160 * t) * 0.12 +
    Math.sin(2 * Math.PI * 480 * t) * 0.5 +
    Math.sin(2 * Math.PI * 1100 * t) * 0.3 +
    Math.sin(2 * Math.PI * 2300 * t) * 0.14;
  return env * (voiced * 0.6 + (Math.random() - 0.5) * 0.15);
}

export default function App() {
  const [mode, setMode] = useState<Mode>("demo");
  const [demoIdx, setDemoIdx] = useState(0);
  const [typed, setTyped] = useState("");
  const [utterance, setUtterance] = useState(DEMO_COMMANDS[0]);
  const [sandboxText, setSandboxText] = useState(PRESETS[1]);
  const [latencyMs, setLatencyMs] = useState(0);
  const [vad, setVad] = useState({ hz: 0, dbfs: -90, ratio: 0, zcr: 0, speech: false, level: 0 });
  const [micStatus, setMicStatus] = useState<string>("");
  const [micTranscript, setMicTranscript] = useState("");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<{ ctx: AudioContext; analyser: AnalyserNode; stream?: MediaStream } | null>(null);
  const demoPhase = useRef({ start: performance.now(), speaking: true });

  const result: PipelineResult = useMemo(() => {
    for (let i = 0; i < 20; i++) runPipeline(utterance); // warm-up (JIT) before timing
    const t0 = performance.now();
    let r = runPipeline(utterance);
    for (let i = 0; i < 1999; i++) r = runPipeline(utterance);
    const avg = (performance.now() - t0) / 2000;
    setLatencyMs(avg);
    return r;

  }, [utterance]);

  // ---------- Demo Mode: typewriter cycling through 6 bilingual commands ----------
  useEffect(() => {
    if (mode !== "demo") return;
    const full = DEMO_COMMANDS[demoIdx];
    setUtterance(full);
    setTyped("");
    demoPhase.current = { start: performance.now(), speaking: true };
    let i = 0;
    const typer = window.setInterval(() => {
      i++;
      setTyped(full.slice(0, i));
      if (i >= full.length) {
        window.clearInterval(typer);
        demoPhase.current.speaking = false;
      }
    }, 45);
    const next = window.setTimeout(() => setDemoIdx((d) => (d + 1) % DEMO_COMMANDS.length), 6500);
    return () => {
      window.clearInterval(typer);
      window.clearTimeout(next);
    };
  }, [mode, demoIdx]);

  // ---------- audio: demo oscillator graph or mic ----------
  const stopAudio = useCallback(() => {
    const a = audioRef.current;
    if (a) {
      a.stream?.getTracks().forEach((t) => t.stop());
      void a.ctx.close();
      audioRef.current = null;
    }
  }, []);

  const startMic = useCallback(async () => {
    stopAudio();
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicStatus("Microphone capture (getUserMedia) is not available in this browser. Demo Mode and the Sandbox still run fully client-side.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      ctx.createMediaStreamSource(stream).connect(analyser);
      audioRef.current = { ctx, analyser, stream };
      const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SR) {
        setMicStatus("Mic waveform live. Web Speech API (SpeechRecognition) is not supported here — type the transcript in the Sandbox.");
        return;
      }
      const rec = new SR();
      rec.lang = "en-PK";
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (e: any) => {
        const txt = Array.from(e.results).map((r: any) => r[0].transcript).join(" ");
        setMicTranscript(txt);
        setUtterance(txt);
      };
      rec.onerror = (e: any) => setMicStatus("Speech recognition error: " + e.error);
      rec.start();
      setMicStatus("Listening… speak an Urdu-English command.");
    } catch (err: any) {
      setMicStatus("Microphone unavailable or permission denied (" + (err?.name ?? "error") + "). Demo Mode and the Sandbox still work.");
    }
  }, [stopAudio]);

  useEffect(() => {
    if (mode === "mic") void startMic();
    else {
      stopAudio();
    }
    return stopAudio;
  }, [mode, startMic, stopAudio]);

  // ---------- 60 Hz render loop: waveform + Stage-1 VAD ----------
  useEffect(() => {
    let raf = 0;
    let frames = 0;
        let windowStart = Date.now();
    let lastUi = 0;
    let measuredHz = 0;
    let last = 0;
    const wave = new Float32Array(2048);
    const freq = new Float32Array(1024);
    const history: number[] = [];
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < 1000 / 60 - 1) return;
      last = now;
      const a = audioRef.current;
      const sr = a?.ctx.sampleRate ?? 48000;
      if (mode === "mic" && a) {
        a.analyser.getFloatTimeDomainData(wave);
        a.analyser.getFloatFrequencyData(freq);
      } else {
        const t = (now - demoPhase.current.start) / 1000;
        const speaking = mode === "demo" ? demoPhase.current.speaking || Math.sin(t * 1.3) > -0.6 : true;
        for (let i = 0; i < wave.length; i++) wave[i] = demoSample(t + i / sr, speaking);
        // crude spectrum proxy from the synthesized samples via the analyser if running, else compute band energy directly
        if (a && a.ctx.state === "running") {
          a.analyser.getFloatFrequencyData(freq);
        }
        // synthesize a spectrum consistent with the waveform: speech band dominant when speaking
        for (let k = 0; k < freq.length; k++) {
          const f = (k * sr) / 2 / freq.length;
          const inBand = f >= 300 && f <= 3400;
          freq[k] = speaking ? (inBand ? -35 - (f / 3400) * 20 : -85) : -95;
        }
      }
      const v = evaluateVadFrame(wave, sr);
      frames++;
      let level = 0;
      for (let i = 0; i < wave.length; i += 4) level = Math.max(level, Math.abs(wave[i]));
      history.push(level);
      if (history.length > 240) history.shift();
      if (Date.now() - windowStart >= 250) {
        measuredHz = Math.round((frames * 1000) / (Date.now() - windowStart));
        frames = 0;
        windowStart = Date.now();
      }
      if (now - lastUi >= 100) {
        lastUi = now;
        setVad({ hz: measuredHz, dbfs: v.dbfs, ratio: v.speechBandRatio, zcr: v.zcr, speech: v.speech, level });
      }
      const c = canvasRef.current;
      if (c) {
        const g = c.getContext("2d")!;
        const W = c.width, H = c.height;
        g.fillStyle = "#0b1220";
        g.fillRect(0, 0, W, H);
        g.strokeStyle = "#1e293b";
        g.beginPath();
        g.moveTo(0, H / 2);
        g.lineTo(W, H / 2);
        g.stroke();
        g.lineWidth = 2;
        g.strokeStyle = v.speech ? "#22d3ee" : "#475569";
        g.beginPath();
        for (let i = 0; i < wave.length; i++) {
          const x = (i / (wave.length - 1)) * W;
          const y = H / 2 - wave[i] * (H / 2 - 6);
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [mode]);

  const gold = CORPUS.find((c) => c.text === utterance);
  const boliOk = gold ? gold.intent === result.boli.intent : undefined;
  const naiveOk = gold ? gold.intent === result.naive.intent : undefined;
  const agree = result.boli.intent === result.naive.intent;
  const displayText = mode === "demo" ? typed : utterance;
  const changed = result.normalized.filter((t) => t.raw !== t.norm);

  const verdict = (name: string, res: PipelineResult["boli"], ok: boolean | undefined, accent: string) => (
    <div className="verdict" style={{ borderColor: accent }}>
      <div className="vhead">
        <span style={{ color: accent }}>{name}</span>
        {ok !== undefined && <span className={"pill " + (ok ? "ok" : "bad")}>{ok ? "✓ matches ground truth" : "✗ wrong intent"}</span>}
      </div>
      <div className="intent">{INTENT_LABEL[res.intent]}</div>
      <pre className="slots">{JSON.stringify({ intent: res.intent, slots: res.slots }, null, 2)}</pre>
    </div>
  );

  return (
    <div className="app">
      <header>
        <div>
          <h1>
            <span className="logo">🎙️</span> BoliSwitch <span className="ai">AI</span>
          </h1>
          <p className="sub">Real-Time Urdu-English Code-Switched Voice Command &amp; Intent Router <span className="muted">(Zero API Keys • 100% Client-Side)</span></p>
        </div>
        <div className="badges">
          <span className="badge">Zero API Keys</span>
          <span className="badge">100% Client-Side</span>
          <span className="badge">4-Stage Pipeline</span>
        </div>
      </header>

      <section className="telemetry">
        <div className="tile"><span>Live VAD Rate</span><b>{vad.hz} Hz</b><small>{vad.speech ? "speech frame" : "non-speech"}</small></div>
        <div className="tile"><span>Routing Latency</span><b>{(latencyMs * 1000).toFixed(1)} µs</b><small>stages 2–4 · mean of 2,000 runs</small></div>
        <div className="tile"><span>Code-Mixing Index</span><b>{result.cmi.toFixed(1)}%</b><small>Gambäck–Das CMI</small></div>
        <div className="tile"><span>BoliSwitch vs Naive EN</span><b className={agree ? "ok" : "warn"}>{agree ? "AGREE" : "DISAGREE"}</b><small>{result.boli.intent} vs {result.naive.intent}</small></div>
        <div className="tile"><span>Speech Band Ratio</span><b>{(vad.ratio * 100).toFixed(1)}%</b><small>300–3400 Hz · {vad.dbfs.toFixed(1)} dBFS · ZCR {vad.zcr.toFixed(3)}</small></div>
      </section>

      <nav className="modes">
        <button className={mode === "demo" ? "active" : ""} onClick={() => { setMode("demo"); setDemoIdx(0); }}>▶ 1-Click Demo Mode</button>
        <button className={mode === "mic" ? "active" : ""} onClick={() => setMode("mic")}>🎤 Live Mic Mode</button>
        <button className={mode === "sandbox" ? "active" : ""} onClick={() => { setMode("sandbox"); setUtterance(sandboxText); }}>⌨️ Custom Utterance Sandbox</button>
        {mode === "demo" && (
          <div className="dots">
            {DEMO_COMMANDS.map((_, i) => (
              <span key={i} className={"dot" + (i === demoIdx ? " on" : "")} onClick={() => setDemoIdx(i)} />
            ))}
            <small>Demo {demoIdx + 1}/{DEMO_COMMANDS.length}</small>
          </div>
        )}
      </nav>

      <main>
        <section className="left">
          <div className="card">
            <div className="cardhead"><h2>Stage 1 · Acoustic VAD &amp; Speech Cadence</h2><span className={"pill " + (vad.speech ? "ok" : "")}>{vad.speech ? "SPEECH" : "SILENCE / NOISE"}</span></div>
            <canvas ref={canvasRef} width={640} height={120} className="wave" />
            <div className="vadbar"><div style={{ width: Math.min(100, vad.level * 140) + "%", background: vad.speech ? "linear-gradient(90deg,#22d3ee,#34d399)" : "#475569" }} /></div>
            <div className="vadmeta">Web Audio API · 60 Hz render loop · 300–3400 Hz energy ratio + ZCR + dBFS gate</div>
            {mode === "mic" && <div className="note">{micStatus}{micTranscript && <div>Transcript: “{micTranscript}”</div>}</div>}
          </div>

          <div className="card">
            <div className="cardhead"><h2>Transcript → Stage 2 Normalize → Stage 3 Token LID</h2></div>
            <div className="utter">“{displayText}<span className="cursor">{mode === "demo" && typed.length < utterance.length ? "▌" : ""}</span>”</div>
            <div className="chips">
              {result.tagged.map((t, i) => (
                <span key={i} className="chip" style={{ borderColor: TAG_COLORS[t.tag] }}>
                  <span className="tok">{t.norm}</span>
                  <span className="tag" style={{ background: TAG_COLORS[t.tag] }}>{t.tag}</span>
                  {t.raw !== t.norm && <span className="raw">{t.raw}</span>}
                </span>
              ))}
            </div>
            <div className="legend">
              {(["EN", "UR", "NUM", "ENT"] as LidTag[]).map((t) => (
                <span key={t}><i style={{ background: TAG_COLORS[t] }} />{t}</span>
              ))}
              <span className="muted">· small grey text = original drifted spelling</span>
            </div>
            <div className="normline">
              <b>Normalized ({changed.length} drift fix{changed.length === 1 ? "" : "es"}):</b>{" "}
              {result.normalized.map((t) => t.norm).join(" ")}
              {changed.length > 0 && <span className="muted"> — {changed.map((t) => t.raw + "→" + t.norm + " (" + t.method + ")").join(", ")}</span>}
            </div>
          </div>

          {mode === "sandbox" && (
            <div className="card">
              <div className="cardhead"><h2>Custom Utterance Sandbox</h2></div>
              <div className="row">
                <input value={sandboxText} onChange={(e) => { setSandboxText(e.target.value); setUtterance(e.target.value || " "); }} placeholder="Type Roman-Urdu / English command…" />
              </div>
              <div className="presets">
                {PRESETS.map((p) => (
                  <button key={p} onClick={() => { setSandboxText(p); setUtterance(p); }}>{p}</button>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="right">
          <div className="card">
            <div className="cardhead"><h2>Stage 4 · Side-by-Side Intent &amp; Slot Verdict</h2>{gold && <span className="pill">gold: {gold.intent}</span>}</div>
            <div className="verdicts">
              {verdict("Naive English-Only Baseline", result.naive, naiveOk, "#f87171")}
              {verdict("BoliSwitch AI (Bilingual)", result.boli, boliOk, "#34d399")}
            </div>
            <div className="reason">BoliSwitch decision: {result.boli.reason}</div>
          </div>
          <div className="card">
            <div className="cardhead"><h2>Pipeline</h2></div>
            <ol className="stages">
              <li><b>VAD</b> 300–3400 Hz ratio, ZCR, dBFS per audio frame</li>
              <li><b>Normalize</b> Roman-Urdu variant table + phonetic key + edit-distance fallback</li>
              <li><b>LID + CMI</b> token tags EN / UR / NUM / ENT, Gambäck–Das code-mixing index</li>
              <li><b>Route</b> 6 intents, slots: time, person, id, value, device, action, flight</li>
            </ol>
            <div className="muted small">Benchmarked on {CORPUS.length} labelled utterances (see benchmark-results.json in the repo).</div>
          </div>
        </section>
      </main>
      <footer>Built by Hafiz Haider Ali · Hafiz-builds-ai · github.com/Haider7800/ai-research-lab</footer>
    </div>
  );
}
