import { ANALYSIS_W, ANALYSIS_H } from "./cvEngine";

export type SceneId = "pcb" | "invoice" | "blister" | "shelf" | "clean";

export interface SceneMeta {
  id: SceneId;
  name: string;
  subtitle: string;
  expectedVerdict: "TAMPER DETECTED" | "CLEAN PASS";
  expectedTamperNote: string;
  defaultDx: number;
  defaultDy: number;
  defaultBrightness: number; // additive offset -45..+45
  defaultContrast: number; // multiplier 0.75..1.35
}

export const SCENES: SceneMeta[] = [
  {
    id: "pcb",
    name: "PCB Board QA",
    subtitle: "Missing SMD capacitor C14 + bridged copper trace",
    expectedVerdict: "TAMPER DETECTED",
    expectedTamperNote: "2 structural defects (missing component + solder bridge) under 4px jitter & flicker",
    defaultDx: 4,
    defaultDy: -3,
    defaultBrightness: 18,
    defaultContrast: 1.08,
  },
  {
    id: "invoice",
    name: "Invoice Tamper",
    subtitle: "Altered total digit ($1,400 -> $7,400) + paper shift",
    expectedVerdict: "TAMPER DETECTED",
    expectedTamperNote: "Altered leading digit on invoice total under exposure shift & 3px translation",
    defaultDx: -3,
    defaultDy: 2,
    defaultBrightness: -16,
    defaultContrast: 0.94,
  },
  {
    id: "blister",
    name: "Pharma Blister Pack",
    subtitle: "Missing capsule cavity + foil puncture under glare",
    expectedVerdict: "TAMPER DETECTED",
    expectedTamperNote: "Empty blister slot + torn foil seal under 5px shift & low-light exposure dip",
    defaultDx: 5,
    defaultDy: 2,
    defaultBrightness: -22,
    defaultContrast: 0.92,
  },
  {
    id: "shelf",
    name: "Retail Shelf Audit",
    subtitle: "Out-of-stock SKU slot + swapped price tag",
    expectedVerdict: "TAMPER DETECTED",
    expectedTamperNote: "Missing product box + altered price sticker under handheld camera shift",
    defaultDx: -5,
    defaultDy: -2,
    defaultBrightness: 15,
    defaultContrast: 1.06,
  },
  {
    id: "clean",
    name: "Clean Control Pass",
    subtitle: "6px camera shift + +24 exposure drift, ZERO tampering",
    expectedVerdict: "CLEAN PASS",
    expectedTamperNote: "Zero real defects — tests false-alarm rejection vs Naive |A - B| pixel diff",
    defaultDx: 6,
    defaultDy: -4,
    defaultBrightness: 24,
    defaultContrast: 1.12,
  },
];

// Minimal deterministic 5x7 bitmap font for crisp text in both Browser and Node
const FONT: Record<string, string[]> = {
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["01110", "10000", "11110", "10001", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  "$": ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  ",": ["00000", "00000", "00000", "00000", "00110", "00100", "01000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  "C": ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  "I": ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  "V": ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

class Surface {
  data: Uint8ClampedArray;
  w: number;
  h: number;
  constructor(w = ANALYSIS_W, h = ANALYSIS_H) {
    this.w = w;
    this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
  }
  fill(r: number, g: number, b: number) {
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = r;
      this.data[i + 1] = g;
      this.data[i + 2] = b;
      this.data[i + 3] = 255;
    }
  }
  rect(x: number, y: number, w: number, h: number, r: number, g: number, b: number) {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.w, Math.floor(x + w));
    const y1 = Math.min(this.h, Math.floor(y + h));
    for (let py = y0; py < y1; py++) {
      let p = (py * this.w + x0) * 4;
      for (let px = x0; px < x1; px++, p += 4) {
        this.data[p] = r;
        this.data[p + 1] = g;
        this.data[p + 2] = b;
        this.data[p + 3] = 255;
      }
    }
  }
  strokeRect(x: number, y: number, w: number, h: number, t: number, r: number, g: number, b: number) {
    this.rect(x, y, w, t, r, g, b);
    this.rect(x, y + h - t, w, t, r, g, b);
    this.rect(x, y, t, h, r, g, b);
    this.rect(x + w - t, y, t, h, r, g, b);
  }
  circle(cx: number, cy: number, rad: number, r: number, g: number, b: number) {
    const r2 = rad * rad;
    const x0 = Math.max(0, Math.floor(cx - rad));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rad));
    const y0 = Math.max(0, Math.floor(cy - rad));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + rad));
    for (let py = y0; py <= y1; py++) {
      const dy = py - cy;
      for (let px = x0; px <= x1; px++) {
        const dx = px - cx;
        if (dx * dx + dy * dy <= r2) {
          const p = (py * this.w + px) * 4;
          this.data[p] = r;
          this.data[p + 1] = g;
          this.data[p + 2] = b;
          this.data[p + 3] = 255;
        }
      }
    }
  }
  text(str: string, x: number, y: number, scale: number, r: number, g: number, b: number) {
    let cx = x;
    for (const ch of str.toUpperCase()) {
      const glyph = FONT[ch] ?? FONT[" "];
      for (let gy = 0; gy < glyph.length; gy++) {
        for (let gx = 0; gx < glyph[gy].length; gx++) {
          if (glyph[gy][gx] === "1") {
            this.rect(cx + gx * scale, y + gy * scale, scale, scale, r, g, b);
          }
        }
      }
      cx += 6 * scale;
    }
  }
  clone(): Surface {
    const s = new Surface(this.w, this.h);
    s.data.set(this.data);
    return s;
  }
}

