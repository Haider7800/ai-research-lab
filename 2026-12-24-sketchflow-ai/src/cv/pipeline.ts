// SketchFlow AI — client-side computer-vision pipelines operating directly on RGBA pixels.
//  * naivePipeline:      global Otsu threshold + connected-component boxes + aspect-ratio heuristic.
//  * sketchflowPipeline: 4 stages — Bradley-Roth integral binarization, morphological closing + CCL
//                        with hole-based node/connector separation, RDP polygon shape classification,
//                        arrowhead-wing directionality + directed graph topology (SVG + Mermaid).

export type ShapeType = "terminal" | "process" | "decision" | "io";

export interface DetectedNode {
  id: string;
  type: ShapeType;
  label: string;
  bbox: [number, number, number, number];
  cx: number;
  cy: number;
  descriptors?: Record<string, number>;
}
export interface DetectedEdge {
  from: string;
  to: string;
  directed: boolean;
  headScore?: [number, number];
}
export interface StageTimes { binarize: number; morph: number; classify: number; graph: number; total: number; }
export interface PipelineResult {
  name: string;
  width: number;
  height: number;
  binary: Uint8Array; // 1 = ink
  nodes: DetectedNode[];
  edges: DetectedEdge[];
  falseBlobs: number; // components that are neither nodes nor plausible connectors (shadow blobs / junk)
  timings: StageTimes;
  svg: string;
  mermaid: string;
  debug?: Record<string, unknown>;
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

// ------------------------------------------------------------------ utils
function luminance(rgba: Uint8ClampedArray, n: number): Float32Array {
  const g = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) g[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  return g;
}

interface Comp {
  pixels: number[];
  area: number;
  x0: number; y0: number; x1: number; y1: number;
}
function connectedComponents(mask: Uint8Array, w: number, h: number, eight = true): { labels: Int32Array; comps: Comp[] } {
  const labels = new Int32Array(w * h).fill(-1);
  const comps: Comp[] = [];
  const stack = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || labels[i] >= 0) continue;
    const id = comps.length;
    const c: Comp = { pixels: [], area: 0, x0: w, y0: h, x1: 0, y1: 0 };
    let sp = 0;
    stack[sp++] = i;
    labels[i] = id;
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % w, y = (p / w) | 0;
      c.pixels.push(p);
      c.area++;
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (!eight && dx !== 0 && dy !== 0) continue;
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (mask[q] && labels[q] < 0) { labels[q] = id; stack[sp++] = q; }
        }
      }
    }
    comps.push(c);
  }
  return { labels, comps };
}

export function otsuThreshold(g: Float32Array): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < g.length; i++) hist[Math.max(0, Math.min(255, Math.round(g[i])))]++;
  const total = g.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 0, thr = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

