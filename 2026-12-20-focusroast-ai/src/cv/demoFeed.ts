import type { DemoState, HeadPose, Landmark } from "../types";
import { boundingBoxFromLandmarks } from "./analyze";
import type { FrameAnalysis } from "../types";

const WIDTH = 640;
const HEIGHT = 480;

interface HeadLayout {
  cx: number;
  cy: number;
  yaw: number;
  pitch: number;
  roll: number;
  present: boolean;
}

export class DemoFeed {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private state: DemoState = "focused";
  private autoCycle = true;
  private lastSwitch = 0;
  private readonly cycleOrder: DemoState[] = ["focused", "slouching", "phone", "left"];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Demo canvas unavailable");
    this.ctx = ctx;
  }

  setState(state: DemoState, now: number): void {
    this.state = state;
    this.lastSwitch = now;
  }

  getState(): DemoState {
    return this.state;
  }

  setAutoCycle(enabled: boolean, now: number): void {
    this.autoCycle = enabled;
    this.lastSwitch = now;
  }

  isAutoCycle(): boolean {
    return this.autoCycle;
  }

  tick(now: number): void {
    if (this.autoCycle && now - this.lastSwitch >= 5200) {
      const index = this.cycleOrder.indexOf(this.state);
      this.state = this.cycleOrder[(index + 1) % this.cycleOrder.length] ?? "focused";
      this.lastSwitch = now;
    }
    this.draw(now);
  }

  analysis(): FrameAnalysis {
    const layout = this.layout(performance.now());
    if (!layout.present) {
      return {
        state: "absent",
        facePresent: false,
        pose: null,
        landmarks: [],
        box: null,
        source: "demo-sim",
      };
    }
    const landmarks = synthesizeLandmarks(layout);
    const pose = poseForState(this.state, layout);
    const state = this.state === "focused" ? "focused" : this.state === "slouching" ? "slouching" : "looking_away";
    return {
      state,
      facePresent: true,
      pose,
      landmarks,
      box: boundingBoxFromLandmarks(landmarks),
      source: "demo-sim",
    };
  }

  private layout(now: number): HeadLayout {
    const breath = Math.sin(now / 700) * 2.2;
    if (this.state === "left") {
      return { cx: 320, cy: 210, yaw: 0, pitch: 0, roll: 0, present: false };
    }
    if (this.state === "slouching") {
      return { cx: 336, cy: 262 + breath, yaw: -8, pitch: -32, roll: 16, present: true };
    }
    if (this.state === "phone") {
      return { cx: 286, cy: 232 + breath, yaw: 36, pitch: -20, roll: -10, present: true };
    }
    return { cx: 320, cy: 196 + breath, yaw: 0, pitch: -2, roll: 0, present: true };
  }

  private draw(now: number): void {
    const ctx = this.ctx;
    const layout = this.layout(now);
    drawRoom(ctx, now);
    drawDesk(ctx);
    if (layout.present) {
      drawPerson(ctx, layout, this.state, now);
    } else {
      drawEmptyChair(ctx);
    }
    drawWebcamChrome(ctx, now);
  }
}

function poseForState(state: DemoState, layout: HeadLayout): HeadPose {
  if (state === "phone") {
    return { yaw: layout.yaw, pitch: layout.pitch, roll: layout.roll, gazeX: 0.72, gazeY: 0.48 };
  }
  if (state === "slouching") {
    return { yaw: layout.yaw, pitch: layout.pitch, roll: layout.roll, gazeX: 0.05, gazeY: 0.62 };
  }
  return { yaw: layout.yaw, pitch: layout.pitch, roll: layout.roll, gazeX: 0.02, gazeY: 0.04 };
}

