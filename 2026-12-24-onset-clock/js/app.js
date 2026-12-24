import { OnsetDetector, alarmsFromHops } from "./detector.js";

const DATA = "recordings";
const VISIBLE_S = 6;

const els = {
  clipSelect: document.getElementById("clipSelect"),
  playBtn: document.getElementById("playBtn"),
  restartBtn: document.getElementById("restartBtn"),
  speedSelect: document.getElementById("speedSelect"),
  thrSlider: document.getElementById("thrSlider"),
  thrReadout: document.getElementById("thrReadout"),
  eeg: document.getElementById("eegCanvas"),
  score: document.getElementById("scoreCanvas"),
  traceMeta: document.getElementById("traceMeta"),
  prevCh: document.getElementById("prevCh"),
  nextCh: document.getElementById("nextCh"),
  chanRange: document.getElementById("chanRange"),
  clockLabel: document.getElementById("clockLabel"),
  clockValue: document.getElementById("clockValue"),
  clockSub: document.getElementById("clockSub"),
  alertBox: document.getElementById("alertBox"),
  alertText: document.getElementById("alertText"),
  baseAlert: document.getElementById("baseAlert"),
  baseAlertText: document.getElementById("baseAlertText"),
  onsetNow: document.getElementById("onsetNow"),
  baseNow: document.getElementById("baseNow"),
  thrNow: document.getElementById("thrNow"),
  warmHint: document.getElementById("warmHint"),
  channelBars: document.getElementById("channelBars"),
  statGrid: document.getElementById("statGrid"),
  resultBody: document.getElementById("resultBody"),
  setupNote: document.getElementById("setupNote"),
};

const state = {
  metrics: null,
  detectorCfg: null,
  clip: null,
  samples: null,
  detector: null,
  hops: [],
  playhead: 0,
  playing: false,
  lastTs: 0,
  channelOffset: 0,
  channelsShown: 8,
  onsetThr: 0,
  baseThr: 0,
};

function fmt(n, d = 1) {
  const v = Number(n);
  if (d === 2 && Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) return v.toFixed(3);
  return v.toFixed(d);
}

function clipTitle(clip) {
  if (clip.kind === "quiet") return `${clip.patient} · quiet stretch · no annotated seizure`;
  return `${clip.patient} · held-out seizure · ${clip.source_file}`;
}

function currentThresholds() {
  const delta = Number(els.thrSlider.value);
  return {
    onset: state.clip.onset_threshold + delta,
    baseline: state.clip.baseline_threshold + delta,
    delta,
  };
}

function visibleChannelCount() {
  return window.innerWidth < 700 ? 5 : 8;
}

async function loadJSON(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`Could not load ${path}`);
  return res.json();
}

async function loadClip(clip) {
  state.clip = clip;
  state.channelsShown = visibleChannelCount();
  state.channelOffset = 0;
  els.traceMeta.textContent = "Loading samples…";
  const res = await fetch(`${DATA}/${clip.binary}`);
  const buf = await res.arrayBuffer();
  state.samples = new Int16Array(buf);
  resetPlayback();
  els.traceMeta.textContent = `${clip.channels.length} channels · ${clip.fs} Hz · ${fmt(clip.duration_s, 0)} s replay · source ${clip.source_file}`;
  updateChannelRange();
  draw();
}

function resetPlayback() {
  const C = state.clip.channels.length;
  state.detector = new OnsetDetector(
    {
      fs: state.detectorCfg.fs,
      win: state.detectorCfg.win,
      hop: state.detectorCfg.hop,
      guard: state.detectorCfg.guard,
      hist: state.detectorCfg.hist,
      minHist: state.detectorCfg.min_hist,
      warmupS: state.detectorCfg.warmup_s,
      persistHops: state.detectorCfg.persist_hops,
      refractoryS: state.detectorCfg.refractory_s,
      spreadCut: state.detectorCfg.spread_cut,
      wSpread: state.detectorCfg.w_spread,
      wRhythm: state.detectorCfg.w_rhythm,
    },
    C,
    state.detectorCfg.sos
  );
  state.hops = [];
  state.playhead = 0;
  state.playing = false;
  state.lastTs = 0;
  els.playBtn.textContent = "Play live";
  els.alertBox.hidden = true;
  els.baseAlert.hidden = true;
  updateThresholdReadout();
}

