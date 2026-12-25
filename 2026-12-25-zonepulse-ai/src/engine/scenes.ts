// Deterministic seeded synthetic overhead-CCTV renderer with ground-truth trajectories.
import { PROC_W as W, PROC_H as H, SIM_FPS, type FrameTruth, type GtCrossing, type Scenario, type ZoneDef } from "./types";

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TRIP_X = 192;

const LEFT_ZONE: ZoneDef = {
  id: "left",
  name: "Left Hall",
  polygon: [{ x: 16, y: 16 }, { x: 176, y: 16 }, { x: 176, y: 200 }, { x: 16, y: 200 }],
  alertThreshold: 3,
  color: "#38bdf8",
};
const RIGHT_ZONE: ZoneDef = {
  id: "right",
  name: "Right Hall",
  polygon: [{ x: 208, y: 16 }, { x: 368, y: 16 }, { x: 368, y: 200 }, { x: 208, y: 200 }],
  alertThreshold: 3,
  color: "#a78bfa",
};
const QUEUE_ZONE: ZoneDef = {
  id: "queue",
  name: "Entry Queue",
  polygon: [{ x: 96, y: 24 }, { x: 180, y: 24 }, { x: 180, y: 196 }, { x: 96, y: 196 }],
  alertThreshold: 3,
  color: "#fbbf24",
};
const CHECKOUT_ZONE: ZoneDef = {
  id: "checkout",
  name: "Checkout Zone",
  polygon: [{ x: 206, y: 24 }, { x: 300, y: 24 }, { x: 300, y: 196 }, { x: 206, y: 196 }],
  alertThreshold: 3,
  color: "#34d399",
};

export const SCENARIOS: Scenario[] = [
  {
    id: "rush",
    name: "Rush-Hour Entry Gate",
    description: "Steady bidirectional IN/OUT flow with brief pillar occlusions.",
    seed: 1011,
    frames: 480,
    tripwire: { x: TRIP_X, deadband: 9 },
    zones: [LEFT_ZONE, RIGHT_ZONE],
    pillars: [{ x: 206, y: 0, w: 26, h: 104 }, { x: 150, y: 128, w: 26, h: 88 }],
    stressFlicker: false,
  },
  {
    id: "jitter",
    name: "Boundary-Jitter Hesitation",
    description: "People stop, pace and reverse right on the tripwire line.",
    seed: 2022,
    frames: 480,
    tripwire: { x: TRIP_X, deadband: 9 },
    zones: [LEFT_ZONE, RIGHT_ZONE],
    pillars: [],
    stressFlicker: false,
  },
  {
    id: "flicker",
    name: "Lighting Flicker & Cloud Shift",
    description: "Periodic ±22% global brightness jumps plus moving shadows while people cross.",
    seed: 3033,
    frames: 480,
    tripwire: { x: TRIP_X, deadband: 9 },
    zones: [LEFT_ZONE, RIGHT_ZONE],
    pillars: [],
    stressFlicker: true,
  },
  {
    id: "queue",
    name: "Queue Dwell & Crowd Surge",
    description: "Entry Queue + Checkout Zone with lingering dwell and occupancy alerts.",
    seed: 4044,
    frames: 600,
    tripwire: { x: TRIP_X, deadband: 9 },
    zones: [QUEUE_ZONE, CHECKOUT_ZONE],
    pillars: [],
    stressFlicker: false,
  },
  {
    id: "empty",
    name: "Empty Lobby Lighting Flicker (Control)",
    description: "Zero people, heavy lighting flicker — any detection or crossing is a false alarm.",
    seed: 5055,
    frames: 480,
    tripwire: { x: TRIP_X, deadband: 9 },
    zones: [LEFT_ZONE, RIGHT_ZONE],
    pillars: [],
    stressFlicker: true,
  },
];

interface PersonState {
  id: number;
  x: number;
  y: number;
  shirt: [number, number, number];
  active: boolean;
}

const SHIRTS: [number, number, number][] = [
  [196, 62, 58], [52, 96, 190], [226, 190, 70], [60, 150, 96], [170, 80, 170], [230, 230, 226], [40, 44, 60], [220, 120, 60],
];

/** Scripted actor used by the jitter and queue scenarios. */
interface Actor {
  id: number;
  keys: { t: number; x: number; y: number }[];
  shirt: [number, number, number];
}

function interp(keys: Actor["keys"], t: number): { x: number; y: number } | null {
  if (t < keys[0].t || t > keys[keys.length - 1].t) return null;
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i].t) {
      const a = keys[i - 1], b = keys[i];
      const u = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
      return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
    }
  }
  return null;
}

