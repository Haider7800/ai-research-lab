import "./styles.css";
import { analyzeLandmarks, isDistracted, smoothPose, stateLabel } from "./cv/analyze";
import { DemoFeed } from "./cv/demoFeed";
import { loadFaceLandmarker, resultLandmarks, resultMatrix, type LandmarkerHandle } from "./cv/landmarker";
import { drawOverlay, resizeOverlay } from "./cv/overlay";
import { SessionMeter, Telemetry, Timeline, drawSparkline, formatClock, formatMs } from "./telemetry";
import type { AppMode, DemoState, FocusState, FrameAnalysis, HeadPose, PersonaId, RoastEvent } from "./types";
import { PERSONAS, kindFromState, nextRoast, personaById } from "./voice/roasts";
import { VoiceEngine } from "./voice/speech";

const FRAME_W = 640;
const FRAME_H = 480;

const els = {
  webcamBtn: must("#webcam-btn", HTMLButtonElement),
  demoBtn: must("#demo-btn", HTMLButtonElement),
  muteBtn: must("#mute-btn", HTMLButtonElement),
  scorecardBtn: must("#scorecard-btn", HTMLButtonElement),
  personaGroup: must("#persona-group", HTMLDivElement),
  grace: must("#grace", HTMLInputElement),
  graceValue: must("#grace-value", HTMLSpanElement),
  video: must("#webcam", HTMLVideoElement),
  feed: must("#feed", HTMLCanvasElement),
  overlay: must("#overlay", HTMLCanvasElement),
  spark: must("#spark", HTMLCanvasElement),
  latencySpark: must("#latency-spark", HTMLCanvasElement),
  startGate: must("#start-gate", HTMLDivElement),
  statusLine: must("#status-line", HTMLParagraphElement),
  pipeline: must("#pipeline", HTMLSpanElement),
  fps: must("#fps", HTMLElement),
  latency: must("#latency", HTMLElement),
  latencyAvg: must("#latency-avg", HTMLElement),
  latencyP95: must("#latency-p95", HTMLElement),
  focusBadge: must("#focus-badge", HTMLElement),
  focusScore: must("#focus-score", HTMLElement),
  distractions: must("#distractions", HTMLElement),
  streak: must("#streak", HTMLElement),
  yaw: must("#yaw", HTMLElement),
  pitch: must("#pitch", HTMLElement),
  roll: must("#roll", HTMLElement),
  alert: must("#alert-banner", HTMLDivElement),
  alertText: must("#alert-text", HTMLParagraphElement),
  feedList: must("#roast-feed", HTMLOListElement),
  demoControls: must("#demo-controls", HTMLDivElement),
  autoCycle: must("#auto-cycle", HTMLInputElement),
  scorecard: must("#scorecard", HTMLDialogElement),
  scoreFocus: must("#score-focus", HTMLElement),
  scoreDistractions: must("#score-distractions", HTMLElement),
  scoreFps: must("#score-fps", HTMLElement),
  scoreLatency: must("#score-latency", HTMLElement),
  scoreP95: must("#score-p95", HTMLElement),
  scoreDuration: must("#score-duration", HTMLElement),
  scoreStreak: must("#score-streak", HTMLElement),
  closeScorecard: must("#close-scorecard", HTMLButtonElement),
};

const demo = new DemoFeed(els.feed);
const telemetry = new Telemetry();
const session = new SessionMeter();
const focusTimeline = new Timeline();
const latencyTimeline = new Timeline();
const voice = new VoiceEngine();

let mode: AppMode = "idle";
let landmarker: LandmarkerHandle | null = null;
let landmarkerError: string | null = null;
let persona: PersonaId = "tech-lead";
let graceMs = 2500;
let running = false;
let lastMpTimestamp = 0;
let smoothedPose: HeadPose | null = null;
let stableState: FocusState = "idle";
let pendingState: FocusState = "idle";
let pendingSince = 0;
let roastCount = 0;
let alertUntil = 0;
let mediaStream: MediaStream | null = null;

