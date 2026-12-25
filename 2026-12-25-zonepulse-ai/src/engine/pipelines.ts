// Pure-TypeScript CV pipelines: Naive Baseline and the 4-stage ZonePulse AI pipeline.
import { pointInPolygon, SECONDS_PER_FRAME } from "./scenes";
import {
  PROC_W as W, PROC_H as H,
  type Blob, type CrossingEvent, type PipelineOutput, type Scenario, type TrackView, type ZoneStats,
} from "./types";

const N = W * H;
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export function toLuma(rgba: Uint8ClampedArray, out: Float32Array) {
  for (let i = 0, k = 0; i < N; i++, k += 4) out[i] = 0.299 * rgba[k] + 0.587 * rgba[k + 1] + 0.114 * rgba[k + 2];
}

/** 4-connected component labeling (two-pass union-find) with bounding boxes and centroids. */
export function connectedComponents(mask: Uint8Array, minArea: number, labels: Int32Array, parent: Int32Array): Blob[] {
  let next = 1;
  const find = (a: number): number => {
    while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; }
    return a;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!mask[i]) { labels[i] = 0; continue; }
      const left = x > 0 ? labels[i - 1] : 0;
      const up = y > 0 ? labels[i - W] : 0;
      if (left && up) {
        labels[i] = left;
        const ra = find(left), rb = find(up);
        if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
      } else if (left) labels[i] = left;
      else if (up) labels[i] = up;
      else { labels[i] = next; parent[next] = next; next++; }
    }
  }
  const stats = new Map<number, { area: number; sx: number; sy: number; x0: number; y0: number; x1: number; y1: number }>();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const l = labels[i];
      if (!l) continue;
      const r = find(l);
      labels[i] = r;
      let s = stats.get(r);
      if (!s) { s = { area: 0, sx: 0, sy: 0, x0: x, y0: y, x1: x, y1: y }; stats.set(r, s); }
      s.area++; s.sx += x; s.sy += y;
      if (x < s.x0) s.x0 = x; if (x > s.x1) s.x1 = x;
      if (y < s.y0) s.y0 = y; if (y > s.y1) s.y1 = y;
    }
  }
  const blobs: Blob[] = [];
  for (const s of stats.values()) {
    if (s.area < minArea) continue;
    blobs.push({ cx: s.sx / s.area, cy: s.sy / s.area, x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1, area: s.area });
  }
  return blobs;
}

function erode(src: Uint8Array, dst: Uint8Array) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let v = src[i];
      if (v) {
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) v = 0;
        else if (!src[i - 1] || !src[i + 1] || !src[i - W] || !src[i + W]) v = 0;
      }
      dst[i] = v;
    }
  }
}
function dilate(src: Uint8Array, dst: Uint8Array) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let v = src[i];
      if (!v) {
        if ((x > 0 && src[i - 1]) || (x < W - 1 && src[i + 1]) || (y > 0 && src[i - W]) || (y < H - 1 && src[i + W])) v = 1;
      }
      dst[i] = v;
    }
  }
}

function median(buf: Float32Array, n: number): number {
  if (n === 0) return 0;
  const arr = buf.subarray(0, n);
  arr.sort();
  return arr[n >> 1];
}

interface Track {
  id: number;
  x: number; y: number;
  vx: number; vy: number;
  hits: number;
  misses: number;
  confirmed: boolean;
  x0: number; y0: number; x1: number; y1: number;
  side: number; // committed side: -1 left, +1 right, 0 unknown
  prevRawSide: number;
  dwellFrames: Record<string, number>;
  zoneInside: Record<string, boolean>;
}

export interface Pipeline {
  readonly name: string;
  process(rgba: Uint8ClampedArray, frame: number): PipelineOutput;
  reset(): void;
}

abstract class BasePipeline implements Pipeline {
  abstract readonly name: string;
  protected scenario: Scenario;
  protected luma = new Float32Array(N);
  protected mask = new Uint8Array(N);
  protected labels = new Int32Array(N);
  protected parent = new Int32Array(N * 2 + 2);
  protected tracks: Track[] = [];
  protected nextTrackId = 1;
  protected inCount = 0;
  protected outCount = 0;
  protected events: CrossingEvent[] = [];
  protected zoneCompleted: Record<string, number[]> = {};
  constructor(scenario: Scenario) {
    this.scenario = scenario;
    for (const z of scenario.zones) this.zoneCompleted[z.id] = [];
  }
  abstract process(rgba: Uint8ClampedArray, frame: number): PipelineOutput;
  reset() {
    this.tracks = [];
    this.nextTrackId = 1;
    this.inCount = 0;
    this.outCount = 0;
    this.events = [];
    for (const z of this.scenario.zones) this.zoneCompleted[z.id] = [];
    this.onReset();
  }
  protected onReset() {}

