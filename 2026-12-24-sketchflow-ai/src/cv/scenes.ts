// Procedural messy-whiteboard scene generator (pure TS, deterministic, no DOM needed).
// Renders hand-drawn-looking flowchart sketches at 480x320 RGBA with wobble, lighting
// artefacts (shadows, glare, vignette), faded dry-erase ink and dust specks.

export const W = 480;
export const H = 320;

export type ShapeType = "terminal" | "process" | "decision" | "io";

export interface GTNode {
  id: string;
  type: ShapeType;
  label: string;
  cx: number;
  cy: number;
  w: number;
  h: number;
  bbox: [number, number, number, number]; // x0,y0,x1,y1
}
export interface GTEdge {
  from: string;
  to: string;
}
export interface Scene {
  id: string;
  name: string;
  artefact: string;
  seed: number;
  rgba: Uint8ClampedArray;
  nodes: GTNode[];
  edges: GTEdge[];
}

type Pt = [number, number];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Raster {
  data = new Float32Array(W * H * 3); // ink darkness 0..1 per channel handled later
  ink = new Float32Array(W * H); // ink coverage
  constructor() {}
  stamp(x: number, y: number, r: number, strength: number) {
    const x0 = Math.max(0, Math.floor(x - r - 1)), x1 = Math.min(W - 1, Math.ceil(x + r + 1));
    const y0 = Math.max(0, Math.floor(y - r - 1)), y1 = Math.min(H - 1, Math.ceil(y + r + 1));
    for (let yy = y0; yy <= y1; yy++) {
      for (let xx = x0; xx <= x1; xx++) {
        const d = Math.hypot(xx - x, yy - y);
        const cov = Math.max(0, Math.min(1, r + 0.5 - d));
        if (cov <= 0) continue;
        const i = yy * W + xx;
        const v = cov * strength;
        if (v > this.ink[i]) this.ink[i] = v;
      }
    }
  }
  line(a: Pt, b: Pt, r: number, strength: number) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(len * 2));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      this.stamp(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, r, strength);
    }
  }
}

// ---------- tiny 3x5 bitmap font for node labels ----------
const FONT: Record<string, string[]> = {
  A: ["010", "101", "111", "101", "101"], B: ["110", "101", "110", "101", "110"],
  C: ["011", "100", "100", "100", "011"], D: ["110", "101", "101", "101", "110"],
  E: ["111", "100", "110", "100", "111"], F: ["111", "100", "110", "100", "100"],
  G: ["011", "100", "101", "101", "011"], H: ["101", "101", "111", "101", "101"],
  I: ["111", "010", "010", "010", "111"], J: ["001", "001", "001", "101", "010"],
  K: ["101", "101", "110", "101", "101"], L: ["100", "100", "100", "100", "111"],
  M: ["101", "111", "111", "101", "101"], N: ["101", "111", "111", "111", "101"],
  O: ["010", "101", "101", "101", "010"], P: ["110", "101", "110", "100", "100"],
  Q: ["010", "101", "101", "111", "011"], R: ["110", "101", "110", "101", "101"],
  S: ["011", "100", "010", "001", "110"], T: ["111", "010", "010", "010", "010"],
  U: ["101", "101", "101", "101", "111"], V: ["101", "101", "101", "101", "010"],
  W: ["101", "101", "111", "111", "101"], X: ["101", "101", "010", "101", "101"],
  Y: ["101", "101", "010", "010", "010"], Z: ["111", "001", "010", "100", "111"],
  "0": ["111", "101", "101", "101", "111"], "1": ["010", "110", "010", "010", "111"],
  "2": ["110", "001", "010", "100", "111"], "3": ["110", "001", "010", "001", "110"],
  "4": ["101", "101", "111", "001", "001"], "5": ["111", "100", "110", "001", "110"],
  "6": ["011", "100", "111", "101", "111"], "7": ["111", "001", "010", "010", "010"],
  "8": ["111", "101", "111", "101", "111"], "9": ["111", "101", "111", "001", "110"],
  "?": ["110", "001", "010", "000", "010"], "/": ["001", "001", "010", "100", "100"],
  "-": ["000", "000", "111", "000", "000"], " ": ["000", "000", "000", "000", "000"],
};