function updateThresholdReadout() {
  if (!state.clip) return;
  const thr = currentThresholds();
  state.onsetThr = thr.onset;
  state.baseThr = thr.baseline;
  els.thrReadout.textContent = thr.delta === 0
    ? `calibrated ${fmt(thr.onset, 1)}`
    : `${thr.delta > 0 ? "+" : ""}${fmt(thr.delta, 1)} → ${fmt(thr.onset, 1)}`;
  els.thrNow.textContent = fmt(thr.onset, 2);
}

function pushUntil(sampleIndex) {
  const C = state.clip.channels.length;
  const frame = new Float64Array(C);
  while (state.playhead < sampleIndex) {
    const i = state.playhead;
    for (let c = 0; c < C; c++) frame[c] = state.samples[i * C + c];
    const hop = state.detector.pushFrame(frame);
    if (hop) state.hops.push(hop);
    state.playhead += 1;
  }
}

function alarmsNow() {
  const thr = currentThresholds();
  return {
    onset: alarmsFromHops(state.hops, "onsetScore", thr.onset, state.detector.cfg),
    baseline: alarmsFromHops(state.hops, "baseScore", thr.baseline, state.detector.cfg),
  };
}

function nowSeconds() {
  return state.playhead / state.clip.fs;
}

function updateClock() {
  const t = nowSeconds();
  const clip = state.clip;
  const alarms = alarmsNow();
  const onsetAlarm = alarms.onset[0];
  const baseAlarm = alarms.baseline[0];

  els.alertBox.hidden = onsetAlarm == null;
  els.baseAlert.hidden = baseAlarm == null;
  if (onsetAlarm != null) els.alertText.textContent = `Alarm at ${fmt(onsetAlarm, 2)} s of this replay`;
  if (baseAlarm != null) els.baseAlertText.textContent = `Alarm at ${fmt(baseAlarm, 2)} s of this replay`;

  const last = state.hops[state.hops.length - 1];
  els.onsetNow.textContent = last && last.ready ? fmt(last.onsetScore, 2) : "—";
  els.baseNow.textContent = last && last.ready ? fmt(last.baseScore, 2) : "—";
  els.warmHint.hidden = t >= 80;

  if (clip.kind === "quiet") {
    els.clockLabel.textContent = "Quiet stretch";
    els.clockValue.textContent = `${fmt(t, 1)} s`;
    els.clockSub.textContent = onsetAlarm == null
      ? "No annotated seizure in this excerpt. An alarm here would be a false alarm on the replay."
      : "The onset detector alarmed on a stretch with no annotated seizure.";
    renderBars(last);
    return;
  }

  const onset = clip.seizure_onset_s;
  const end = clip.seizure_end_s;
  if (t < onset) {
    els.clockLabel.textContent = "Annotation hidden";
    els.clockValue.textContent = `${fmt(t, 1)} s`;
    els.clockSub.textContent = "Watching the live trace. The onset mark appears only when the stream reaches it.";
  } else if (onsetAlarm != null && onsetAlarm >= onset && onsetAlarm <= end) {
    const delay = onsetAlarm - onset;
    els.clockLabel.textContent = "Detection delay";
    els.clockValue.textContent = `${fmt(delay, 2)} s`;
    els.clockSub.textContent = `Annotated onset was at ${fmt(onset, 1)} s. The onset detector alarmed ${fmt(delay, 2)} s later.`;
  } else if (t <= end) {
    els.clockLabel.textContent = "Seconds since onset";
    els.clockValue.textContent = `${fmt(t - onset, 1)} s`;
    els.clockSub.textContent = "Annotated onset has arrived. The clock runs until the onset detector alarms, or until the annotated seizure ends.";
  } else {
    els.clockLabel.textContent = "Missed on this replay";
    els.clockValue.textContent = "no alarm";
    els.clockSub.textContent = `The annotated seizure ran from ${fmt(onset, 1)} s to ${fmt(end, 1)} s, and the onset detector did not alarm inside that window.`;
  }
  renderBars(last);
}

function renderBars(hop) {
  els.channelBars.innerHTML = "";
  if (!hop || !hop.ready) {
    const li = document.createElement("li");
    li.textContent = "Waiting for the causal baseline.";
    els.channelBars.appendChild(li);
    return;
  }
  const ranked = Array.from(hop.channelRatio, (ratio, idx) => ({ ratio, idx }))
    .sort((a, b) => b.ratio - a.ratio)
    .slice(0, 5);
  const max = Math.max(2, ranked[0].ratio);
  for (const item of ranked) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = state.clip.channels[item.idx];
    const bar = document.createElement("div");
    bar.className = "bar";
    const fill = document.createElement("span");
    fill.style.width = `${Math.min(100, (item.ratio / max) * 100)}%`;
    bar.appendChild(fill);
    const val = document.createElement("span");
    val.textContent = `${fmt(item.ratio, 1)}×`;
    li.append(name, bar, val);
    els.channelBars.appendChild(li);
  }
}

