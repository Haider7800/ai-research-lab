import type { DetectedEvent, EventClass, GroundTruthEvent } from "./types";

export interface MatchResult {
  tp: number;
  fp: number;
  fn: number;
  classCorrect: number;
  precision: number;
  recall: number;
  f1: number;
  classAccuracy: number; // class-correct matches / ground-truth events
  matchedPairs: { gt: GroundTruthEvent; det: DetectedEvent; dt: number }[];
  unmatchedDet: DetectedEvent[];
  missed: GroundTruthEvent[];
}

/**
 * Greedy one-to-one matching: a detection matches a ground-truth event if it is reported
 * within [-pre, +post] seconds of the ground-truth onset. Class is checked after matching.
 */
export function matchEvents(truth: GroundTruthEvent[], dets: DetectedEvent[], pre = 0.1, post = 0.6): MatchResult {
  const used = new Set<number>();
  const pairs: MatchResult["matchedPairs"] = [];
  const missed: GroundTruthEvent[] = [];
  for (const gt of truth) {
    let best = -1, bestDt = Infinity;
    dets.forEach((d, i) => {
      if (used.has(i)) return;
      const dt = d.time - gt.time;
      if (dt >= -pre && dt <= post && Math.abs(dt) < Math.abs(bestDt)) { best = i; bestDt = dt; }
    });
    if (best >= 0) { used.add(best); pairs.push({ gt, det: dets[best], dt: bestDt }); }
    else missed.push(gt);
  }
  const unmatchedDet = dets.filter((_, i) => !used.has(i));
  const tp = pairs.length;
  const fp = unmatchedDet.length;
  const fn = missed.length;
  const classCorrect = pairs.filter((p) => p.gt.cls === p.det.cls).length;
  const precision = tp + fp ? tp / (tp + fp) : truth.length === 0 && dets.length === 0 ? 1 : 0;
  const recall = tp + fn ? tp / (tp + fn) : 1;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    tp, fp, fn, classCorrect, precision, recall, f1,
    classAccuracy: truth.length ? classCorrect / truth.length : 1,
    matchedPairs: pairs, unmatchedDet, missed,
  };
}

export function perClass(truth: GroundTruthEvent[], m: MatchResult) {
  const out: Record<string, { gt: number; matched: number; classCorrect: number }> = {};
  for (const g of truth) {
    out[g.cls] ??= { gt: 0, matched: 0, classCorrect: 0 };
    out[g.cls].gt++;
  }
  for (const p of m.matchedPairs) {
    out[p.gt.cls].matched++;
    if (p.gt.cls === p.det.cls) out[p.gt.cls].classCorrect++;
  }
  return out as Record<EventClass, { gt: number; matched: number; classCorrect: number }>;
}
