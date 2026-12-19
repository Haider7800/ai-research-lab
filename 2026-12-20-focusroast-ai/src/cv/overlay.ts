import type { FrameAnalysis } from "../types";
import { stateLabel } from "./analyze";

const KEY_LANDMARKS = [1, 10, 33, 61, 133, 152, 234, 263, 291, 362, 454, 468, 473];

export function drawOverlay(
  canvas: HTMLCanvasElement,
  analysis: FrameAnalysis,
  mirrored: boolean,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  if (mirrored) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }

  const color =
    analysis.state === "focused" ? "#34d399" : analysis.state === "idle" ? "#94a3b8" : analysis.state === "slouching" ? "#fbbf24" : "#f87171";

  if (analysis.box) {
    const x = analysis.box.x * width;
    const y = analysis.box.y * height;
    const w = analysis.box.w * width;
    const h = analysis.box.h * height;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
    drawCorners(ctx, x, y, w, h, color);
    ctx.fillStyle = color;
    ctx.font = "600 13px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(stateLabel(analysis.state).toUpperCase(), x, Math.max(16, y - 8));
  } else if (analysis.state === "absent") {
    ctx.strokeStyle = "#f87171";
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(width * 0.28, height * 0.18, width * 0.44, height * 0.58);
    ctx.setLineDash([]);
    ctx.fillStyle = "#f87171";
    ctx.font = "600 14px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText("NO FACE IN FRAME", width * 0.34, height * 0.16);
  }

  ctx.fillStyle = "rgba(226, 232, 240, 0.9)";
  for (const index of KEY_LANDMARKS) {
    const point = analysis.landmarks[index];
    if (!point) continue;
    ctx.beginPath();
    ctx.arc(point.x * width, point.y * height, index === 1 ? 3.2 : 2.1, 0, Math.PI * 2);
    ctx.fill();
  }

  if (analysis.landmarks.length > 152) {
    ctx.strokeStyle = "rgba(52, 211, 153, 0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    const oval = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109, 10];
    oval.forEach((index, i) => {
      const point = analysis.landmarks[index];
      if (!point) return;
      const px = point.x * width;
      const py = point.y * height;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }

  if (analysis.pose && analysis.landmarks[1]) {
    const nose = analysis.landmarks[1];
    const originX = nose.x * width;
    const originY = nose.y * height;
    const yaw = (analysis.pose.yaw * Math.PI) / 180;
    const pitch = (analysis.pose.pitch * Math.PI) / 180;
    drawAxis(ctx, originX, originY, Math.cos(yaw) * 46, Math.sin(pitch) * 46, "#f87171");
    drawAxis(ctx, originX, originY, -Math.sin(yaw) * 46, -Math.cos(pitch) * 18, "#34d399");
    drawAxis(ctx, originX, originY, Math.sin(analysis.pose.roll * Math.PI / 180) * 28, 36, "#38bdf8");
  }

  ctx.restore();
}

function drawCorners(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
): void {
  const len = 14;
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  const pairs: Array<[number, number, number, number]> = [
    [x, y, x + len, y],
    [x, y, x, y + len],
    [x + w, y, x + w - len, y],
    [x + w, y, x + w, y + len],
    [x, y + h, x + len, y + h],
    [x, y + h, x, y + h - len],
    [x + w, y + h, x + w - len, y + h],
    [x + w, y + h, x + w, y + h - len],
  ];
  for (const [x1, y1, x2, y2] of pairs) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
}

function drawAxis(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  dx: number,
  dy: number,
  color: string,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + dx, y + dy);
  ctx.stroke();
}

export function resizeOverlay(overlay: HTMLCanvasElement, width: number, height: number): void {
  if (overlay.width !== width || overlay.height !== height) {
    overlay.width = width;
    overlay.height = height;
  }
}