function drawPcbBase(s: Surface) {
  s.fill(11, 56, 36); // PCB solder mask green
  // Copper traces
  for (let i = 0; i < 6; i++) {
    s.rect(24, 34 + i * 28, 336, 3, 28, 118, 72);
  }
  for (let i = 0; i < 5; i++) {
    s.rect(68 + i * 64, 24, 3, 168, 28, 118, 72);
  }
  // Main QFP IC chip U1
  s.rect(128, 66, 76, 76, 26, 30, 38);
  s.strokeRect(128, 66, 76, 76, 2, 190, 198, 210);
  for (let i = 0; i < 8; i++) {
    s.rect(120, 72 + i * 8, 8, 4, 215, 222, 232);
    s.rect(204, 72 + i * 8, 8, 4, 215, 222, 232);
    s.rect(134 + i * 8, 58, 4, 8, 215, 222, 232);
    s.rect(134 + i * 8, 142, 4, 8, 215, 222, 232);
  }
  s.text("U1", 154, 96, 2, 225, 232, 240);

  // SMD Capacitor C14 (right side)
  s.rect(258, 64, 34, 18, 214, 174, 84);
  s.rect(252, 64, 6, 18, 220, 226, 235);
  s.rect(292, 64, 6, 18, 220, 226, 235);
  s.text("C14", 258, 48, 2, 226, 232, 240);

  // Resistor R08 (left side)
  s.rect(48, 134, 38, 16, 38, 44, 56);
  s.rect(42, 134, 6, 16, 220, 226, 235);
  s.rect(86, 134, 6, 16, 220, 226, 235);
  s.text("R08", 48, 118, 2, 226, 232, 240);

  // Mounting fiducial holes
  for (const [cx, cy] of [[32, 32], [352, 32], [32, 184], [352, 184]]) {
    s.circle(cx, cy, 10, 212, 175, 55);
    s.circle(cx, cy, 5, 10, 15, 22);
  }
}

function drawInvoiceBase(s: Surface) {
  s.fill(30, 36, 48); // Desk surface
  s.rect(36, 18, 312, 180, 244, 246, 250); // Paper sheet
  s.rect(36, 18, 312, 34, 15, 23, 42); // Header
  s.text("INVOICE 0492", 52, 28, 2, 240, 246, 255);
  // Line items
  s.rect(52, 68, 180, 8, 180, 190, 204);
  s.rect(264, 68, 64, 8, 148, 163, 184);
  s.rect(52, 90, 160, 8, 180, 190, 204);
  s.rect(264, 90, 64, 8, 148, 163, 184);
  s.rect(52, 112, 190, 8, 180, 190, 204);
  s.rect(264, 112, 64, 8, 148, 163, 184);
  // Divider
  s.rect(52, 134, 276, 2, 30, 41, 59);
  // Total
  s.text("TOTAL", 52, 150, 3, 15, 23, 42);
  s.text("$1,400", 196, 150, 3, 15, 23, 42);
}

function drawBlisterBase(s: Surface) {
  s.fill(26, 32, 44);
  s.rect(36, 22, 312, 172, 192, 202, 214);
  s.strokeRect(36, 22, 312, 172, 3, 130, 142, 158);
  // 2x4 blister pockets with red/white capsules
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 4; col++) {
      const cx = 82 + col * 72;
      const cy = 68 + row * 78;
      s.circle(cx, cy, 24, 142, 154, 170);
      // Capsule body
      s.rect(cx - 14, cy - 10, 14, 20, 220, 38, 38);
      s.rect(cx, cy - 10, 14, 20, 244, 247, 250);
      s.circle(cx - 14, cy, 10, 220, 38, 38);
      s.circle(cx + 14, cy, 10, 244, 247, 250);
    }
  }
}