// ================================================================== NAIVE BASELINE
export function naivePipeline(rgba: Uint8ClampedArray, w: number, h: number): PipelineResult {
  const t0 = now();
  const g = luminance(rgba, w * h);
  const thr = otsuThreshold(g);
  const bin = new Uint8Array(w * h);
  for (let i = 0; i < bin.length; i++) bin[i] = g[i] <= thr ? 1 : 0;
  const t1 = now();
  const { comps } = connectedComponents(bin, w, h, true);
  const t2 = now();
  const nodes: DetectedNode[] = [];
  const connComps: Comp[] = [];
  let junk = 0;
  for (const c of comps) {
    const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
    if (c.area < 12) { junk++; continue; }
    const fill = c.area / (bw * bh);
    // heuristic: node = biggish box with moderate fill; connectors are thin/elongated
    if (bw >= 34 && bh >= 24 && fill >= 0.12 && fill <= 0.95) {
      const aspect = bw / bh;
      let type: ShapeType;
      if (aspect >= 2.05) type = "terminal";
      else if (aspect >= 1.55) type = "io";
      else if (fill < 0.3) type = "decision";
      else type = "process";
      nodes.push({ id: "", type, label: "", bbox: [c.x0, c.y0, c.x1, c.y1], cx: (c.x0 + c.x1) / 2, cy: (c.y0 + c.y1) / 2 });
    } else if (Math.max(bw, bh) >= 14 && fill < 0.5) {
      connComps.push(c);
    } else junk++;
  }
  nodes.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
  nodes.forEach((n, i) => { n.id = "N" + (i + 1); n.label = `${n.type}_${i + 1}`; });
  const t3 = now();
  // connectors: assume reading-order direction (no arrowhead analysis)
  const edges: DetectedEdge[] = [];
  const distToBox = (x: number, y: number, b: [number, number, number, number]) => {
    const dx = Math.max(b[0] - x, 0, x - b[2]);
    const dy = Math.max(b[1] - y, 0, y - b[3]);
    return Math.hypot(dx, dy);
  };
  for (const c of connComps) {
    // endpoints = bbox corner extremes along principal direction: use farthest pair of pixels (approx via extremes)
    let pMin = c.pixels[0], pMax = c.pixels[0];
    const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
    const horiz = bw >= bh;
    for (const p of c.pixels) {
      const v = horiz ? p % w : (p / w) | 0;
      const vMin = horiz ? pMin % w : (pMin / w) | 0;
      const vMax = horiz ? pMax % w : (pMax / w) | 0;
      if (v < vMin) pMin = p;
      if (v > vMax) pMax = p;
    }
    const ends = [pMin, pMax].map((p) => [p % w, (p / w) | 0]);
    const near = ends.map(([x, y]) => {
      let best = -1, bd = 30;
      nodes.forEach((n, i) => { const d = distToBox(x, y, n.bbox); if (d < bd) { bd = d; best = i; } });
      return best;
    });
    if (near[0] < 0 || near[1] < 0 || near[0] === near[1]) continue;
    const a = nodes[near[0]], b = nodes[near[1]];
    // reading order: left->right, or top->bottom if vertically aligned
    const forward = Math.abs(a.cx - b.cx) > 20 ? a.cx < b.cx : a.cy < b.cy;
    const from = forward ? a.id : b.id, to = forward ? b.id : a.id;
    if (!edges.some((e) => (e.from === from && e.to === to) || (e.from === to && e.to === from))) edges.push({ from, to, directed: true });
  }
  const t4 = now();
  const res: PipelineResult = {
    name: "Naive Global Threshold", width: w, height: h, binary: bin, nodes, edges, falseBlobs: junk,
    timings: { binarize: t1 - t0, morph: t2 - t1, classify: t3 - t2, graph: t4 - t3, total: t4 - t0 },
    svg: "", mermaid: "", debug: { otsu: thr },
  };
  res.svg = renderSVG(res);
  res.mermaid = toMermaid(res);
  return res;
}

// ================================================================== SKETCHFLOW
export interface SketchFlowOptions { window?: number; t?: number; closeIters?: number; debug?: boolean; }

/** Stage 1: Bradley-Roth adaptive threshold using an integral image (summed-area table). */
export function bradleyRoth(g: Float32Array, w: number, h: number, S: number, t: number): Uint8Array {
  const iw = w + 1;
  const integ = new Float64Array(iw * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      rowSum += g[y * w + x];
      integ[(y + 1) * iw + x + 1] = integ[y * iw + x + 1] + rowSum;
    }
  }
  const out = new Uint8Array(w * h);
  const half = S >> 1;
  const k = 1 - t;
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - half), y1 = Math.min(h - 1, y + half);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - half), x1 = Math.min(w - 1, x + half);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum = integ[(y1 + 1) * iw + x1 + 1] - integ[y0 * iw + x1 + 1] - integ[(y1 + 1) * iw + x0] + integ[y0 * iw + x0];
      out[y * w + x] = g[y * w + x] * count < sum * k ? 1 : 0;
    }
  }
  return out;
}

function dilate3(m: Uint8Array, w: number, h: number): Uint8Array {
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    tmp[i] = m[i] || (x > 0 && m[i - 1]) || (x < w - 1 && m[i + 1]) ? 1 : 0;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    out[i] = tmp[i] || (y > 0 && tmp[i - w]) || (y < h - 1 && tmp[i + w]) ? 1 : 0;
  }
  return out;
}
function erode3(m: Uint8Array, w: number, h: number): Uint8Array {
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    tmp[i] = m[i] && (x === 0 || m[i - 1]) && (x === w - 1 || m[i + 1]) ? 1 : 0;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    out[i] = tmp[i] && (y === 0 || tmp[i - w]) && (y === h - 1 || tmp[i + w]) ? 1 : 0;
  }
  return out;
}
export function close3(m: Uint8Array, w: number, h: number, iters = 1): Uint8Array {
  let d = m;
  for (let i = 0; i < iters; i++) d = dilate3(d, w, h);
  for (let i = 0; i < iters; i++) d = erode3(d, w, h);
  return d;
}