function synthesizeLandmarks(layout: HeadLayout): Landmark[] {
  const landmarks: Landmark[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const yaw = (layout.yaw * Math.PI) / 180;
  const pitch = (layout.pitch * Math.PI) / 180;
  const roll = (layout.roll * Math.PI) / 180;
  const place = (index: number, lx: number, ly: number, lz = 0) => {
    const rotated = rotatePoint(lx, ly, lz, yaw, pitch, roll);
    landmarks[index] = {
      x: (layout.cx + rotated.x) / WIDTH,
      y: (layout.cy + rotated.y) / HEIGHT,
      z: rotated.z / WIDTH,
    };
  };

  place(1, 0, 8, 18);
  place(10, 0, -62, 4);
  place(152, 0, 68, 2);
  place(33, -28, -18, 8);
  place(133, -12, -16, 10);
  place(362, 12, -16, 10);
  place(263, 28, -18, 8);
  place(234, -52, 4, -4);
  place(454, 52, 4, -4);
  place(61, -16, 32, 10);
  place(291, 16, 32, 10);
  place(13, 0, 28, 12);
  place(14, 0, 38, 10);
  place(468, -20, -17, 12);
  place(473, 20, -17, 12);

  const oval = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
  oval.forEach((index, i) => {
    const angle = (i / oval.length) * Math.PI * 2 - Math.PI / 2;
    place(index, Math.cos(angle) * 54, Math.sin(angle) * 70, Math.cos(angle) * 8);
  });

  return landmarks;
}

function rotatePoint(x: number, y: number, z: number, yaw: number, pitch: number, roll: number) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  let x1 = x * cy + z * sy;
  let z1 = -x * sy + z * cy;
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const y1 = y * cp - z1 * sp;
  z1 = y * sp + z1 * cp;
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const x2 = x1 * cr - y1 * sr;
  const y2 = x1 * sr + y1 * cr;
  return { x: x2, y: y2, z: z1 };
}

function drawRoom(ctx: CanvasRenderingContext2D, now: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  sky.addColorStop(0, "#1b2436");
  sky.addColorStop(1, "#0d1422");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  ctx.fillStyle = "#243044";
  ctx.fillRect(36, 36, 150, 110);
  ctx.fillStyle = "#8fb4d9";
  ctx.globalAlpha = 0.18 + Math.sin(now / 900) * 0.03;
  ctx.fillRect(44, 44, 134, 94);
  ctx.globalAlpha = 1;

  ctx.fillStyle = "#182131";
  ctx.fillRect(430, 70, 170, 120);
  ctx.fillStyle = "#34d399";
  ctx.globalAlpha = 0.12;
  ctx.fillRect(442, 82, 146, 96);
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#9ae6c5";
  ctx.font = "12px ui-monospace, monospace";
  ctx.fillText("focus.ts", 454, 108);
  ctx.fillStyle = "#64748b";
  ctx.fillText("session live", 454, 128);

  ctx.fillStyle = "rgba(255,255,255,0.015)";
  for (let i = 0; i < 40; i += 1) {
    ctx.fillRect((now * 0.07 + i * 47) % WIDTH, (i * 53 + now * 0.03) % HEIGHT, 1.5, 1.5);
  }
}