  protected newTrack(b: Blob, confirmed: boolean): Track {
    const t: Track = {
      id: this.nextTrackId++, x: b.cx, y: b.cy, vx: 0, vy: 0, hits: 1, misses: 0, confirmed,
      x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, side: 0, prevRawSide: 0, dwellFrames: {}, zoneInside: {},
    };
    this.tracks.push(t);
    return t;
  }

  protected trackViews(): TrackView[] {
    return this.tracks.map((t) => {
      const dwell: Record<string, number> = {};
      for (const z of this.scenario.zones) dwell[z.id] = (t.dwellFrames[z.id] ?? 0) * SECONDS_PER_FRAME;
      return {
        id: t.id, x: t.x, y: t.y, vx: t.vx, vy: t.vy, confirmed: t.confirmed, coasting: t.misses > 0,
        x0: t.x0, y0: t.y0, x1: t.x1, y1: t.y1, dwell,
      };
    });
  }
}

/**
 * Naive Baseline: fixed frame-difference pixel threshold, unfiltered line crossing
 * (every sign change of a track centroid relative to the line counts), raw pixel-ratio occupancy.
 */
export class NaivePipeline extends BasePipeline {
  readonly name = "Naive Baseline";
  private prev: Float32Array | null = null;
  private fgCount = new Int32Array(0);

  process(rgba: Uint8ClampedArray, frame: number): PipelineOutput {
    const t0 = now();
    toLuma(rgba, this.luma);
    const THRESH = 24;
    if (!this.prev) {
      this.prev = new Float32Array(this.luma);
      this.mask.fill(0);
    } else {
      for (let i = 0; i < N; i++) this.mask[i] = Math.abs(this.luma[i] - this.prev[i]) > THRESH ? 1 : 0;
      this.prev.set(this.luma);
    }
    const t1 = now();
    const blobs = connectedComponents(this.mask, 12, this.labels, this.parent);
    const t2 = now();

    // Simple nearest-centroid tracking, deleted on first miss, confirmed immediately.
    const gate = 22;
    const used = new Set<number>();
    const matched = new Set<Track>();
    const pairs: { d: number; ti: number; bi: number }[] = [];
    this.tracks.forEach((tr, ti) => blobs.forEach((b, bi) => {
      const d = Math.hypot(b.cx - tr.x, b.cy - tr.y);
      if (d < gate) pairs.push({ d, ti, bi });
    }));
    pairs.sort((a, b) => a.d - b.d);
    const assign = new Map<Track, Blob>();
    for (const p of pairs) {
      const tr = this.tracks[p.ti];
      if (matched.has(tr) || used.has(p.bi)) continue;
      matched.add(tr); used.add(p.bi); assign.set(tr, blobs[p.bi]);
    }
    const line = this.scenario.tripwire.x;
    const eventsBefore = this.events.length;
    const handleSide = (tr: Track) => {
      const side = tr.x < line ? -1 : 1;
      if (tr.prevRawSide !== 0 && side !== tr.prevRawSide) {
        const dir = side === 1 ? "IN" : "OUT";
        if (dir === "IN") this.inCount++; else this.outCount++;
        this.events.push({ frame, trackId: tr.id, dir });
      }
      tr.prevRawSide = side;
    };
    for (const tr of this.tracks) {
      const b = assign.get(tr);
      if (b) {
        tr.vx = b.cx - tr.x; tr.vy = b.cy - tr.y;
        tr.x = b.cx; tr.y = b.cy; tr.x0 = b.x0; tr.y0 = b.y0; tr.x1 = b.x1; tr.y1 = b.y1;
        handleSide(tr);
      }
    }
    this.tracks = this.tracks.filter((tr) => assign.has(tr));
    blobs.forEach((b, bi) => {
      if (used.has(bi)) return;
      const tr = this.newTrack(b, true);
      handleSide(tr);
    });
    const t3 = now();

    // Raw pixel-ratio occupancy: foreground pixels inside the zone / nominal person footprint.
    const PERSON_PIXELS = 235;
    const zones: ZoneStats[] = this.scenario.zones.map((z) => {
      let fg = 0;
      const xs = z.polygon.map((p) => p.x), ys = z.polygon.map((p) => p.y);
      const x0 = Math.max(0, Math.min(...xs)), x1 = Math.min(W - 1, Math.max(...xs));
      const y0 = Math.max(0, Math.min(...ys)), y1 = Math.min(H - 1, Math.max(...ys));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        if (this.mask[y * W + x] && pointInPolygon(x + 0.5, y + 0.5, z.polygon)) fg++;
      }
      const occ = fg / PERSON_PIXELS;
      return { id: z.id, name: z.name, occupancy: occ, avgDwell: 0, maxDwell: 0, alert: occ >= z.alertThreshold, threshold: z.alertThreshold };
    });
    const t4 = now();
    return {
      inCount: this.inCount, outCount: this.outCount, blobs, tracks: this.trackViews(), zones,
      events: this.events.slice(eventsBefore), mask: this.mask,
      timings: { stage1: t1 - t0, stage2: t2 - t1, stage3: t3 - t2, stage4: t4 - t3, total: t4 - t0 },
      detections: blobs.length,
    };
  }
  protected onReset() { this.prev = null; }
}