function fitCanvas(canvas) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight || canvas.height;
  if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
    canvas.width = Math.floor(width * ratio);
    canvas.height = Math.floor(height * ratio);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { ctx, width, height: canvas.clientHeight || height };
}

function drawEEG() {
  const canvas = els.eeg;
  const cssH = window.innerWidth < 700 ? 340 : 480;
  canvas.style.height = `${cssH}px`;
  const { ctx, width, height } = fitCanvas(canvas);
  ctx.clearRect(0, 0, width, height);
  if (!state.samples) return;

  const C = state.clip.channels.length;
  const shown = Math.min(state.channelsShown, C - state.channelOffset);
  const fs = state.clip.fs;
  const win = Math.floor(VISIBLE_S * fs);
  const end = state.playhead;
  const start = Math.max(0, end - win);
  const rowH = height / shown;
  const tNow = end / fs;
  const onset = state.clip.seizure_onset_s;

  ctx.font = "12px Segoe UI, sans-serif";
  for (let r = 0; r < shown; r++) {
    const ch = state.channelOffset + r;
    const yMid = r * rowH + rowH / 2;
    ctx.strokeStyle = "#24302b";
    ctx.beginPath();
    ctx.moveTo(0, yMid);
    ctx.lineTo(width, yMid);
    ctx.stroke();

    ctx.strokeStyle = "#d7efe4";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    let started = false;
    const scale = rowH * 0.38 / 180;
    for (let s = start; s < end; s++) {
      const x = ((s - (end - win)) / win) * width;
      const y = yMid - state.samples[s * C + ch] * scale;
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.fillStyle = "#b7b1a4";
    ctx.fillText(state.clip.channels[ch], 8, r * rowH + 14);
  }

  if (onset != null && tNow >= onset) {
    const onsetSample = onset * fs;
    if (onsetSample >= end - win && onsetSample <= end) {
      const x = ((onsetSample - (end - win)) / win) * width;
      ctx.strokeStyle = "#e07a62";
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#e07a62";
      ctx.fillText("annotated onset", Math.min(width - 120, x + 6), 16);
    }
  }
}

function drawScore() {
  const canvas = els.score;
  canvas.style.height = window.innerWidth < 700 ? "180px" : "210px";
  const { ctx, width, height } = fitCanvas(canvas);
  ctx.clearRect(0, 0, width, height);
  const hops = state.hops.filter((h) => h.ready);
  if (!hops.length) return;
  const t1 = hops[hops.length - 1].t;
  const t0 = Math.max(0, t1 - 30);
  const thr = currentThresholds();
  const maxY = Math.max(thr.onset + 1, thr.baseline + 1, ...hops.filter((h) => h.t >= t0).map((h) => Math.max(h.onsetScore, h.baseScore)), 1);

  const xOf = (t) => ((t - t0) / Math.max(1, t1 - t0)) * width;
  const yOf = (v) => height - 12 - (Math.max(0, v) / maxY) * (height - 24);

  ctx.strokeStyle = "#f3efe6";
  ctx.setLineDash([3, 4]);
  ctx.beginPath();
  ctx.moveTo(0, yOf(thr.onset));
  ctx.lineTo(width, yOf(thr.onset));
  ctx.stroke();
  ctx.setLineDash([]);

  function trace(key, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    let started = false;
    for (const hop of hops) {
      if (hop.t < t0) continue;
      const x = xOf(hop.t);
      const y = yOf(hop[key]);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  trace("baseScore", "#7ea0b5");
  trace("onsetScore", "#e2a14a");
}

function draw() {
  drawEEG();
  drawScore();
  updateClock();
}

function tick(ts) {
  if (!state.playing) return;
  if (!state.lastTs) state.lastTs = ts;
  const dt = Math.min(0.05, (ts - state.lastTs) / 1000);
  state.lastTs = ts;
  const speed = Number(els.speedSelect.value);
  const target = Math.min(state.clip.samples, state.playhead + Math.floor(dt * state.clip.fs * speed));
  pushUntil(target);
  draw();
  if (state.playhead >= state.clip.samples) {
    state.playing = false;
    els.playBtn.textContent = "Replay ended";
    return;
  }
  requestAnimationFrame(tick);
}

function updateChannelRange() {
  const C = state.clip.channels.length;
  const shown = Math.min(state.channelsShown, C);
  const a = state.channelOffset + 1;
  const b = Math.min(C, state.channelOffset + shown);
  els.chanRange.textContent = `Channels ${a}–${b} of ${C}`;
}

function renderResults(metrics) {
  const onset = metrics.test.overall_onset;
  const base = metrics.test.overall_baseline;
  const cards = [
    ["Onset detector detected", `${onset.detected} / ${onset.seizures}`],
    ["Onset detector missed", String(onset.missed)],
    ["Median delay, detected seizures", `${fmt(onset.median_delay_s, 2)} s`],
    ["Onset false alarms / hour", fmt(onset.false_alarms_per_hour, 3)],
    ["Baseline detected", `${base.detected} / ${base.seizures}`],
    ["Baseline missed", String(base.missed)],
    ["Baseline median delay", `${fmt(base.median_delay_s, 2)} s`],
    ["Baseline false alarms / hour", fmt(base.false_alarms_per_hour, 3)],
  ];
  els.statGrid.innerHTML = "";
  for (const [label, value] of cards) {
    const div = document.createElement("div");
    div.className = "stat";
    div.innerHTML = `<p></p><strong></strong>`;
    div.querySelector("p").textContent = label;
    div.querySelector("strong").textContent = value;
    els.statGrid.appendChild(div);
  }

  els.resultBody.innerHTML = "";
  for (const [patient, row] of Object.entries(metrics.test.by_patient)) {
    for (const [name, key] of [["Onset detector", "onset"], ["Amplitude baseline", "baseline"]]) {
      const s = row[key];
      const tr = document.createElement("tr");
      const delay = s.median_delay_s == null ? "—" : `${fmt(s.median_delay_s, 2)} s`;
      const cells = [patient, name, `${s.detected}/${s.seizures}`, String(s.missed), delay, String(s.false_alarms), fmt(s.false_alarms_per_hour, 2)];
      for (const cell of cells) {
        const td = document.createElement("td");
        td.textContent = cell;
        tr.appendChild(td);
      }
      els.resultBody.appendChild(tr);
    }
  }
  els.setupNote.textContent = `Setup: ${metrics.test.overall_onset.hours} hours of held-out recordings from chb01, chb03, chb05, and chb08. Detection means an alarm inside the annotated seizure. Delay is alarm time minus annotated onset. False alarms are counted outside the seizure and outside the 15 s after it ends, then divided by the full held-out hours. Dataset license: ${metrics.license}.`;
}

async function main() {
  state.metrics = await loadJSON(`${DATA}/metrics.json`);
  state.detectorCfg = await loadJSON(`${DATA}/detector.json`);
  for (const clip of state.metrics.clips) {
    const opt = document.createElement("option");
    opt.value = clip.id;
    opt.textContent = clipTitle(clip);
    els.clipSelect.appendChild(opt);
  }
  renderResults(state.metrics);
  await loadClip(state.metrics.clips.find((c) => c.id === "chb05_13_onset") || state.metrics.clips[0]);
  els.clipSelect.value = state.clip.id;

  els.playBtn.addEventListener("click", () => {
    if (state.playhead >= state.clip.samples) resetPlayback();
    state.playing = !state.playing;
    els.playBtn.textContent = state.playing ? "Pause" : "Play live";
    state.lastTs = 0;
    if (state.playing) requestAnimationFrame(tick);
  });
  els.restartBtn.addEventListener("click", () => {
    resetPlayback();
    draw();
  });
  els.clipSelect.addEventListener("change", async () => {
    const clip = state.metrics.clips.find((c) => c.id === els.clipSelect.value);
    await loadClip(clip);
  });
  els.thrSlider.addEventListener("input", () => {
    updateThresholdReadout();
    draw();
  });
  els.prevCh.addEventListener("click", () => {
    state.channelOffset = Math.max(0, state.channelOffset - state.channelsShown);
    updateChannelRange();
    draw();
  });
  els.nextCh.addEventListener("click", () => {
    const maxOff = Math.max(0, state.clip.channels.length - state.channelsShown);
    state.channelOffset = Math.min(maxOff, state.channelOffset + state.channelsShown);
    updateChannelRange();
    draw();
  });
  window.addEventListener("resize", () => {
    state.channelsShown = visibleChannelCount();
    updateChannelRange();
    draw();
  });
  window.addEventListener("keydown", (ev) => {
    if (ev.code === "Space" && ev.target === document.body) {
      ev.preventDefault();
      els.playBtn.click();
    }
  });
}

main().catch((err) => {
  els.traceMeta.textContent = err.message;
});