function must<T extends Element>(selector: string, ctor: { new (): T }): T {
  const node = document.querySelector(selector);
  if (!(node instanceof ctor)) throw new Error(`Missing ${selector}`);
  return node;
}

function renderPersonas(): void {
  els.personaGroup.replaceChildren();
  for (const item of PERSONAS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "persona";
    button.dataset.persona = item.id;
    button.setAttribute("aria-pressed", String(item.id === persona));
    button.innerHTML = `<strong>${item.name}</strong><span>${item.blurb}</span>`;
    button.addEventListener("click", () => {
      persona = item.id;
      renderPersonas();
    });
    els.personaGroup.append(button);
  }
}

function setModeUi(): void {
  document.body.dataset.mode = mode;
  els.demoControls.hidden = mode !== "demo";
  els.video.hidden = mode !== "webcam";
  els.feed.hidden = mode !== "demo";
  els.startGate.hidden = mode !== "idle";
  els.webcamBtn.classList.toggle("active", mode === "webcam");
  els.demoBtn.classList.toggle("active", mode === "demo");
}

function setPipeline(text: string): void {
  els.pipeline.textContent = text;
}

function refreshPipeline(): void {
  if (mode === "demo") {
    setPipeline(landmarker ? `${landmarker.backend} · demo feed` : "Demo feed · pose landmarks");
    return;
  }
  if (landmarker) {
    setPipeline(landmarker.backend);
    return;
  }
  if (landmarkerError) {
    setPipeline("CV fallback · simulator / geometry");
    return;
  }
  setPipeline("FaceLandmarker idle");
}

async function ensureLandmarker(): Promise<void> {
  if (landmarker || landmarkerError) return;
  setPipeline("Loading FaceLandmarker…");
  try {
    landmarker = await loadFaceLandmarker();
    refreshPipeline();
  } catch (error) {
    landmarkerError = error instanceof Error ? error.message : "FaceLandmarker failed to load";
    refreshPipeline();
  }
}

function stopWebcam(): void {
  mediaStream?.getTracks().forEach((track) => track.stop());
  mediaStream = null;
  els.video.srcObject = null;
}

async function startWebcam(): Promise<void> {
  voice.unlock();
  await ensureLandmarker();
  stopWebcam();
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
    });
  } catch {
    els.statusLine.textContent = "Camera unavailable. Use 1-Click Demo Mode to continue.";
    startDemo();
    return;
  }
  els.video.srcObject = mediaStream;
  await els.video.play();
  mode = "webcam";
  beginSession("Live webcam tracking");
  refreshPipeline();
}

function startDemo(): void {
  voice.unlock();
  stopWebcam();
  mode = "demo";
  demo.setAutoCycle(els.autoCycle.checked, performance.now());
  demo.setState("focused", performance.now());
  beginSession("Demo Mode · simulated webcam");
  refreshPipeline();
  void ensureLandmarker();
}

function beginSession(status: string): void {
  const now = performance.now();
  telemetry.reset(now);
  session.start(now);
  focusTimeline.reset();
  latencyTimeline.reset();
  smoothedPose = null;
  stableState = "idle";
  pendingState = "idle";
  roastCount = 0;
  els.feedList.replaceChildren();
  els.alert.hidden = true;
  els.statusLine.textContent = status;
  running = true;
  setModeUi();
}

function nextTimestamp(now: number): number {
  const ts = Math.max(now, lastMpTimestamp + 1);
  lastMpTimestamp = ts;
  return ts;
}

function detectWebcam(now: number): FrameAnalysis {
  if (!landmarker || els.video.readyState < 2) {
    return {
      state: "absent",
      facePresent: false,
      pose: null,
      landmarks: [],
      box: null,
      source: landmarker ? "mediapipe" : "none",
    };
  }
  const result = landmarker.detect(els.video, nextTimestamp(now));
  const landmarks = resultLandmarks(result);
  const analysis = analyzeLandmarks(landmarks, resultMatrix(result), "mediapipe");
  const pose = smoothPose(smoothedPose, analysis.pose);
  smoothedPose = pose;
  return { ...analysis, pose, state: analysis.facePresent ? analysis.state : "absent" };
}