type Pt = [number, number];

/** Moore-neighbour boundary tracing of the outer contour of a binary blob mask. */
function traceContour(mask: Uint8Array, w: number, h: number, start: number): Pt[] {
  const sx = start % w, sy = (start / w) | 0;
  const nbr = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  const contour: Pt[] = [[sx, sy]];
  let cx = sx, cy = sy;
  let dir = 6; // came from above-ish; start searching
  const maxSteps = w * h * 2;
  for (let step = 0; step < maxSteps; step++) {
    let found = false;
    // start search from the pixel clockwise-before the backtrack direction
    const startDir = (dir + 6) % 8; // dir points from previous to current; backtrack = dir+4; start = backtrack - 2
    for (let k = 0; k < 8; k++) {
      const d = (startDir + k) % 8;
      const nx = cx + nbr[d][0], ny = cy + nbr[d][1];
      if (inside(nx, ny)) {
        cx = nx; cy = ny; dir = d; found = true; break;
      }
    }
    if (!found) break; // isolated pixel
    if (cx === sx && cy === sy) {
      // check if next would repeat second point -> closed
      break;
    }
    contour.push([cx, cy]);
  }
  return contour;
}

export function rdp(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = 1; keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-9;
    let maxD = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > eps && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

function polygonArea(p: Pt[]): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] + p[i][0]) * (p[j][1] - p[i][1]);
  return Math.abs(a / 2);
}

interface HoleInfo { pixels: number[]; area: number; x0: number; y0: number; x1: number; y1: number; touchesBorder: boolean; }

