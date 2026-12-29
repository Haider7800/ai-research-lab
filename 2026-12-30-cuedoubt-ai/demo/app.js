const state = {
  data: null,
  index: 0,
  playing: false,
  image: null,
  timer: null,
};

function $(id) { return document.getElementById(id); }

function colorFor(warning, doubt) {
  if (warning === "WARN") return "#ff5d5d";
  if (warning === "LOW_CONFIDENCE") return "#ffb020";
  if (doubt >= (state.data?.doubt_threshold ?? 0.35)) return "#ffb020";
  return "#5ddea0";
}

function drawCamera(canvas, frame, mode) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = "#0b0e13";
  ctx.fillRect(0, 0, W, H);
  const sx = W / frame.width;
  const sy = H / frame.height;
  if (state.image) {
    ctx.drawImage(state.image, 0, 0, W, H);
  } else {
    // Schematic road when the KITTI pixels are not loaded.
    ctx.fillStyle = "#1a2230";
    ctx.fillRect(0, H * 0.48, W, H * 0.52);
    ctx.strokeStyle = "#3a465c";
    ctx.beginPath();
    ctx.moveTo(W * 0.5, H * 0.48);
    ctx.lineTo(W * 0.18, H);
    ctx.moveTo(W * 0.5, H * 0.48);
    ctx.lineTo(W * 0.82, H);
    ctx.stroke();
  }
  const horizon = mode === "naive" ? frame.horizon_naive : frame.horizon_cuedoubt;
  ctx.strokeStyle = "#6ec8ff";
  ctx.beginPath();
  ctx.moveTo(0, horizon * sy);
  ctx.lineTo(W, horizon * sy);
  ctx.stroke();
  for (const v of frame.vehicles) {
    const [x1, y1, x2, y2] = v.bbox;
    const warning = mode === "naive" ? v.naive_warning : v.warning;
    const doubt = mode === "naive" ? 0 : v.doubt;
    ctx.strokeStyle = colorFor(warning, doubt);
    ctx.lineWidth = 2;
    ctx.strokeRect(x1 * sx, y1 * sy, (x2 - x1) * sx, (y2 - y1) * sy);
    ctx.fillStyle = colorFor(warning, doubt);
    ctx.font = "12px sans-serif";
    const z = mode === "naive" ? v.naive_z : v.z;
    let label = z == null ? "Z ?" : `${z.toFixed(1)} m`;
    if (mode !== "naive" && v.band && v.band[0] != null) {
      label += ` [${v.band[0].toFixed(1)}-${v.band[1].toFixed(1)}] d=${v.doubt.toFixed(2)}`;
    }
    ctx.fillText(label, x1 * sx, Math.max(12, y1 * sy - 4));
  }
}

function drawBev(canvas, frame, mode) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = "#10151d";
  ctx.fillRect(0, 0, W, H);
  const zMax = 80;
  const cam = state.data.camera;
  const toPx = (x, z) => [W * 0.5 + (x / 8) * (W * 0.42), H - 20 - (z / zMax) * (H - 40)];
  ctx.strokeStyle = "#2c3648";
  for (const z of [10, 20, 30, 40, 50]) {
    const [, v] = toPx(0, z);
    ctx.beginPath(); ctx.moveTo(16, v); ctx.lineTo(W - 16, v); ctx.stroke();
    ctx.fillStyle = "#8b97ab";
    ctx.fillText(`${z}m`, 18, v - 3);
  }
  const ego = toPx(0, 0);
  ctx.fillStyle = "#dfe7f5";
  ctx.fillRect(ego[0] - 8, ego[1] - 12, 16, 16);
  for (const v of frame.vehicles) {
    const z = mode === "naive" ? v.naive_z : v.z;
    if (z == null) continue;
    const u = 0.5 * (v.bbox[0] + v.bbox[2]);
    const x = ((u - cam.cx) * z) / cam.fx;
    const warning = mode === "naive" ? v.naive_warning : v.warning;
    const col = colorFor(warning, mode === "naive" ? 0 : v.doubt);
    const p = toPx(x, z);
    if (mode !== "naive" && v.band && v.band[0] != null) {
      const a = toPx(x, v.band[0]);
      const b = toPx(x, Math.min(v.band[1], zMax));
      ctx.strokeStyle = col;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    }
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(p[0], p[1], 5, 0, Math.PI * 2); ctx.fill();
  }
}

function render() {
  if (!state.data) return;
  const frame = state.data.frames[state.index];
  $("slider").max = String(state.data.frames.length - 1);
  $("slider").value = String(state.index);
  $("frameLabel").textContent = `KITTI ${frame.id}  (${state.index + 1}/${state.data.frames.length})`;
  drawCamera($("naiveCam"), frame, "naive");
  drawCamera($("ddCam"), frame, "dd");
  drawBev($("naiveBev"), frame, "naive");
  drawBev($("ddBev"), frame, "dd");
  const doubts = frame.vehicles.map((v) => v.doubt);
  const meanDoubt = doubts.length ? doubts.reduce((a, b) => a + b, 0) / doubts.length : 0;
  $("stats").innerHTML = `
    <div class="stat">Vehicles<b>${frame.vehicles.length}</b></div>
    <div class="stat">Mean doubt<b>${meanDoubt.toFixed(2)}</b></div>
    <div class="stat">VP locked<b>${frame.vp_ok ? "yes" : "no"}</b></div>
    <div class="stat">Horizon row<b>${frame.horizon_cuedoubt.toFixed(1)}</b></div>
  `;
  const tb = $("vehTable").querySelector("tbody");
  tb.innerHTML = frame.vehicles.map((v) => {
    const cues = Object.entries(v.cues || {}).map(([k, val]) => `${k}:${Number(val).toFixed(1)}`).join(" ");
    const band = v.band && v.band[0] != null ? `${v.band[0].toFixed(1)}–${v.band[1].toFixed(1)}` : "—";
    return `<tr>
      <td>${v.cls}</td>
      <td>${v.naive_z == null ? "—" : v.naive_z.toFixed(1)}</td>
      <td>${v.z == null ? "—" : v.z.toFixed(1)}</td>
      <td>${band}</td>
      <td>${v.doubt.toFixed(2)}</td>
      <td>${cues}</td>
      <td>${v.naive_warning}</td>
      <td>${v.warning}</td>
    </tr>`;
  }).join("");
}

async function load() {
  const res = await fetch("playback.json");
  if (!res.ok) {
    $("frameLabel").textContent = "playback.json missing — run scripts/make_showcase.py after the benchmark";
    return;
  }
  state.data = await res.json();
  render();
}

$("prev").onclick = () => { state.index = (state.index - 1 + state.data.frames.length) % state.data.frames.length; render(); };
$("next").onclick = () => { state.index = (state.index + 1) % state.data.frames.length; render(); };
$("slider").oninput = (e) => { state.index = Number(e.target.value); render(); };
$("play").onclick = () => {
  state.playing = !state.playing;
  $("play").textContent = state.playing ? "Pause" : "Play";
  if (state.playing) {
    state.timer = setInterval(() => {
      state.index = (state.index + 1) % state.data.frames.length;
      render();
    }, 700);
  } else {
    clearInterval(state.timer);
  }
};
$("imageFile").onchange = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const img = new Image();
  img.onload = () => { state.image = img; render(); };
  img.src = URL.createObjectURL(file);
};

load();