function drawDesk(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = "#3b2a22";
  ctx.beginPath();
  ctx.moveTo(0, 360);
  ctx.lineTo(WIDTH, 348);
  ctx.lineTo(WIDTH, HEIGHT);
  ctx.lineTo(0, HEIGHT);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#2a1d18";
  ctx.fillRect(0, 360, WIDTH, 10);

  ctx.fillStyle = "#1f2937";
  ctx.fillRect(470, 300, 92, 58);
  ctx.fillStyle = "#111827";
  ctx.fillRect(478, 308, 76, 42);
  ctx.fillStyle = "#34d399";
  ctx.fillRect(508, 358, 16, 8);

  ctx.fillStyle = "#d6d3d1";
  ctx.beginPath();
  ctx.ellipse(150, 372, 18, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#a8a29e";
  ctx.fillRect(136, 348, 28, 24);
}

function drawEmptyChair(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(268, 250, 104, 18);
  ctx.fillRect(286, 268, 16, 90);
  ctx.fillRect(338, 268, 16, 90);
  ctx.fillStyle = "#334155";
  ctx.fillRect(274, 168, 92, 86);
  ctx.fillStyle = "#64748b";
  ctx.font = "13px sans-serif";
  ctx.fillText("away", 304, 214);
}

function drawPerson(
  ctx: CanvasRenderingContext2D,
  layout: HeadLayout,
  state: DemoState,
  now: number,
): void {
  const slouch = state === "slouching" ? 28 : 0;
  ctx.fillStyle = "#134e4a";
  ctx.beginPath();
  ctx.ellipse(320, 328 + slouch, 108, 64, 0, Math.PI, 0);
  ctx.fill();
  ctx.fillStyle = "#0f766e";
  ctx.beginPath();
  ctx.moveTo(236, 300 + slouch);
  ctx.quadraticCurveTo(320, 268 + slouch, 404, 300 + slouch);
  ctx.lineTo(418, 360);
  ctx.lineTo(222, 360);
  ctx.closePath();
  ctx.fill();

  ctx.save();
  ctx.translate(layout.cx, layout.cy);
  ctx.rotate((layout.roll * Math.PI) / 180);
  ctx.transform(1, 0, Math.tan((layout.yaw * Math.PI) / 180) * 0.18, 1, 0, 0);

  ctx.fillStyle = "#c9845a";
  ctx.fillRect(-16, 58, 32, 28);

  ctx.fillStyle = "#f0c2a0";
  ctx.beginPath();
  ctx.ellipse(0, 8 + layout.pitch * 0.35, 58, 72, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#1f2937";
  ctx.beginPath();
  ctx.ellipse(0, -30, 60, 42, 0, Math.PI, 0);
  ctx.fill();
  ctx.fillRect(-60, -30, 120, 22);
  ctx.beginPath();
  ctx.ellipse(-52, -4, 10, 16, 0.2, 0, Math.PI * 2);
  ctx.ellipse(52, -4, 10, 16, -0.2, 0, Math.PI * 2);
  ctx.fill();

  const blink = Math.sin(now / 180) > 0.97;
  const lookX = state === "phone" ? 5 : 0;
  const lookY = state === "slouching" || state === "phone" ? 3 : 0;
  drawEye(ctx, -18, -8 + lookY, lookX, blink);
  drawEye(ctx, 18, -8 + lookY, lookX, blink);

  ctx.strokeStyle = "#3f2a22";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-30, -22);
  ctx.lineTo(-8, -20);
  ctx.moveTo(8, -20);
  ctx.lineTo(30, -22);
  ctx.stroke();

  ctx.fillStyle = "#d4a07c";
  ctx.beginPath();
  ctx.moveTo(0, -4);
  ctx.lineTo(-7, 16);
  ctx.lineTo(7, 16);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "#9a3412";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 34, 12, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  ctx.restore();

  if (state === "phone") {
    ctx.save();
    ctx.translate(404, 246);
    ctx.rotate(-0.45);
    ctx.fillStyle = "#0f172a";
    roundRect(ctx, -22, -40, 44, 80, 8);
    ctx.fill();
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(-16, -30, 32, 58);
    ctx.fillStyle = "#e0f2fe";
    ctx.fillRect(-12, -22, 24, 4);
    ctx.fillRect(-12, -14, 18, 3);
    ctx.restore();
  }
}

function drawEye(ctx: CanvasRenderingContext2D, x: number, y: number, lookX: number, blink: boolean): void {
  ctx.fillStyle = "#f8fafc";
  ctx.beginPath();
  ctx.ellipse(x, y, 10, blink ? 1.5 : 7, 0, 0, Math.PI * 2);
  ctx.fill();
  if (!blink) {
    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.arc(x + lookX, y, 3.4, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawWebcamChrome(ctx: CanvasRenderingContext2D, now: number): void {
  ctx.fillStyle = "rgba(2, 6, 23, 0.45)";
  ctx.fillRect(0, 0, WIDTH, 28);
  ctx.fillStyle = Math.sin(now / 280) > 0 ? "#f87171" : "#7f1d1d";
  ctx.beginPath();
  ctx.arc(16, 14, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#e2e8f0";
  ctx.font = "12px ui-monospace, monospace";
  ctx.fillText("DEMO CAM  ·  simulated webcam", 28, 18);
  const stamp = new Date().toISOString().slice(11, 19);
  ctx.fillText(stamp, WIDTH - 78, 18);
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