function detectDemo(now: number): FrameAnalysis {
  demo.tick(now);
  const simulated = demo.analysis();
  if (!landmarker) return simulated;
  try {
    const result = landmarker.detect(demo.canvas, nextTimestamp(now));
    const landmarks = resultLandmarks(result);
    if (landmarks.length === 0) return simulated;
    const live = analyzeLandmarks(landmarks, resultMatrix(result), "mediapipe");
    return {
      ...simulated,
      landmarks: live.landmarks,
      box: live.box ?? simulated.box,
      pose: simulated.pose,
      source: "mediapipe",
    };
  } catch {
    return simulated;
  }
}

function stabilize(state: FocusState, now: number): FocusState {
  if (state !== pendingState) {
    pendingState = state;
    pendingSince = now;
  }
  if (now - pendingSince >= 180 || stableState === "idle") {
    stableState = pendingState;
  }
  return stableState;
}

function maybeRoast(state: FocusState, crossedGrace: boolean): void {
  if (!crossedGrace || !isDistracted(state)) return;
  if (state !== "slouching" && state !== "looking_away" && state !== "absent") return;
  const text = nextRoast(persona, kindFromState(state));
  const event: RoastEvent = {
    id: ++roastCount,
    at: Date.now(),
    persona,
    kind: state,
    text,
  };
  voice.speak(text, personaById(persona));
  pushRoast(event);
  els.alert.hidden = false;
  els.alert.dataset.kind = state;
  els.alertText.textContent = text;
  alertUntil = performance.now() + 6500;
}

function pushRoast(event: RoastEvent): void {
  const item = document.createElement("li");
  item.innerHTML = `<time>${formatClock(event.at)}</time><span class="kind">${event.kind.replace("_", " ")}</span><p></p>`;
  const paragraph = item.querySelector("p");
  if (paragraph) paragraph.textContent = event.text;
  els.feedList.prepend(item);
}

function updateHud(analysis: FrameAnalysis, now: number): void {
  const snap = telemetry.snapshot();
  const stats = session.snapshot(now);
  els.fps.textContent = snap.fps > 0 ? snap.fps.toFixed(1) : "—";
  els.latency.textContent = snap.latencyMs > 0 ? snap.latencyMs.toFixed(1) : "—";
  els.latencyAvg.textContent = snap.avgLatencyMs > 0 ? snap.avgLatencyMs.toFixed(1) : "—";
  els.latencyP95.textContent = snap.p95LatencyMs > 0 ? snap.p95LatencyMs.toFixed(1) : "—";
  els.focusScore.textContent = `${stats.focusScore.toFixed(0)}%`;
  els.distractions.textContent = String(stats.distractionCount);
  els.streak.textContent = formatMs(stats.streakMs);
  els.focusBadge.textContent = stateLabel(analysis.state);
  els.focusBadge.dataset.state = analysis.state;
  els.yaw.textContent = analysis.pose ? `${analysis.pose.yaw.toFixed(1)}°` : "—";
  els.pitch.textContent = analysis.pose ? `${analysis.pose.pitch.toFixed(1)}°` : "—";
  els.roll.textContent = analysis.pose ? `${analysis.pose.roll.toFixed(1)}°` : "—";
  if (mode === "demo") {
    for (const button of els.demoControls.querySelectorAll<HTMLButtonElement>("[data-demo]")) {
      button.classList.toggle("active", button.dataset.demo === demo.getState());
    }
  }
  focusTimeline.push(now, stats.focusScore);
  latencyTimeline.push(now, Math.min(100, snap.latencyMs * 2));
  drawSparkline(els.spark, focusTimeline.values, "#34d399");
  drawSparkline(els.latencySpark, latencyTimeline.values, "#38bdf8");
  if (!els.alert.hidden && now > alertUntil) els.alert.hidden = true;
}

