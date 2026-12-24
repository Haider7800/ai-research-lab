import type { PipelineResult, ShapeType } from "./pipeline";
import type { Scene } from "./scenes";

export interface SceneScore {
  scene: string;
  gtNodes: number;
  detectedNodes: number;
  matchedNodes: number;
  correctShapes: number;
  shapeAccuracy: number; // correctShapes / gtNodes
  shapePrecision: number;
  shapeRecall: number;
  shapeF1: number;
  falseBlobs: number; // detected "nodes" not matching any GT node (shadow/glare blobs, loop artefacts)
  gtEdges: number;
  detectedEdges: number;
  correctDirectedEdges: number;
  arrowAccuracy: number;
  undirectedEdgeRecall: number; // edges recovered ignoring direction (diagnostic)
  perType: Record<string, { gt: number; correct: number }>;
  confusion: string[];
}

type Box = [number, number, number, number];
export function iou(a: Box, b: Box): number {
  const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[2], b[2]), y1 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x1 - x0 + 1) * Math.max(0, y1 - y0 + 1);
  const ua = (a[2] - a[0] + 1) * (a[3] - a[1] + 1) + (b[2] - b[0] + 1) * (b[3] - b[1] + 1) - inter;
  return ua > 0 ? inter / ua : 0;
}

export function scoreScene(scene: Scene, res: PipelineResult): SceneScore {
  // greedy one-to-one matching by IoU (threshold 0.3)
  const pairs: { g: number; d: number; iou: number }[] = [];
  scene.nodes.forEach((g, gi) => res.nodes.forEach((d, di) => { const v = iou(g.bbox, d.bbox); if (v >= 0.3) pairs.push({ g: gi, d: di, iou: v }); }));
  pairs.sort((a, b) => b.iou - a.iou);
  const gMatch = new Map<number, number>();
  const dUsed = new Set<number>();
  for (const p of pairs) {
    if (gMatch.has(p.g) || dUsed.has(p.d)) continue;
    gMatch.set(p.g, p.d);
    dUsed.add(p.d);
  }
  let correct = 0;
  const perType: Record<string, { gt: number; correct: number }> = {};
  const confusion: string[] = [];
  scene.nodes.forEach((g, gi) => {
    perType[g.type] ??= { gt: 0, correct: 0 };
    perType[g.type].gt++;
    const di = gMatch.get(gi);
    if (di !== undefined && res.nodes[di].type === g.type) { correct++; perType[g.type].correct++; }
    else confusion.push(`${g.id}(${g.type})->${di === undefined ? "missed" : res.nodes[di].type}`);
  });
  const falseBlobs = res.nodes.length - dUsed.size;
  const precision = res.nodes.length ? correct / res.nodes.length : 0;
  const recall = scene.nodes.length ? correct / scene.nodes.length : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;

  const gtToDet = new Map<string, string>();
  scene.nodes.forEach((g, gi) => { const di = gMatch.get(gi); if (di !== undefined) gtToDet.set(g.id, res.nodes[di].id); });
  let correctEdges = 0, undirected = 0;
  for (const e of scene.edges) {
    const a = gtToDet.get(e.from), b = gtToDet.get(e.to);
    if (!a || !b) continue;
    if (res.edges.some((p) => p.from === a && p.to === b)) correctEdges++;
    if (res.edges.some((p) => (p.from === a && p.to === b) || (p.from === b && p.to === a))) undirected++;
  }
  return {
    scene: scene.id,
    gtNodes: scene.nodes.length,
    detectedNodes: res.nodes.length,
    matchedNodes: gMatch.size,
    correctShapes: correct,
    shapeAccuracy: scene.nodes.length ? correct / scene.nodes.length : 0,
    shapePrecision: precision,
    shapeRecall: recall,
    shapeF1: f1,
    falseBlobs,
    gtEdges: scene.edges.length,
    detectedEdges: res.edges.length,
    correctDirectedEdges: correctEdges,
    arrowAccuracy: scene.edges.length ? correctEdges / scene.edges.length : 0,
    undirectedEdgeRecall: scene.edges.length ? undirected / scene.edges.length : 0,
    perType,
    confusion,
  };
}

export function aggregate(scores: SceneScore[]) {
  const sum = (f: (s: SceneScore) => number) => scores.reduce((a, s) => a + f(s), 0);
  const gtNodes = sum((s) => s.gtNodes), det = sum((s) => s.detectedNodes), correct = sum((s) => s.correctShapes);
  const precision = det ? correct / det : 0;
  const recall = gtNodes ? correct / gtNodes : 0;
  const perType: Record<string, { gt: number; correct: number }> = {};
  for (const s of scores) for (const [k, v] of Object.entries(s.perType)) { perType[k] ??= { gt: 0, correct: 0 }; perType[k].gt += v.gt; perType[k].correct += v.correct; }
  const gtEdges = sum((s) => s.gtEdges), correctEdges = sum((s) => s.correctDirectedEdges);
  return {
    gtNodes,
    detectedNodes: det,
    matchedNodes: sum((s) => s.matchedNodes),
    correctShapes: correct,
    shapeAccuracy: recall,
    shapePrecision: precision,
    shapeRecall: recall,
    shapeF1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    falseBlobs: sum((s) => s.falseBlobs),
    gtEdges,
    detectedEdges: sum((s) => s.detectedEdges),
    correctDirectedEdges: correctEdges,
    arrowAccuracy: gtEdges ? correctEdges / gtEdges : 0,
    undirectedEdgeRecall: gtEdges ? sum((s) => s.undirectedEdgeRecall * s.gtEdges) / gtEdges : 0,
    perType: perType as Record<ShapeType, { gt: number; correct: number }>,
  };
}