function drawShelfBase(s: Surface) {
  s.fill(22, 27, 38);
  // Two wooden/steel shelves
  s.rect(20, 96, 344, 10, 120, 94, 68);
  s.rect(20, 188, 344, 10, 120, 94, 68);
  const topColors: [number, number, number][] = [
    [14, 165, 233],
    [16, 185, 129],
    [245, 158, 11],
    [139, 92, 246],
    [236, 72, 153],
  ];
  for (let i = 0; i < 5; i++) {
    const [r, g, b] = topColors[i];
    s.rect(34 + i * 66, 32, 50, 64, r, g, b);
    s.rect(42 + i * 66, 44, 34, 12, 245, 248, 252);
    // White price tag on shelf edge
    s.rect(44 + i * 66, 97, 30, 8, 242, 246, 250);
  }
  for (let i = 0; i < 5; i++) {
    const [r, g, b] = topColors[(i + 2) % 5];
    s.rect(34 + i * 66, 122, 50, 66, r, g, b);
    s.rect(42 + i * 66, 134, 34, 12, 245, 248, 252);
    s.rect(44 + i * 66, 189, 30, 8, 242, 246, 250);
  }
}

function applyShiftAndLighting(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  dx: number,
  dy: number,
  brightness: number,
  contrast: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.max(0, Math.min(h - 1, y - dy));
    for (let x = 0; x < w; x++) {
      const sx = Math.max(0, Math.min(w - 1, x - dx));
      const sp = (sy * w + sx) * 4;
      const dp = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v = (src[sp + c] - 128) * contrast + 128 + brightness;
        out[dp + c] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
      }
      out[dp + 3] = 255;
    }
  }
  return out;
}

export function generateScenePair(
  sceneId: SceneId,
  overrides?: { dx?: number; dy?: number; brightness?: number; contrast?: number }
): { ref: Uint8ClampedArray; test: Uint8ClampedArray; meta: SceneMeta } {
  const meta = SCENES.find((s) => s.id === sceneId) ?? SCENES[0];
  const refSurf = new Surface(ANALYSIS_W, ANALYSIS_H);

  if (sceneId === "pcb" || sceneId === "clean") {
    drawPcbBase(refSurf);
  } else if (sceneId === "invoice") {
    drawInvoiceBase(refSurf);
  } else if (sceneId === "blister") {
    drawBlisterBase(refSurf);
  } else {
    drawShelfBase(refSurf);
  }

  const testSurf = refSurf.clone();

  // Inject genuine structural tampering (except on clean control pass)
  if (sceneId === "pcb") {
    // Missing SMD capacitor C14 (replaced by bare green PCB + empty pads)
    testSurf.rect(256, 62, 38, 22, 11, 56, 36);
    testSurf.rect(252, 64, 5, 18, 120, 126, 134);
    testSurf.rect(293, 64, 5, 18, 120, 126, 134);
    // Accidental bright silver solder bridge near bottom-left traces
    testSurf.rect(76, 152, 34, 18, 232, 238, 245);
  } else if (sceneId === "invoice") {
    // Alter "$1,400" -> "$7,400"
    testSurf.rect(210, 146, 22, 26, 244, 246, 250);
    testSurf.text("7", 214, 150, 3, 15, 23, 42);
  } else if (sceneId === "blister") {
    // Missing capsule at row=0, col=2 (cx=226, cy=68)
    testSurf.circle(226, 68, 22, 46, 54, 68);
    // Dark foil tear at row=1, col=1 (cx=154, cy=146)
    testSurf.rect(134, 136, 40, 18, 18, 22, 30);
  } else if (sceneId === "shelf") {
    // Out-of-stock empty slot on top shelf (index 2)
    testSurf.rect(166, 32, 50, 64, 22, 27, 38);
    // Swapped crimson promotional sticker on bottom-right item (index 3)
    testSurf.rect(232, 128, 48, 30, 239, 68, 68);
  }

  const dx = overrides?.dx ?? meta.defaultDx;
  const dy = overrides?.dy ?? meta.defaultDy;
  const brightness = overrides?.brightness ?? meta.defaultBrightness;
  const contrast = overrides?.contrast ?? meta.defaultContrast;

  const testWarped = applyShiftAndLighting(
    testSurf.data,
    ANALYSIS_W,
    ANALYSIS_H,
    dx,
    dy,
    brightness,
    contrast
  );

  return { ref: refSurf.data, test: testWarped, meta };
}
