import type { Detection } from "./types";

interface Track {
  id: number;
  det: Detection;
  misses: number;
  lastZ: number | null;
  lastT: number;
  closing: number;
}

export class IouTracker {
  private nextId = 1;
  private tracks: Track[] = [];

  update(dets: Detection[], now: number, distances: Map<Detection, number>): { dets: Detection[]; closing: Map<number, number> } {
    const assigned = new Set<number>();
    const used = new Set<Track>();
    const iou = (a: Detection, b: Detection) => {
      const ix1 = Math.max(a.x1, b.x1), iy1 = Math.max(a.y1, b.y1);
      const ix2 = Math.min(a.x2, b.x2), iy2 = Math.min(a.y2, b.y2);
      const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
      const uni = (a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter;
      return uni > 0 ? inter / uni : 0;
    };
    for (const det of dets) {
      let best: Track | null = null;
      let bestIou = 0.3;
      for (const tr of this.tracks) {
        if (used.has(tr)) continue;
        const v = iou(det, tr.det);
        if (v > bestIou) {
          bestIou = v;
          best = tr;
        }
      }
      const z = distances.get(det) ?? null;
      if (best) {
        used.add(best);
        if (z != null && best.lastZ != null) {
          const dt = Math.max(0.03, (now - best.lastT) / 1000);
          const inst = (best.lastZ - z) / dt;
          best.closing = 0.7 * best.closing + 0.3 * inst;
        }
        best.det = det;
        best.misses = 0;
        best.lastZ = z;
        best.lastT = now;
        det.trackId = best.id;
        assigned.add(best.id);
      } else {
        const tr: Track = { id: this.nextId++, det, misses: 0, lastZ: z, lastT: now, closing: 0 };
        this.tracks.push(tr);
        det.trackId = tr.id;
      }
    }
    this.tracks = this.tracks.filter((tr) => {
      if (assigned.has(tr.id) || used.has(tr)) return true;
      tr.misses += 1;
      return tr.misses <= 6;
    });
    const closing = new Map<number, number>();
    for (const tr of this.tracks) closing.set(tr.id, tr.closing);
    return { dets, closing };
  }
}
