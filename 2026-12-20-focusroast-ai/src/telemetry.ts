import type { TelemetrySnapshot } from "./types";

export class Telemetry {
  private frames = 0;
  private fpsWindowStart = 0;
  private fps = 0;
  private fpsSamples: number[] = [];
  private latencyMs = 0;
  private latencies: number[] = [];
  private readonly maxSamples = 180;

  reset(now: number): void {
    this.frames = 0;
    this.fpsWindowStart = now;
    this.fps = 0;
    this.fpsSamples = [];
    this.latencyMs = 0;
    this.latencies = [];
  }

  record(now: number, latencyMs: number): TelemetrySnapshot {
    this.frames += 1;
    this.latencyMs = latencyMs;
    this.latencies.push(latencyMs);
    if (this.latencies.length > this.maxSamples) this.latencies.shift();

    const elapsed = now - this.fpsWindowStart;
    if (elapsed >= 500) {
      this.fps = (this.frames * 1000) / elapsed;
      this.fpsSamples.push(this.fps);
      if (this.fpsSamples.length > 60) this.fpsSamples.shift();
      this.frames = 0;
      this.fpsWindowStart = now;
    }

    return this.snapshot();
  }

  snapshot(): TelemetrySnapshot {
    const avgLatencyMs = average(this.latencies);
    const p95LatencyMs = percentile(this.latencies, 0.95);
    const avgFps = this.fpsSamples.length > 0 ? average(this.fpsSamples) : this.fps;
    return {
      fps: this.fps,
      latencyMs: this.latencyMs,
      avgLatencyMs,
      p95LatencyMs,
      avgFps,
    };
  }
}

export class SessionMeter {
  startedAt: number | null = null;
  private lastTick = 0;
  private focusedMs = 0;
  private distractedMs = 0;
  private distractionCount = 0;
  private streakMs = 0;
  private longestStreakMs = 0;
  private distractionArmed = false;
  private distractionStarted: number | null = null;

  start(now: number): void {
    this.startedAt = now;
    this.lastTick = now;
    this.focusedMs = 0;
    this.distractedMs = 0;
    this.distractionCount = 0;
    this.streakMs = 0;
    this.longestStreakMs = 0;
    this.distractionArmed = false;
    this.distractionStarted = null;
  }

  update(now: number, focused: boolean, graceMs: number): { crossedGrace: boolean } {
    if (this.startedAt === null) return { crossedGrace: false };
    const dt = Math.max(0, now - this.lastTick);
    this.lastTick = now;

    if (focused) {
      this.focusedMs += dt;
      this.streakMs += dt;
      this.longestStreakMs = Math.max(this.longestStreakMs, this.streakMs);
      this.distractionArmed = false;
      this.distractionStarted = null;
      return { crossedGrace: false };
    }

    this.distractedMs += dt;
    this.streakMs = 0;
    if (this.distractionStarted === null) this.distractionStarted = now;
    const held = now - this.distractionStarted;
    if (!this.distractionArmed && held >= graceMs) {
      this.distractionArmed = true;
      this.distractionCount += 1;
      return { crossedGrace: true };
    }
    return { crossedGrace: false };
  }

  snapshot(now: number) {
    const elapsedMs = this.startedAt === null ? 0 : Math.max(0, now - this.startedAt);
    const tracked = this.focusedMs + this.distractedMs;
    const focusScore = tracked <= 0 ? 100 : (this.focusedMs / tracked) * 100;
    return {
      startedAt: this.startedAt,
      elapsedMs,
      focusedMs: this.focusedMs,
      distractedMs: this.distractedMs,
      focusScore,
      distractionCount: this.distractionCount,
      streakMs: this.streakMs,
      longestStreakMs: this.longestStreakMs,
    };
  }
}

export class Timeline {
  readonly values: number[] = [];
  private lastPush = 0;

  push(now: number, value: number): void {
    if (now - this.lastPush < 200) return;
    this.lastPush = now;
    this.values.push(value);
    if (this.values.length > 120) this.values.shift();
  }

  reset(): void {
    this.values.length = 0;
    this.lastPush = 0;
  }
}

export function drawSparkline(canvas: HTMLCanvasElement, values: number[], color: string): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "rgba(15, 23, 42, 0.4)";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "rgba(148, 163, 184, 0.18)";
  ctx.beginPath();
  ctx.moveTo(0, height * 0.5);
  ctx.lineTo(width, height * 0.5);
  ctx.stroke();
  if (values.length < 2) return;
  ctx.beginPath();
  values.forEach((value, index) => {
    const x = (index / (values.length - 1)) * width;
    const y = height - (Math.max(0, Math.min(100, value)) / 100) * (height - 6) - 3;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index] ?? 0;
}

export function formatMs(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function formatClock(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], { hour12: false });
}