export class SceneRenderer {
  readonly scenario: Scenario;
  readonly rgba = new Uint8ClampedArray(W * H * 4);
  readonly crossings: GtCrossing[] = [];
  private bg = new Float32Array(W * H * 3);
  private rng: () => number;
  private noiseRng: () => number;
  private people: PersonState[] = [];
  private actors: Actor[] = [];
  private nextId = 1;
  private spawnTimer = 0;
  private prevSide = new Map<number, number>();
  private cumIn = 0;
  private cumOut = 0;
  frame = -1;

  constructor(scenario: Scenario) {
    this.scenario = scenario;
    this.rng = mulberry32(scenario.seed);
    this.noiseRng = mulberry32(scenario.seed ^ 0x9e3779b9);
    this.buildBackground();
    if (scenario.id === "jitter") this.actors = this.jitterActors();
    if (scenario.id === "queue") this.actors = this.queueActors();
  }

  private buildBackground() {
    const r = mulberry32(this.scenario.seed + 77);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        // Tile floor: 32px tiles with grout lines, slight per-tile tone variation.
        const tx = Math.floor(x / 32), ty = Math.floor(y / 32);
        const tone = 118 + ((tx * 7 + ty * 13) % 5) * 3 + (r() - 0.5) * 4;
        const grout = x % 32 === 0 || y % 32 === 0;
        let v = grout ? tone - 22 : tone;
        // Painted lane markings
        if (Math.abs(y - 108) < 1 && x % 12 < 7) v += 30;
        const i = (y * W + x) * 3;
        this.bg[i] = v + 4;
        this.bg[i + 1] = v + 2;
        this.bg[i + 2] = v - 2;
      }
    }
  }

  private jitterActors(): Actor[] {
    const s = SHIRTS;
    // Times in frames. Paths deliberately stop, pace and reverse on the line.
    return [
      // Crosses L->R once, but hesitates on the line oscillating ±5px four times.
      { id: 1, shirt: s[0], keys: [
        { t: 10, x: 40, y: 40 }, { t: 90, x: 186, y: 40 },
        { t: 100, x: 197, y: 40 }, { t: 110, x: 187, y: 40 }, { t: 120, x: 197, y: 40 }, { t: 130, x: 187, y: 40 },
        { t: 140, x: 197, y: 40 }, { t: 150, x: 188, y: 40 }, { t: 160, x: 196, y: 40 }, { t: 175, x: 215, y: 40 },
        { t: 260, x: 350, y: 40 }] },
      // Approaches from right, touches the line, reverses back: NO crossing.
      { id: 2, shirt: s[1], keys: [
        { t: 20, x: 340, y: 90 }, { t: 110, x: 196, y: 90 }, { t: 120, x: 189, y: 90 }, { t: 130, x: 195, y: 90 },
        { t: 140, x: 188, y: 90 }, { t: 155, x: 198, y: 90 }, { t: 240, x: 345, y: 90 }] },
      // Crosses R->L once with pacing on the line.
      { id: 3, shirt: s[2], keys: [
        { t: 150, x: 350, y: 140 }, { t: 230, x: 198, y: 140 }, { t: 240, x: 186, y: 140 }, { t: 250, x: 197, y: 140 },
        { t: 260, x: 187, y: 140 }, { t: 270, x: 196, y: 140 }, { t: 280, x: 186, y: 140 }, { t: 300, x: 170, y: 140 },
        { t: 380, x: 40, y: 140 }] },
      // Walks L->R across, then comes back R->L, hesitating both times.
      { id: 4, shirt: s[3], keys: [
        { t: 200, x: 30, y: 185 }, { t: 270, x: 187, y: 185 }, { t: 280, x: 196, y: 185 }, { t: 290, x: 188, y: 185 },
        { t: 300, x: 197, y: 185 }, { t: 320, x: 260, y: 185 }, { t: 350, x: 300, y: 185 }, { t: 380, x: 197, y: 185 },
        { t: 390, x: 187, y: 185 }, { t: 400, x: 196, y: 185 }, { t: 410, x: 186, y: 185 }, { t: 470, x: 40, y: 185 }] },
      // Stands right on the line swaying ±4px for a long time, never commits: NO crossing.
      { id: 5, shirt: s[4], keys: [
        { t: 280, x: 120, y: 66 }, { t: 330, x: 191, y: 66 }, { t: 340, x: 195, y: 66 }, { t: 350, x: 188, y: 66 },
        { t: 360, x: 195, y: 66 }, { t: 370, x: 188, y: 66 }, { t: 380, x: 194, y: 66 }, { t: 390, x: 189, y: 66 },
        { t: 440, x: 110, y: 66 }] },
    ];
  }

  private queueActors(): Actor[] {
    const s = SHIRTS;
    const a: Actor[] = [];
    // Entry queue on the left: people arrive, wait in line (lingering), then pass the gate into checkout.
    const lanes = [50, 80, 110, 140, 170];
    for (let i = 0; i < 7; i++) {
      const y = lanes[i % lanes.length];
      const t0 = 10 + i * 38;
      const wait = 70 + (i % 3) * 40;
      const slot = 165 - (i % 3) * 22;
      a.push({ id: i + 1, shirt: s[i % s.length], keys: [
        { t: t0, x: 10, y },
        { t: t0 + 40, x: slot, y },
        { t: t0 + 40 + wait, x: slot + 3, y: y + 2 },
        { t: t0 + 80 + wait, x: 215, y },
        { t: t0 + 100 + wait, x: 250 + (i % 2) * 25, y: y + 4 },
        { t: t0 + 150 + wait + (i % 2) * 30, x: 255 + (i % 2) * 25, y: y + 2 },
        { t: t0 + 200 + wait + (i % 2) * 30, x: 372, y },
      ] });
    }
    // Two people walking OUT (right to left) through the gate.
    a.push({ id: 20, shirt: s[6], keys: [{ t: 120, x: 372, y: 196 }, { t: 200, x: 250, y: 196 }, { t: 300, x: 60, y: 196 }, { t: 330, x: 8, y: 196 }] });
    a.push({ id: 21, shirt: s[7], keys: [{ t: 330, x: 372, y: 26 }, { t: 420, x: 240, y: 26 }, { t: 520, x: 40, y: 26 }, { t: 540, x: 8, y: 26 }] });
    return a;
  }

  private spawnFlow() {
    const sc = this.scenario;
    if (sc.id !== "rush" && sc.id !== "flicker") return;
    this.spawnTimer--;
    if (this.spawnTimer > 0) return;
    const interval = sc.id === "rush" ? 26 : 34;
    this.spawnTimer = interval + Math.floor(this.rng() * 14);
    const dir = this.rng() < 0.55 ? 1 : -1;
    const y = 22 + this.rng() * (H - 44);
    const speed = 1.5 + this.rng() * 1.1;
    const id = this.nextId++;
    this.people.push({
      id,
      x: dir === 1 ? -12 : W + 12,
      y,
      shirt: SHIRTS[Math.floor(this.rng() * SHIRTS.length)],
      active: true,
    });
    this.velocities.set(id, { vx: dir * speed, vy: (this.rng() - 0.5) * 0.25 });
  }
  private velocities = new Map<number, { vx: number; vy: number }>();

  /** Advance one frame and render it. Returns ground truth for this frame. */
  step(extraStress = false): FrameTruth {
    this.frame++;
    const t = this.frame;
    const sc = this.scenario;
    const people: PersonState[] = [];

    if (sc.id === "rush" || sc.id === "flicker") {
      this.spawnFlow();
      for (const p of this.people) {
        const v = this.velocities.get(p.id)!;
        p.x += v.vx;
        p.y += v.vy;
        if (p.y < 14) p.y = 14;
        if (p.y > H - 14) p.y = H - 14;
        if (p.x < -20 || p.x > W + 20) p.active = false;
      }
      this.people = this.people.filter((p) => p.active);
      people.push(...this.people);
    } else if (this.actors.length) {
      for (const a of this.actors) {
        const pos = interp(a.keys, t);
        if (pos) people.push({ id: a.id, x: pos.x, y: pos.y, shirt: a.shirt, active: true });
      }
    }

    // Ground-truth directional crossings: a person moving from one side of the line to the other.
    // People are spawned well away from the line, so the first observation fixes the side.
    for (const p of people) {
      // Ground truth uses the committed side outside the hysteresis deadband: pacing inside the
      // deadband is not a crossing; a crossing counts only when the person clears the far edge.
      const dd = p.x - sc.tripwire.x;
      const db = sc.tripwire.deadband;
      const side = dd < -db ? -1 : dd > db ? 1 : 0;
      if (side === 0) continue;
      const prev = this.prevSide.get(p.id);
      if (prev !== undefined && prev !== side) {
        const dir = side === 1 ? "IN" : "OUT";
        this.crossings.push({ frame: t, personId: p.id, dir });
        if (dir === "IN") this.cumIn++; else this.cumOut++;
      }
      this.prevSide.set(p.id, side);
    }

    this.render(people, t, extraStress);

    const gt: FrameTruth = {
      people: people.map((p) => ({ id: p.id, x: p.x, y: p.y, visible: !this.occluded(p.x, p.y) })),
      inCount: this.cumIn,
      outCount: this.cumOut,
    };
    return gt;
  }

  private occluded(x: number, y: number) {
    return this.scenario.pillars.some((p) => x >= p.x - 2 && x <= p.x + p.w + 2 && y >= p.y - 2 && y <= p.y + p.h + 2);
  }

  lightingGain(t: number, extraStress: boolean): { gain: number; offset: number } {
    const sc = this.scenario;
    let gain = 1;
    let offset = 0;
    if (sc.id === "flicker" || extraStress) {
      // Periodic square-ish ±22% jumps every ~0.9 s, plus slow cloud drift.
      const phase = Math.floor(t / 18) % 2 === 0 ? 1 : -1;
      gain *= 1 + 0.22 * phase * (0.8 + 0.2 * Math.sin(t * 0.37));
      gain *= 1 + 0.06 * Math.sin(t * 0.05);
    }
    if (sc.id === "empty") {
      const phase = Math.floor(t / 11) % 2 === 0 ? 1 : -1;
      gain *= 1 + 0.22 * phase;
      offset += 6 * Math.sin(t * 0.21);
      // Occasional sharp strobe
      if (t % 47 === 0) gain *= 1.18;
    }
    return { gain, offset };
  }

  private render(people: PersonState[], t: number, extraStress: boolean) {
    const img = this.rgba;
    const sc = this.scenario;
    for (let i = 0, j = 0; i < W * H; i++, j += 3) {
      img[i * 4] = this.bg[j];
      img[i * 4 + 1] = this.bg[j + 1];
      img[i * 4 + 2] = this.bg[j + 2];
      img[i * 4 + 3] = 255;
    }

    // Moving soft shadows (cloud / passer-by shadows) in flicker scenarios.
    if (sc.id === "flicker" || sc.id === "empty" || extraStress) {
      const sx = ((t * 2.3) % (W + 120)) - 60;
      const sy = 60 + 40 * Math.sin(t * 0.03);
      this.softShadow(sx, sy, 70, 26, 0.72);
      const sx2 = W - (((t * 1.6) % (W + 160)) - 80);
      this.softShadow(sx2, 160, 30, 60, 0.78);
    }

    for (const p of people) {
      // cast shadow
      this.ellipse(p.x + 4, p.y + 5, 10, 8, null, 0.7);
      // shoulders / torso (top-down)
      this.ellipse(p.x, p.y, 10, 7.5, p.shirt, 1);
      // head
      this.ellipse(p.x, p.y, 4.6, 4.6, [214, 176, 146], 1);
    }

    // Pillars drawn on top: they occlude people.
    for (const pl of sc.pillars) {
      for (let y = pl.y; y < Math.min(H, pl.y + pl.h); y++) {
        for (let x = pl.x; x < Math.min(W, pl.x + pl.w); x++) {
          const k = (y * W + x) * 4;
          const edge = x === pl.x || x === pl.x + pl.w - 1 ? 20 : 0;
          img[k] = 70 + edge; img[k + 1] = 72 + edge; img[k + 2] = 80 + edge;
        }
      }
    }

    const { gain, offset } = this.lightingGain(t, extraStress);
    const nr = this.noiseRng;
    for (let k = 0; k < W * H * 4; k += 4) {
      const n = (nr() - 0.5) * 5;
      img[k] = img[k] * gain + offset + n;
      img[k + 1] = img[k + 1] * gain + offset + n;
      img[k + 2] = img[k + 2] * gain + offset + n;
    }
  }

  private softShadow(cx: number, cy: number, rx: number, ry: number, factor: number) {
    const img = this.rgba;
    for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(H - 1, Math.ceil(cy + ry)); y++) {
      for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(W - 1, Math.ceil(cx + rx)); x++) {
        const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
        if (d > 1) continue;
        const f = 1 - (1 - factor) * (1 - d * 0.6);
        const k = (y * W + x) * 4;
        img[k] *= f; img[k + 1] *= f; img[k + 2] *= f;
      }
    }
  }

  private ellipse(cx: number, cy: number, rx: number, ry: number, color: [number, number, number] | null, alpha: number) {
    const img = this.rgba;
    for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(H - 1, Math.ceil(cy + ry)); y++) {
      for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(W - 1, Math.ceil(cx + rx)); x++) {
        const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
        if (d > 1) continue;
        const k = (y * W + x) * 4;
        if (color === null) {
          img[k] *= 0.62; img[k + 1] *= 0.62; img[k + 2] *= 0.62;
        } else {
          img[k] = img[k] * (1 - alpha) + color[0] * alpha;
          img[k + 1] = img[k + 1] * (1 - alpha) + color[1] * alpha;
          img[k + 2] = img[k + 2] * (1 - alpha) + color[2] * alpha;
        }
      }
    }
  }
}

export function pointInPolygon(x: number, y: number, poly: { x: number; y: number }[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const SECONDS_PER_FRAME = 1 / SIM_FPS;