export function sketchflowPipeline(rgba: Uint8ClampedArray, w: number, h: number, opts: SketchFlowOptions = {}): PipelineResult {
  const S = opts.window ?? 31;
  const tParam = opts.t ?? 0.12;
  const t0 = now();
  const g = luminance(rgba, w * h);
  const raw = bradleyRoth(g, w, h, S, tParam);
  const t1 = now();

  // ---------- Stage 2: closing + CCL + hole analysis ----------
  const closed = close3(raw, w, h, opts.closeIters ?? 1);
  // background components (4-connected so thin diagonal strokes still separate regions)
  const bg = new Uint8Array(w * h);
  for (let i = 0; i < bg.length; i++) bg[i] = closed[i] ? 0 : 1;
  const { labels: bgLabels, comps: bgComps } = connectedComponents(bg, w, h, false);
  const holes: HoleInfo[] = bgComps.map((c) => ({
    pixels: c.pixels, area: c.area, x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1,
    touchesBorder: c.x0 === 0 || c.y0 === 0 || c.x1 === w - 1 || c.y1 === h - 1,
  }));
  const { comps: fgComps } = connectedComponents(closed, w, h, true);
  const t2 = now();

  // ---------- Stage 3: node candidates from enclosed holes + shape classification ----------
  interface NodeCand { holeIdx: number; bbox: [number, number, number, number]; cx: number; cy: number; mask: Uint8Array; area: number; outline: Set<number>; cx0: number; cy0: number; }
  const cands: NodeCand[] = [];
  const enclosedBy = new Int32Array(fgComps.length).fill(0);
  void enclosedBy;
  for (let hi = 0; hi < holes.length; hi++) {
    const hole = holes[hi];
    if (hole.touchesBorder) continue;
    const bw = hole.x1 - hole.x0 + 1, bh = hole.y1 - hole.y0 + 1;
    if (hole.area < 220 || bw < 24 || bh < 16) continue; // letter counters / tiny loops
    // filled mask = hole + its enclosing outline (dilate hole by 3px and keep ink)
    const fx0 = Math.max(0, hole.x0 - 6), fy0 = Math.max(0, hole.y0 - 6);
    const fx1 = Math.min(w - 1, hole.x1 + 6), fy1 = Math.min(h - 1, hole.y1 + 6);
    const mw = fx1 - fx0 + 1, mh = fy1 - fy0 + 1;
    const mask = new Uint8Array(mw * mh);
    for (const p of hole.pixels) mask[(Math.floor(p / w) - fy0) * mw + ((p % w) - fx0)] = 1;
    // iterative dilation restricted to ink (outline thickness ~3-4 px)
    let frontier: number[] = [];
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) if (mask[y * mw + x]) frontier.push(y * mw + x);
    const outline = new Set<number>();
    for (let it = 0; it < 5; it++) {
      const next: number[] = [];
      for (const p of frontier) {
        const x = p % mw, y = (p / mw) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= mw || yy >= mh) continue;
          const q = yy * mw + xx;
          if (mask[q]) continue;
          const gi = (yy + fy0) * w + (xx + fx0);
          if (closed[gi]) { mask[q] = 1; next.push(q); outline.add(gi); }
        }
      }
      frontier = next;
    }
    // also fill label ink inside the hole: already included since mask starts from hole pixels.
    let x0 = mw, y0 = mh, x1 = 0, y1 = 0, area = 0;
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) if (mask[y * mw + x]) { area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    cands.push({ holeIdx: hi, bbox: [x0 + fx0, y0 + fy0, x1 + fx0, y1 + fy0], cx: 0, cy: 0, cx0: 0, cy0: 0, mask, area, outline });
    (cands[cands.length - 1] as NodeCand & { mw?: number; mh?: number; fx0?: number; fy0?: number }).mw = mw;
    (cands[cands.length - 1] as any).mh = mh;
    (cands[cands.length - 1] as any).fx0 = fx0;
    (cands[cands.length - 1] as any).fy0 = fy0;
    cands[cands.length - 1].cx0 = (cands[cands.length - 1].bbox[0] + cands[cands.length - 1].bbox[2]) / 2;
    cands[cands.length - 1].cy0 = (cands[cands.length - 1].bbox[1] + cands[cands.length - 1].bbox[3]) / 2;
  }

  for (let i = cands.length - 1; i >= 0; i--) {
    const a = cands[i];
    const containsOther = cands.some((b, j) => j !== i && b.cx0 > a.bbox[0] && b.cx0 < a.bbox[2] && b.cy0 > a.bbox[1] && b.cy0 < a.bbox[3] && b.area < a.area);
    if (containsOther) cands.splice(i, 1);
  }

  const nodes: DetectedNode[] = [];
  const nodeOutline = new Uint8Array(w * h);
  const nodeInterior = new Int32Array(w * h).fill(-1);
  const candMasks: { mask: Uint8Array; mw: number; fx0: number; fy0: number }[] = [];
  for (const c of cands) {
    const anyc = c as any;
    const mw = anyc.mw, mh = anyc.mh, fx0 = anyc.fx0, fy0 = anyc.fy0;
    // find first mask pixel in raster order for tracing
    let start = -1;
    for (let i = 0; i < mw * mh; i++) if (c.mask[i]) { start = i; break; }
    const contour = traceContour(c.mask, mw, mh, start);
    const per = contourLength(contour);
    const eps = Math.max(2.0, 0.028 * per);
    // closed contour RDP: split at farthest point from start
    let far = 0, fd = -1;
    for (let i = 0; i < contour.length; i++) { const d = Math.hypot(contour[i][0] - contour[0][0], contour[i][1] - contour[0][1]); if (d > fd) { fd = d; far = i; } }
    const a = rdp(contour.slice(0, far + 1), eps);
    const b = rdp(contour.slice(far).concat([contour[0]]), eps);
    let poly = a.slice(0, -1).concat(b.slice(0, -1));
    poly = mergeCloseVertices(poly, eps * 1.2);
    const corners = poly.length;
    const [bx0, by0, bx1, by1] = c.bbox;
    const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;
    const A = c.area;
    const rectangularity = A / (bw * bh);
    const circularity = (4 * Math.PI * A) / (per * per);
    // diamond / rotated-Manhattan fill score: fraction of filled pixels inside the diamond inscribed in bbox
    const ccx = (bx0 + bx1) / 2, ccy = (by0 + by1) / 2;
    let inDiamond = 0, filled = 0;
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
      if (!c.mask[y * mw + x]) continue;
      filled++;
      const gx = x + fx0, gy = y + fy0;
      const m = Math.abs(gx - ccx) / (bw / 2) + Math.abs(gy - ccy) / (bh / 2);
      if (m <= 1.06) inDiamond++;
    }
    const diamondFill = filled ? inDiamond / filled : 0;
    // corner positions relative to bbox: are polygon vertices near bbox corners or edge midpoints?
    let cornerProx = 0, midProx = 0;
    for (const v of poly) {
      const nx = (v[0] + fx0 - bx0) / bw, ny = (v[1] + fy0 - by0) / bh;
      const dCorner = Math.min(...[[0, 0], [1, 0], [0, 1], [1, 1]].map(([px, py]) => Math.hypot(nx - px, ny - py)));
      const dMid = Math.min(...[[0.5, 0], [0.5, 1], [0, 0.5], [1, 0.5]].map(([px, py]) => Math.hypot(nx - px, ny - py)));
      if (dCorner < 0.2) cornerProx++;
      if (dMid < 0.2) midProx++;
    }
    // parallelogram: polygon has 4 vertices, top edge shifted horizontally relative to bottom edge, sides slanted same way
    let slant = 0;
    if (corners >= 4 && corners <= 6) {
      const vs = poly.map((v) => [v[0] + fx0, v[1] + fy0] as Pt);
      const top = vs.filter((v) => v[1] < ccy - bh * 0.25);
      const bot = vs.filter((v) => v[1] > ccy + bh * 0.25);
      if (top.length >= 2 && bot.length >= 2) {
        const topL = Math.min(...top.map((v) => v[0])), botL = Math.min(...bot.map((v) => v[0]));
        const topR = Math.max(...top.map((v) => v[0])), botR = Math.max(...bot.map((v) => v[0]));
        slant = ((topL - botL) + (topR - botR)) / 2 / bw;
      }
    }
    // end-taper: vertical extent of the filled shape in the outer 15% columns relative to the centre.
    // Rounded pill/oval ends taper strongly; rectangles and parallelograms keep full height to the edge.
    const colExtent = (xa: number, xb: number) => {
      let top = mh, bot = -1;
      for (let x = Math.max(0, xa); x <= Math.min(mw - 1, xb); x++) for (let y = 0; y < mh; y++) if (c.mask[y * mw + x]) { if (y < top) top = y; if (y > bot) bot = y; }
      return bot >= top ? bot - top + 1 : 0;
    };
    const lx0 = bx0 - fx0, lx1 = bx1 - fx0;
    const sideW = Math.max(2, Math.round(bw * 0.15));
    const leftExt = colExtent(lx0, lx0 + sideW), rightExt = colExtent(lx1 - sideW, lx1);
    const midExt = colExtent(lx0 + Math.round(bw * 0.42), lx0 + Math.round(bw * 0.58));
    const endTaper = midExt ? (leftExt + rightExt) / 2 / midExt : 1;
    // bbox-corner occupancy: fraction of filled pixels in the four corner patches (22% x 30% of bbox)
    let cornerOcc = 0;
    {
      const pw = Math.max(2, Math.round(bw * 0.22)), ph = Math.max(2, Math.round(bh * 0.3));
      let occ = 0, tot = 0;
      for (const [cx0, cy0] of [[bx0, by0], [bx1 - pw + 1, by0], [bx0, by1 - ph + 1], [bx1 - pw + 1, by1 - ph + 1]]) {
        for (let gy = cy0; gy < cy0 + ph; gy++) for (let gx = cx0; gx < cx0 + pw; gx++) {
          tot++;
          const mx = gx - fx0, my = gy - fy0;
          if (mx >= 0 && my >= 0 && mx < mw && my < mh && c.mask[my * mw + mx]) occ++;
        }
      }
      cornerOcc = tot ? occ / tot : 0;
    }

    let type: ShapeType;
    if (rectangularity < 0.68 && diamondFill > 0.93 && midProx >= 3 && cornerProx <= 1) type = "decision";
    else if (rectangularity < 0.72 && diamondFill > 0.9 && midProx > cornerProx) type = "decision";
    else if (cornerOcc < 0.72 && rectangularity > 0.7 && rectangularity < 0.9) type = Math.abs(slant) > 0.095 ? "io" : "terminal";
    else type = "process";

    const idx = nodes.length;
    nodes.push({
      id: "", type, label: "", bbox: c.bbox, cx: ccx, cy: ccy,
      descriptors: { rectangularity: r3(rectangularity), circularity: r3(circularity), diamondFill: r3(diamondFill), corners, cornerProx, midProx, slant: r3(slant), endTaper: r3(endTaper), cornerOcc: r3(cornerOcc), area: A },
    });
    for (const gi of c.outline) nodeOutline[gi] = idx + 1;
    for (const p of holes[c.holeIdx].pixels) nodeInterior[p] = idx;
    candMasks.push({ mask: c.mask, mw, fx0, fy0 });
  }
  nodes.forEach((n, i) => { n.id = "N" + (i + 1); });
  const t3 = now();

  // ---------- Stage 4: connectors, arrowheads, topology ----------
  // connector ink = closed ink minus node outlines minus ink inside node interiors, minus specks
  const conn = new Uint8Array(w * h);
  for (let i = 0; i < conn.length; i++) conn[i] = closed[i] && !nodeOutline[i] && nodeInterior[i] < 0 ? 1 : 0;
  // remove outline pixels that belong to node shapes but were missed: dilate node outlines by 1 and subtract? skip.
  const { labels: connLabels, comps: connComps } = connectedComponents(conn, w, h, true);
  // merge connector fragments: arrows may be split from their heads? heads are attached. Fragments from gaps remain separate -> group by proximity later.
  interface Frag { comp: Comp; }
  const frags: Frag[] = [];
  let specks = 0;
  for (const c of connComps) {
    const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
    if (c.area < 10 || Math.max(bw, bh) < 9) { specks++; continue; }
    frags.push({ comp: c });
  }
  // group fragments whose pixels are close (<= 7px) — bridges gaps left by broken marker strokes
  const parent = frags.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < frags.length; i++) for (let j = i + 1; j < frags.length; j++) {
    const a = frags[i].comp, b = frags[j].comp;
    if (a.x0 - 8 > b.x1 || b.x0 - 8 > a.x1 || a.y0 - 8 > b.y1 || b.y0 - 8 > a.y1) continue;
    let close = false;
    outer: for (const p of a.pixels) {
      const px = p % w, py = (p / w) | 0;
      for (const q of b.pixels) {
        if (Math.abs((q % w) - px) <= 7 && Math.abs(((q / w) | 0) - py) <= 7) { close = true; break outer; }
      }
    }
    if (close) parent[find(i)] = find(j);
  }
  const groups = new Map<number, number[]>();
  frags.forEach((f, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r)!.push(...f.comp.pixels); });

  const edges: DetectedEdge[] = [];
  let junkConn = 0;
  const edgeDebug: unknown[] = [];
  // distance transform-ish: distance from point to node boundary (outline pixels) — use bbox distance refined by outline
  const nodeDist = (x: number, y: number, ni: number) => {
    const b = nodes[ni].bbox;
    const dx = Math.max(b[0] - x, 0, x - b[2]);
    const dy = Math.max(b[1] - y, 0, y - b[3]);
    const outside = Math.hypot(dx, dy);
    if (outside > 0) return outside;
    // inside bbox: distance to bbox edge (shapes like diamonds have boundary inside bbox, ok approx)
    return 0;
  };
  for (const pixels of groups.values()) {
    if (pixels.length < 14) { junkConn++; continue; }
    // endpoints via graph distance: BFS from arbitrary pixel -> farthest A, BFS from A -> farthest B
    const set = new Set(pixels);
    const bfs = (src: number) => {
      const dist = new Map<number, number>();
      let q = [src]; dist.set(src, 0);
      let far = src;
      while (q.length) {
        const nq: number[] = [];
        for (const p of q) {
          const x = p % w, y = (p / w) | 0;
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
            if (!dx && !dy) continue;
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            const qq = yy * w + xx;
            if (set.has(qq) && !dist.has(qq)) { dist.set(qq, dist.get(p)! + 1); nq.push(qq); far = qq; }
          }
        }
        q = nq;
      }
      return { far, dist };
    };
    const A = bfs(pixels[0]).far;
    const rb = bfs(A);
    const B = rb.far;
    const ends = [A, B];
    // arrowhead score at each end: ink mass + lateral spread of pixels within radius R of the end,
    // measured in a band near the tip, relative to the shaft direction.
    const R = 15;
    const score = ends.map((E, ei) => {
      const ex = E % w, ey = (E / w) | 0;
      // local direction: from centroid of pixels in ring [R, 2R] toward end
      let sx = 0, sy = 0, sn = 0;
      const near: Pt[] = [];
      for (const p of pixels) {
        const x = p % w, y = (p / w) | 0;
        const d = Math.hypot(x - ex, y - ey);
        if (d <= R) near.push([x, y]);
        if (d > R * 0.8 && d <= R * 2.2) { sx += x; sy += y; sn++; }
      }
      let ux: number, uy: number;
      if (sn > 0) { ux = ex - sx / sn; uy = ey - sy / sn; }
      else { const O = ends[1 - ei]; ux = ex - (O % w); uy = ey - ((O / w) | 0); }
      const ul = Math.hypot(ux, uy) || 1; ux /= ul; uy /= ul;
      let mass = 0, spread = 0, back = 0;
      for (const [x, y] of near) {
        const vx = x - ex, vy = y - ey;
        const along = vx * ux + vy * uy; // negative = behind tip
        const lat = Math.abs(vx * uy - vy * ux);
        mass++;
        if (along < -1.5) { back++; if (lat > spread) spread = lat; }
      }
      return { mass, spread, back, ex, ey };
    });
    // snap endpoints to nearest nodes
    const snap = score.map((s) => {
      let best = -1, bd = 26;
      nodes.forEach((_, ni) => { const d = nodeDist(s.ex, s.ey, ni); if (d < bd) { bd = d; best = ni; } });
      return best;
    });
    if (snap[0] < 0 || snap[1] < 0 || snap[0] === snap[1]) { junkConn++; edgeDebug.push({ skip: true, snap, score }); continue; }
    const s0 = score[0].spread * 1.0 + score[0].mass * 0.08;
    const s1 = score[1].spread * 1.0 + score[1].mass * 0.08;
    const headIdx = s1 >= s0 ? 1 : 0;
    const to = nodes[snap[headIdx]].id;
    const from = nodes[snap[1 - headIdx]].id;
    edgeDebug.push({ s0: r3(s0), s1: r3(s1), spread: [r3(score[0].spread), r3(score[1].spread)], mass: [score[0].mass, score[1].mass], from, to });
    if (!edges.some((e) => e.from === from && e.to === to)) edges.push({ from, to, directed: true, headScore: [r3(s0), r3(s1)] });
  }
  // assign readable labels
  const counters: Record<string, number> = {};
  nodes.forEach((n) => { counters[n.type] = (counters[n.type] ?? 0) + 1; n.label = `${TYPE_NAMES[n.type]} ${counters[n.type]}`; });
  const t4 = now();

  const res: PipelineResult = {
    name: "SketchFlow 4-Stage CV", width: w, height: h, binary: closed, nodes, edges,
    falseBlobs: junkConn,
    timings: { binarize: t1 - t0, morph: t2 - t1, classify: t3 - t2, graph: t4 - t3, total: t4 - t0 },
    svg: "", mermaid: "",
  };
  if (opts.debug) res.debug = { edges: edgeDebug, holes: holes.length, frags: frags.length, specks, connLabelsUsed: connLabels.length };
  res.svg = renderSVG(res);
  res.mermaid = toMermaid(res);
  return res;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