/**
 * ZonePulse AI — 4-stage pipeline.
 */
export class ZonePulsePipeline extends BasePipeline {
  readonly name = "ZonePulse AI";
  private bg: Float32Array | null = null;
  private comp = new Float32Array(N);
  private tmp = new Uint8Array(N);
  private tmp2 = new Uint8Array(N);
  private framesSeen = 0;
  readonly minHits = 3;
  readonly maxMisses = 10;
  readonly gate = 26;
  lastGain = 1;
  lastOffset = 0;

  protected onReset() { this.bg = null; this.framesSeen = 0; }

  /**
   * Robust global gain/offset fit: cur ≈ a*bg + b.
   * a = median of per-pixel ratios cur/bg on a sparse grid, b = median residual.
   * Medians ignore the minority of pixels covered by people and shadows.
   */
  private fitIllumination() {
    const bg = this.bg!, cur = this.luma;
    const ratios = this.ratioBuf, res = this.resBuf;
    let n = 0;
    for (let i = 0; i < N; i += 7) {
      if (bg[i] < 20) continue;
      ratios[n++] = cur[i] / bg[i];
    }
    const a0 = median(ratios, n);
    let m = 0;
    for (let i = 0; i < N; i += 7) res[m++] = cur[i] - a0 * bg[i];
    let a = a0, b = median(res, m);
    if (!isFinite(a) || a < 0.2 || a > 5) { a = 1; b = 0; }
    this.lastGain = a; this.lastOffset = b;
    return { a, b };
  }
  private ratioBuf = new Float32Array(Math.ceil(N / 7) + 1);
  private resBuf = new Float32Array(Math.ceil(N / 7) + 1);
  private bgChroma = new Float32Array(N * 2);
  private shadow = new Uint8Array(N);