function fillScorecard(): void {
  const now = performance.now();
  const stats = session.snapshot(now);
  const snap = telemetry.snapshot();
  els.scoreFocus.textContent = `${stats.focusScore.toFixed(1)}%`;
  els.scoreDistractions.textContent = String(stats.distractionCount);
  els.scoreFps.textContent = snap.avgFps > 0 ? snap.avgFps.toFixed(1) : "—";
  els.scoreLatency.textContent = snap.avgLatencyMs > 0 ? `${snap.avgLatencyMs.toFixed(1)} ms` : "—";
  els.scoreP95.textContent = snap.p95LatencyMs > 0 ? `${snap.p95LatencyMs.toFixed(1)} ms` : "—";
  els.scoreDuration.textContent = formatMs(stats.elapsedMs);
  els.scoreStreak.textContent = formatMs(stats.longestStreakMs);
}

function loop(now: number): void {
  if (running) {
    const t0 = performance.now();
    const raw = mode === "webcam" ? detectWebcam(now) : detectDemo(now);
    const analysis = { ...raw, state: stabilize(raw.state === "idle" ? "absent" : raw.state, now) };
    const focused = analysis.state === "focused";
    const { crossedGrace } = session.update(now, focused, graceMs);
    maybeRoast(analysis.state, crossedGrace);
    resizeOverlay(els.overlay, FRAME_W, FRAME_H);
    drawOverlay(els.overlay, analysis, mode === "webcam");
    const latency = performance.now() - t0;
    telemetry.record(now, latency);
    updateHud(analysis, now);
  }
  requestAnimationFrame(loop);
}

function bindUi(): void {
  els.webcamBtn.addEventListener("click", () => {
    void startWebcam();
  });
  els.demoBtn.addEventListener("click", () => startDemo());
  document.querySelector("#gate-demo")?.addEventListener("click", () => startDemo());
  els.muteBtn.addEventListener("click", () => {
    voice.setMuted(!voice.isMuted());
    els.muteBtn.textContent = voice.isMuted() ? "Unmute" : "Mute";
    els.muteBtn.setAttribute("aria-pressed", String(voice.isMuted()));
  });
  els.grace.addEventListener("input", () => {
    graceMs = Number(els.grace.value) * 1000;
    els.graceValue.textContent = `${Number(els.grace.value).toFixed(1)}s`;
  });
  els.autoCycle.addEventListener("change", () => {
    demo.setAutoCycle(els.autoCycle.checked, performance.now());
  });
  for (const button of els.demoControls.querySelectorAll<HTMLButtonElement>("[data-demo]")) {
    button.addEventListener("click", () => {
      const state = button.dataset.demo as DemoState;
      demo.setAutoCycle(false, performance.now());
      els.autoCycle.checked = false;
      demo.setState(state, performance.now());
    });
  }
  els.scorecardBtn.addEventListener("click", () => {
    fillScorecard();
    els.scorecard.showModal();
  });
  els.closeScorecard.addEventListener("click", () => els.scorecard.close());
  els.scorecard.addEventListener("click", (event) => {
    if (event.target === els.scorecard) els.scorecard.close();
  });
}

function boot(): void {
  resizeOverlay(els.overlay, FRAME_W, FRAME_H);
  els.feed.hidden = true;
  els.spark.width = 320;
  els.spark.height = 72;
  els.latencySpark.width = 320;
  els.latencySpark.height = 72;
  renderPersonas();
  bindUi();
  setModeUi();
  refreshPipeline();
  els.statusLine.textContent = "Start Live Webcam or 1-Click Demo Mode.";
  requestAnimationFrame(loop);
  void ensureLandmarker();
  if (new URLSearchParams(location.search).get("demo") === "1") {
    startDemo();
  }
}

boot();