function contourLength(c: Pt[]): number {
  let L = 0;
  for (let i = 1; i < c.length; i++) L += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]);
  if (c.length > 1) L += Math.hypot(c[0][0] - c[c.length - 1][0], c[0][1] - c[c.length - 1][1]);
  return L;
}
function mergeCloseVertices(p: Pt[], d: number): Pt[] {
  const out: Pt[] = [];
  for (const v of p) {
    if (out.length && Math.hypot(out[out.length - 1][0] - v[0], out[out.length - 1][1] - v[1]) < d) continue;
    out.push(v);
  }
  while (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < d) out.pop();
  return out;
}

export const TYPE_NAMES: Record<ShapeType, string> = { terminal: "Start/End", process: "Process", decision: "Decision", io: "Input/Output" };
export const TYPE_COLORS: Record<ShapeType, string> = { terminal: "#34d399", process: "#38bdf8", decision: "#fbbf24", io: "#c084fc" };

// ================================================================== SVG + Mermaid output
export function renderSVG(res: PipelineResult): string {
  const { nodes, edges, width: w, height: h } = res;
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">`);
  parts.push(`<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#e2e8f0"/></marker></defs>`);
  parts.push(`<rect width="${w}" height="${h}" fill="#0b1220"/>`);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const e of edges) {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b) continue;
    const [x1, y1, x2, y2] = clipLine(a, b);
    parts.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#e2e8f0" stroke-width="2" marker-end="url(#ah)"/>`);
  }
  for (const n of nodes) {
    const [x0, y0, x1, y1] = n.bbox;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, bw = x1 - x0, bh = y1 - y0;
    const col = TYPE_COLORS[n.type];
    const st = `fill="${col}22" stroke="${col}" stroke-width="2.2"`;
    if (n.type === "terminal") parts.push(`<rect x="${x0}" y="${y0}" width="${bw}" height="${bh}" rx="${bh / 2}" ${st}/>`);
    else if (n.type === "decision") parts.push(`<polygon points="${cx},${y0} ${x1},${cy} ${cx},${y1} ${x0},${cy}" ${st}/>`);
    else if (n.type === "io") { const s = bw * 0.16; parts.push(`<polygon points="${x0 + s},${y0} ${x1},${y0} ${x1 - s},${y1} ${x0},${y1}" ${st}/>`); }
    else parts.push(`<rect x="${x0}" y="${y0}" width="${bw}" height="${bh}" rx="3" ${st}/>`);
    parts.push(`<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-family="ui-monospace,monospace" font-size="11" fill="#f1f5f9">${escapeXml(n.label)}</text>`);
  }
  parts.push("</svg>");
  return parts.join("");
}