  process(rgba: Uint8ClampedArray, frame: number): PipelineOutput {
    const t0 = now();
    toLuma(rgba, this.luma);
    if (!this.bg) {
      this.bg = new Float32Array(this.luma);
      this.mask.fill(0);
      this.framesSeen = 0;
    }
    const { a, b } = this.fitIllumination();
    const bg = this.bg;
    const THRESH = 20;
    const chroma = this.bgChroma;
    if (this.framesSeen === 0) {
      for (let i = 0, k = 0; i < N; i++, k += 4) {
        const sum = rgba[k] + rgba[k + 1] + rgba[k + 2] + 1;
        chroma[i * 2] = rgba[k] / sum; chroma[i * 2 + 1] = rgba[k + 1] / sum;
      }
    }
    this.shadow.fill(0);
    for (let i = 0, k = 0; i < N; i++, k += 4) {
      const c = a * bg[i] + b;
      this.comp[i] = c;
      const diff = this.luma[i] - c;
      let fg = Math.abs(diff) > THRESH ? 1 : 0;
      if (fg && diff < 0) {
        // Shadow suppression: a darker pixel whose chromaticity matches the background is a shadow.
        const ratio = this.luma[i] / Math.max(1, c);
        if (ratio > 0.45 && ratio < 0.95) {
          const sum = rgba[k] + rgba[k + 1] + rgba[k + 2] + 1;
          const dr = rgba[k] / sum - chroma[i * 2], dg = rgba[k + 1] / sum - chroma[i * 2 + 1];
          if (Math.abs(dr) < 0.025 && Math.abs(dg) < 0.025) { fg = 0; this.shadow[i] = 1; }
        }
      }
      if (!fg) {
        // Chromatic foreground: clothing whose luma is close to the floor but whose colour differs.
        const sum = rgba[k] + rgba[k + 1] + rgba[k + 2] + 1;
        const dr = rgba[k] / sum - chroma[i * 2], dg = rgba[k + 1] / sum - chroma[i * 2 + 1];
        if (Math.abs(dr) + Math.abs(dg) > 0.045) fg = 1;
      }
      this.mask[i] = fg;
    }
    // Stage 1 ends: illumination-compensated foreground mask.
    const t1 = now();

    // Stage 2: morphological opening (erode + dilate) then closing (dilate + erode), then CCL + gating.
    erode(this.mask, this.tmp);
    dilate(this.tmp, this.tmp2);
    dilate(this.tmp2, this.tmp);
    erode(this.tmp, this.mask);
    const raw = connectedComponents(this.mask, 40, this.labels, this.parent);
    const blobs = raw.filter((bl) => {
      const w = bl.x1 - bl.x0 + 1, h = bl.y1 - bl.y0 + 1;
      const ar = w / h;
      if (bl.area > 1400) return false; // merged crowd / large shadow region handled separately below
      if (ar > 2.8 || ar < 0.36) return false; // elongated shadows / streaks
      return true;
    });
    // Large merged blobs: split by area into multiple detections is out of scope; keep them if compact.
    for (const bl of raw) {
      if (bl.area > 1400) {
        const w = bl.x1 - bl.x0 + 1, h = bl.y1 - bl.y0 + 1;
        if (bl.area < 4000 && w / h < 2.8 && h / w < 2.8) blobs.push(bl);
      }
    }
    const t2 = now();

    // Stage 3: multi-object centroid tracker with constant-velocity prediction and hysteresis lifecycle.
    const preds = this.tracks.map((tr) => ({ x: tr.x + tr.vx, y: tr.y + tr.vy }));
    const pairs: { d: number; ti: number; bi: number }[] = [];
    this.tracks.forEach((tr, ti) => blobs.forEach((bl, bi) => {
      const d = Math.hypot(bl.cx - preds[ti].x, bl.cy - preds[ti].y);
      const gate = this.gate + Math.min(10, tr.misses * 2);
      if (d < gate) pairs.push({ d, ti, bi });
    }));
    pairs.sort((p, q) => p.d - q.d);
    const tMatched = new Set<number>();
    const bMatched = new Set<number>();
    const assign = new Map<number, number>();
    for (const p of pairs) {
      if (tMatched.has(p.ti) || bMatched.has(p.bi)) continue;
      tMatched.add(p.ti); bMatched.add(p.bi); assign.set(p.ti, p.bi);
    }
    this.tracks.forEach((tr, ti) => {
      const bi = assign.get(ti);
      if (bi !== undefined) {
        const bl = blobs[bi];
        const coasted = tr.misses + 1;
        const nvx = (bl.cx - tr.x) / coasted, nvy = (bl.cy - tr.y) / coasted;
        tr.vx = tr.hits <= 1 ? nvx : 0.6 * tr.vx + 0.4 * nvx;
        tr.vy = tr.hits <= 1 ? nvy : 0.6 * tr.vy + 0.4 * nvy;
        tr.x = bl.cx; tr.y = bl.cy;
        tr.x0 = bl.x0; tr.y0 = bl.y0; tr.x1 = bl.x1; tr.y1 = bl.y1;
        tr.hits++;
        tr.misses = 0;
        if (!tr.confirmed && tr.hits >= this.minHits) tr.confirmed = true;
      } else {
        tr.x = preds[ti].x; tr.y = preds[ti].y;
        tr.x0 += tr.vx; tr.x1 += tr.vx; tr.y0 += tr.vy; tr.y1 += tr.vy;
        tr.misses++;
      }
    });
    blobs.forEach((bl, bi) => { if (!bMatched.has(bi)) this.newTrack(bl, false); });
    // Lifecycle: delete coasting tracks beyond max misses; tentative tracks die on first miss.
    for (const tr of this.tracks) {
      if (tr.misses > 0 && !tr.confirmed) tr.misses = this.maxMisses + 1;
      if (tr.misses > this.maxMisses && tr.confirmed) {
        for (const z of this.scenario.zones) {
          if (tr.zoneInside[z.id] && (tr.dwellFrames[z.id] ?? 0) > 0) this.zoneCompleted[z.id].push(tr.dwellFrames[z.id]);
        }
      }
    }
    this.tracks = this.tracks.filter((tr) => tr.misses <= this.maxMisses);
    const t3 = now();

    // Stage 4: directional tripwire with signed side + hysteresis deadband, polygon zone dwell.
    const { x: line, deadband } = this.scenario.tripwire;
    const eventsBefore = this.events.length;
    for (const tr of this.tracks) {
      if (!tr.confirmed) continue;
      // Signed cross product for a vertical line reduces to (x - line); sign gives the side.
      const d = tr.x - line;
      const side = d < -deadband ? -1 : d > deadband ? 1 : 0;
      if (side !== 0) {
        if (tr.side !== 0 && side !== tr.side && tr.misses === 0) {
          const dir = side === 1 ? "IN" : "OUT";
          if (dir === "IN") this.inCount++; else this.outCount++;
          this.events.push({ frame, trackId: tr.id, dir });
        }
        if (tr.misses === 0 || tr.side === 0) tr.side = side;
      }
    }
    const zones: ZoneStats[] = this.scenario.zones.map((z) => {
      let occ = 0;
      let liveSum = 0, liveN = 0, maxD = 0;
      for (const tr of this.tracks) {
        if (!tr.confirmed) continue;
        const inside = pointInPolygon(tr.x, tr.y, z.polygon);
        if (inside) {
          occ++;
          tr.dwellFrames[z.id] = (tr.dwellFrames[z.id] ?? 0) + 1;
          tr.zoneInside[z.id] = true;
        } else if (tr.zoneInside[z.id]) {
          tr.zoneInside[z.id] = false;
          this.zoneCompleted[z.id].push(tr.dwellFrames[z.id] ?? 0);
          tr.dwellFrames[z.id] = 0;
        }
        if (inside) {
          const s = tr.dwellFrames[z.id] * SECONDS_PER_FRAME;
          liveSum += s; liveN++;
          if (s > maxD) maxD = s;
        }
      }
      const completed = this.zoneCompleted[z.id];
      for (const c of completed) { const s = c * SECONDS_PER_FRAME; if (s > maxD) maxD = s; }
      const all = completed.map((c) => c * SECONDS_PER_FRAME);
      const avg = all.length ? all.reduce((s, v) => s + v, 0) / all.length : liveN ? liveSum / liveN : 0;
      return { id: z.id, name: z.name, occupancy: occ, avgDwell: avg, maxDwell: maxD, alert: occ >= z.alertThreshold, threshold: z.alertThreshold };
    });
    // Background update (slow, only on background pixels), in the compensated domain mapped back.
    const alpha = this.framesSeen < 30 ? 0.08 : 0.015;
    // Ghost suppression: if a foreground pixel's *current* chromaticity still matches the
    // background chromaticity, the pixel shows the floor again — it is a ghost left behind where a
    // person used to stand — and is absorbed. Chromatic foreground (a real person, even standing
    // still in a queue) is frozen so it is not absorbed into the background.
    const ghostAlpha = 0.2;
    for (let i = 0; i < N; i++) {
      if (this.shadow[i]) continue; // shadow pixels: keep the background as it is
      if (this.mask[i]) {
        const k2 = i * 4;
        const sum2 = rgba[k2] + rgba[k2 + 1] + rgba[k2 + 2] + 1;
        const gr = rgba[k2] / sum2 - chroma[i * 2], gg = rgba[k2 + 1] / sum2 - chroma[i * 2 + 1];
        if (Math.abs(gr) < 0.03 && Math.abs(gg) < 0.03) {
          const obsF = (this.luma[i] - b) / a;
          bg[i] = bg[i] * (1 - ghostAlpha) + obsF * ghostAlpha;
        }
        continue;
      }
      // Map current observation back into background illumination: (cur - b) / a
      const obs = (this.luma[i] - b) / a;
      bg[i] = bg[i] * (1 - alpha) + obs * alpha;
      const k = i * 4;
      const sum = rgba[k] + rgba[k + 1] + rgba[k + 2] + 1;
      chroma[i * 2] = chroma[i * 2] * (1 - alpha) + (rgba[k] / sum) * alpha;
      chroma[i * 2 + 1] = chroma[i * 2 + 1] * (1 - alpha) + (rgba[k + 1] / sum) * alpha;
    }
    this.framesSeen++;
    const t4 = now();

    return {
      inCount: this.inCount, outCount: this.outCount, blobs, tracks: this.trackViews(), zones,
      events: this.events.slice(eventsBefore), mask: this.mask,
      timings: { stage1: t1 - t0, stage2: t2 - t1, stage3: t3 - t2, stage4: t4 - t3, total: t4 - t0 },
      detections: blobs.length,
    };
  }
}