function drawText(r: Raster, text: string, cx: number, cy: number, strength: number, rng: () => number) {
  const chars = text.toUpperCase().split("");
  const scale = 2;
  const cw = 4 * scale; // 3 cols + 1 gap
  const totalW = chars.length * cw - scale;
  let x = cx - totalW / 2;
  const y = cy - (5 * scale) / 2;
  for (const ch of chars) {
    const g = FONT[ch] ?? FONT[" "];
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 3; col++) {
        if (g[row][col] === "1") {
          const px = x + col * scale + scale / 2 + (rng() - 0.5) * 0.6;
          const py = y + row * scale + scale / 2 + (rng() - 0.5) * 0.6;
          r.stamp(px, py, 0.95, strength * 0.9);
        }
      }
    }
    x += cw;
  }
}

// ---------- geometry helpers ----------
function wobblePolyline(pts: Pt[], rng: () => number, amp: number, closed: boolean, step = 3): Pt[] {
  // densify + apply smooth perpendicular wobble
  const out: Pt[] = [];
  const n = pts.length;
  const segs = closed ? n : n - 1;
  const phase = rng() * Math.PI * 2;
  const freq = 0.05 + rng() * 0.05;
  let dist = 0;
  for (let s = 0; s < segs; s++) {
    const a = pts[s], b = pts[(s + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.round(len / step));
    const nx = -(b[1] - a[1]) / (len || 1), ny = (b[0] - a[0]) / (len || 1);
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const d = dist + len * t;
      const w = amp * (Math.sin(d * freq + phase) * 0.7 + (rng() - 0.5) * 0.6);
      out.push([a[0] + (b[0] - a[0]) * t + nx * w, a[1] + (b[1] - a[1]) * t + ny * w]);
    }
    dist += len;
  }
  if (!closed) out.push(pts[n - 1]);
  else out.push([out[0][0], out[0][1]]);
  return out;
}