function clipLine(a: DetectedNode, b: DetectedNode): [number, number, number, number] {
  const dx = b.cx - a.cx, dy = b.cy - a.cy;
  const cut = (n: DetectedNode, sx: number, sy: number): [number, number] => {
    const [x0, y0, x1, y1] = n.bbox;
    const hw = (x1 - x0) / 2 + 3, hh = (y1 - y0) / 2 + 3;
    const tx = sx !== 0 ? hw / Math.abs(sx) : Infinity;
    const ty = sy !== 0 ? hh / Math.abs(sy) : Infinity;
    let t = Math.min(tx, ty);
    if (n.type === "decision") t = 1 / (Math.abs(sx) / hw + Math.abs(sy) / hh || 1);
    return [n.cx + sx * t, n.cy + sy * t];
  };
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L;
  const [x1, y1] = cut(a, ux, uy);
  const [x2, y2] = cut(b, -ux, -uy);
  return [x1, y1, x2, y2];
}

const escapeXml = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]!));

export function toMermaid(res: PipelineResult): string {
  const lines = ["flowchart LR"];
  const wrap = (n: DetectedNode) => {
    const id = n.id;
    const l = n.label;
    switch (n.type) {
      case "terminal": return `  ${id}(["${l}"])`;
      case "decision": return `  ${id}{"${l}"}`;
      case "io": return `  ${id}[/"${l}"/]`;
      default: return `  ${id}["${l}"]`;
    }
  };
  for (const n of res.nodes) lines.push(wrap(n));
  for (const e of res.edges) lines.push(`  ${e.from} --> ${e.to}`);
  if (!res.nodes.length) lines.push("  %% no shapes detected");
  return lines.join("\n");
}

/** Apply GT labels to detected nodes by spatial matching (demo visualisation only; does not affect metrics). */
export function labelWithGroundTruth(res: PipelineResult, gt: { label: string; cx: number; cy: number }[]): PipelineResult {
  for (const n of res.nodes) {
    let best: { label: string } | null = null, bd = 40;
    for (const g of gt) {
      const d = Math.hypot(g.cx - n.cx, g.cy - n.cy);
      if (d < bd) { bd = d; best = g; }
    }
    if (best) n.label = best.label;
  }
  res.svg = renderSVG(res);
  res.mermaid = toMermaid(res);
  return res;
}