function shapePolygon(type: ShapeType, cx: number, cy: number, w: number, h: number, rng: () => number): Pt[] {
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  if (type === "process") {
    const j = () => (rng() - 0.5) * 3; // hand-drawn corner jitter
    return [[x0 + j(), y0 + j()], [x1 + j(), y0 + j()], [x1 + j(), y1 + j()], [x0 + j(), y1 + j()]];
  }
  if (type === "decision") {
    const j = () => (rng() - 0.5) * 3;
    return [[cx + j(), y0 + j()], [x1 + j(), cy + j()], [cx + j(), y1 + j()], [x0 + j(), cy + j()]];
  }
  if (type === "io") {
    const s = w * 0.16;
    const j = () => (rng() - 0.5) * 2.5;
    return [[x0 + s + j(), y0 + j()], [x1 + j(), y0 + j()], [x1 - s + j(), y1 + j()], [x0 + j(), y1 + j()]];
  }
  // terminal: pill / oval
  const pts: Pt[] = [];
  const r = h / 2;
  const straight = Math.max(0, w / 2 - r);
  const N = 14;
  for (let i = 0; i <= N; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / N;
    pts.push([cx + straight + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  for (let i = 0; i <= N; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / N;
    pts.push([cx - straight + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

function bboxOf(pts: Pt[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
}

function insidePolygon(px: number, py: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Ray from (cx,cy) towards (tx,ty): distance from centre to polygon boundary. */
function exitDistance(poly: Pt[], cx: number, cy: number, tx: number, ty: number): number {
  const dx = tx - cx, dy = ty - cy;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  let t = 0;
  while (t < 200) {
    if (!insidePolygon(cx + ux * t, cy + uy * t, poly) && t > 0) return t;
    t += 0.5;
  }
  return t;
}

interface NodeSpec { id: string; type: ShapeType; label: string; cx: number; cy: number; w: number; h: number; }
interface EdgeSpec { from: string; to: string; via?: Pt[]; }
type Lighting = (x: number, y: number) => [number, number, number]; // multiplicative per channel

interface SceneSpec {
  id: string; name: string; artefact: string; seed: number;
  nodes: NodeSpec[]; edges: EdgeSpec[];
  lighting: Lighting;
  inkStrength: number; // 1 = fresh marker, lower = faded dry-erase
  specks: number;
  inkBreaks: number; // probability of tiny stroke skips
}

function renderScene(spec: SceneSpec): Scene {
  const rng = mulberry32(spec.seed);
  const ras = new Raster();
  const polys = new Map<string, Pt[]>();
  const gt: GTNode[] = [];
  const strength = spec.inkStrength;

  for (const n of spec.nodes) {
    const poly = shapePolygon(n.type, n.cx, n.cy, n.w, n.h, rng);
    polys.set(n.id, poly);
    const stroke = wobblePolyline(poly, rng, 1.1, true);
    const thick = 1.35 + rng() * 0.4;
    for (let i = 0; i < stroke.length - 1; i++) {
      if (rng() < spec.inkBreaks) continue; // tiny dry-erase skip, bridged by closing
      ras.line(stroke[i], stroke[i + 1], thick, strength * (0.85 + rng() * 0.15));
    }
    // hand-drawn shapes often overshoot the closing corner: harmless
    drawText(ras, n.label, n.cx, n.cy, strength, rng);
    gt.push({ id: n.id, type: n.type, label: n.label, cx: n.cx, cy: n.cy, w: n.w, h: n.h, bbox: bboxOf(poly) });
  }

  for (const e of spec.edges) {
    const a = spec.nodes.find((n) => n.id === e.from)!;
    const b = spec.nodes.find((n) => n.id === e.to)!;
    const pa = polys.get(e.from)!, pb = polys.get(e.to)!;
    const path: Pt[] = [[a.cx, a.cy], ...(e.via ?? []), [b.cx, b.cy]];
    // trim start to source boundary + gap
    const s1 = path[1], e1 = path[path.length - 2];
    const da = exitDistance(pa, a.cx, a.cy, s1[0], s1[1]) + 8;
    const db = exitDistance(pb, b.cx, b.cy, e1[0], e1[1]) + 8;
    const dirA: Pt = [(s1[0] - a.cx), (s1[1] - a.cy)];
    const la = Math.hypot(dirA[0], dirA[1]) || 1;
    const start: Pt = [a.cx + (dirA[0] / la) * da, a.cy + (dirA[1] / la) * da];
    const dirB: Pt = [(e1[0] - b.cx), (e1[1] - b.cy)];
    const lb = Math.hypot(dirB[0], dirB[1]) || 1;
    const end: Pt = [b.cx + (dirB[0] / lb) * db, b.cy + (dirB[1] / lb) * db];
    const pts: Pt[] = [start, ...(e.via ?? []), end];
    const stroke = wobblePolyline(pts, rng, 0.9, false, 3);
    for (let i = 0; i < stroke.length - 1; i++) ras.line(stroke[i], stroke[i + 1], 1.25, strength * 0.95);
    // arrowhead at end: two wings going backwards
    const tip = stroke[stroke.length - 1];
    const prev = stroke[Math.max(0, stroke.length - 4)];
    const ang = Math.atan2(tip[1] - prev[1], tip[0] - prev[0]);
    const L = 11;
    for (const off of [Math.PI * 0.82, -Math.PI * 0.82]) {
      const wEnd: Pt = [tip[0] + L * Math.cos(ang + off), tip[1] + L * Math.sin(ang + off)];
      ras.line(tip, wEnd, 1.25, strength * 0.95);
    }
  }

  // dust specks / whiteboard marks
  for (let s = 0; s < spec.specks; s++) {
    const x = rng() * W, y = rng() * H;
    ras.stamp(x, y, 0.6 + rng() * 0.9, 0.35 + rng() * 0.35);
  }

  // compose RGBA: whiteboard base colour * lighting, then ink
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const [lr, lg, lb] = spec.lighting(x, y);
      const noise = (rng() - 0.5) * 7;
      const base = 236 + noise;
      const inkRGB = [38, 52, 110]; // blue dry-erase marker
      const cov = ras.ink[i];
      const px = i * 4;
      for (let c = 0; c < 3; c++) {
        const light = c === 0 ? lr : c === 1 ? lg : lb;
        const board = base * light;
        const inkc = inkRGB[c] * light + 20 * (1 - strength); // faded ink is lighter
        rgba[px + c] = board * (1 - cov) + inkc * cov;
      }
      rgba[px + 3] = 255;
    }
  }
  return { id: spec.id, name: spec.name, artefact: spec.artefact, seed: spec.seed, rgba, nodes: gt, edges: spec.edges.map((e) => ({ from: e.from, to: e.to })) };
}

const gauss = (x: number, y: number, cx: number, cy: number, s: number) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * s * s));

const SPECS: SceneSpec[] = [
  {
    id: "auth-jwt", name: "Auth & JWT Refresh", artefact: "Diagonal shadow gradient", seed: 1011,
    inkStrength: 1, specks: 25, inkBreaks: 0.015,
    lighting: (x, y) => { const t = (x / W) * 0.55 + (y / H) * 0.45; const v = 1 - 0.62 * Math.max(0, t - 0.25) / 0.75; return [v, v, v]; },
    nodes: [
      { id: "start", type: "terminal", label: "LOGIN", cx: 62, cy: 70, w: 84, h: 42 },
      { id: "creds", type: "io", label: "CREDS", cx: 222, cy: 70, w: 96, h: 44 },
      { id: "check", type: "decision", label: "JWT?", cx: 392, cy: 72, w: 96, h: 70 },
      { id: "api", type: "process", label: "API OK", cx: 392, cy: 240, w: 100, h: 50 },
      { id: "refresh", type: "process", label: "REFRESH", cx: 190, cy: 240, w: 104, h: 50 },
    ],
    edges: [
      { from: "start", to: "creds" },
      { from: "creds", to: "check" },
      { from: "check", to: "api" },
      { from: "api", to: "refresh" },
      { from: "refresh", to: "check", via: [[262, 160]] },
    ],
  },
  {
    id: "rag", name: "RAG Retrieval Pipeline", artefact: "Top-left glare + dim bottom corner", seed: 2022,
    inkStrength: 0.95, specks: 20, inkBreaks: 0.015,
    lighting: (x, y) => {
      const glare = 0.22 * gauss(x, y, 20, 10, 120);
      const dim = 1 - 0.6 * Math.max(0, ((x / W) + (y / H)) / 2 - 0.2) / 0.8;
      const v = Math.min(1.12, dim + glare);
      return [v, v, v * 1.01];
    },
    nodes: [
      { id: "query", type: "io", label: "QUERY", cx: 70, cy: 62, w: 96, h: 44 },
      { id: "embed", type: "process", label: "EMBED", cx: 240, cy: 62, w: 100, h: 48 },
      { id: "search", type: "process", label: "VECTOR", cx: 404, cy: 64, w: 100, h: 48 },
      { id: "score", type: "decision", label: "TOPK?", cx: 330, cy: 232, w: 100, h: 74 },
      { id: "answer", type: "terminal", label: "ANSWER", cx: 110, cy: 236, w: 110, h: 46 },
    ],
    edges: [
      { from: "query", to: "embed" },
      { from: "embed", to: "search" },
      { from: "search", to: "score" },
      { from: "score", to: "answer" },
    ],
  },
  {
    id: "cicd", name: "CI/CD Canary Rollout", artefact: "Warm uneven vignette", seed: 3033,
    inkStrength: 1, specks: 30, inkBreaks: 0.02,
    lighting: (x, y) => {
      const dx = (x - W / 2) / (W / 2), dy = (y - H / 2) / (H / 2);
      const r = Math.sqrt(dx * dx + dy * dy);
      const v = 1 - 0.5 * Math.min(1, r / 1.3) ** 1.5 - 0.08 * Math.sin(x * 0.03);
      return [v * 1.02, v * 0.97, v * 0.86];
    },
    nodes: [
      { id: "push", type: "terminal", label: "PUSH", cx: 62, cy: 66, w: 84, h: 42 },
      { id: "build", type: "process", label: "BUILD", cx: 222, cy: 66, w: 100, h: 48 },
      { id: "tests", type: "decision", label: "PASS?", cx: 392, cy: 68, w: 98, h: 72 },
      { id: "canary", type: "process", label: "CANARY", cx: 392, cy: 238, w: 104, h: 50 },
      { id: "promote", type: "terminal", label: "PROMOTE", cx: 150, cy: 238, w: 112, h: 46 },
    ],
    edges: [
      { from: "push", to: "build" },
      { from: "build", to: "tests" },
      { from: "tests", to: "canary" },
      { from: "canary", to: "promote" },
      { from: "tests", to: "build", via: [[305, 150]] },
    ],
  },
  {
    id: "payment", name: "Payment Retry + DLQ", artefact: "Faded dry-erase marker", seed: 4044,
    inkStrength: 0.5, specks: 22, inkBreaks: 0.03,
    lighting: (x, y) => { const v = 0.97 - 0.22 * (x / W) - 0.1 * gauss(x, y, 400, 300, 150); return [v, v, v]; },
    nodes: [
      { id: "pay", type: "io", label: "PAY REQ", cx: 72, cy: 70, w: 104, h: 44 },
      { id: "charge", type: "process", label: "CHARGE", cx: 240, cy: 70, w: 100, h: 48 },
      { id: "ok", type: "decision", label: "OK?", cx: 400, cy: 72, w: 92, h: 72 },
      { id: "done", type: "terminal", label: "RECEIPT", cx: 400, cy: 240, w: 108, h: 46 },
      { id: "dlq", type: "process", label: "DLQ", cx: 150, cy: 240, w: 100, h: 50 },
    ],
    edges: [
      { from: "pay", to: "charge" },
      { from: "charge", to: "ok" },
      { from: "ok", to: "done" },
      { from: "ok", to: "charge", via: [[322, 150]] },
      { from: "charge", to: "dlq", via: [[200, 160]] },
    ],
  },
  {
    id: "incident", name: "Incident Triage Flow", artefact: "Dual-lamp shadow + whiteboard specks", seed: 5055,
    inkStrength: 0.9, specks: 140, inkBreaks: 0.02,
    lighting: (x, y) => {
      const lamp = 0.2 * gauss(x, y, 110, 40, 90) + 0.18 * gauss(x, y, 380, 50, 90);
      const shadow = 0.55 * Math.exp(-(((x - 245) / 70) ** 2)) * (0.6 + 0.4 * (y / H));
      const v = 0.98 + lamp - shadow;
      return [v, v, v];
    },
    nodes: [
      { id: "alert", type: "terminal", label: "ALERT", cx: 60, cy: 60, w: 84, h: 42 },
      { id: "triage", type: "process", label: "TRIAGE", cx: 215, cy: 60, w: 96, h: 48 },
      { id: "sev", type: "decision", label: "SEV1?", cx: 385, cy: 62, w: 96, h: 72 },
      { id: "page", type: "process", label: "PAGE", cx: 400, cy: 170, w: 92, h: 44 },
      { id: "ticket", type: "io", label: "TICKET", cx: 372, cy: 268, w: 110, h: 44 },
      { id: "post", type: "terminal", label: "REVIEW", cx: 110, cy: 240, w: 104, h: 46 },
    ],
    edges: [
      { from: "alert", to: "triage" },
      { from: "triage", to: "sev" },
      { from: "sev", to: "page" },
      { from: "page", to: "ticket" },
      { from: "sev", to: "ticket", via: [[462, 118], [466, 268]] },
      { from: "ticket", to: "post" },
    ],
  },
];

export const SCENE_LIST = SPECS.map((s) => ({ id: s.id, name: s.name, artefact: s.artefact }));

export function renderSceneById(id: string): Scene {
  const spec = SPECS.find((s) => s.id === id) ?? SPECS[0];
  return renderScene(spec);
}

export function renderAllScenes(): Scene[] {
  return SPECS.map(renderScene);
}
