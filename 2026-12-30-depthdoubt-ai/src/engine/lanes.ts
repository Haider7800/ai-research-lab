import { horizonRow, pitchFromHorizon } from "./geometry";
import type { CameraModel, LaneCue } from "./types";

/** Lightweight lane cue: bright road paint in the lower frame, left/right fits, vanishing row. */
export function estimateLanes(image: ImageData, cam: CameraModel): LaneCue {
  const { width: w, height: h, data } = image;
  const left: Array<[number, number]> = [];
  const right: Array<[number, number]> = [];
  const y0 = Math.floor(h * 0.55);
  for (let y = y0; y < h - 2; y += 3) {
    for (let x = 2; x < w - 2; x += 3) {
      const i = (y * w + x) * 4;
      const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      const i2 = (y * w + Math.min(w - 1, x + 4)) * 4;
      const lum2 = 0.2126 * data[i2] + 0.7152 * data[i2 + 1] + 0.0722 * data[i2 + 2];
      if (lum > 150 && lum - lum2 > 28) {
        if (x < w * 0.48) left.push([x, y]);
        else if (x > w * 0.52) right.push([x, y]);
      }
    }
  }
  const fit = (pts: Array<[number, number]>) => {
    if (pts.length < 8) return null;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const [x, y] of pts) {
      sx += x; sy += y; sxx += x * x; sxy += x * y;
    }
    const n = pts.length;
    const den = n * sxx - sx * sx;
    if (Math.abs(den) < 1e-3) return null;
    const slope = (n * sxy - sx * sy) / den; // dy/dx? wait we want y = m x + b, slope = dv/du
    const intercept = (sy - slope * sx) / n;
    return { slope, intercept };
  };
  const L = fit(left);
  const R = fit(right);
  const fallback = horizonRow(cam, cam.pitchRad);
  if (!L || !R || Math.abs(L.slope - R.slope) < 1e-4) {
    return { pitchRad: cam.pitchRad, horizonV: fallback, confidence: left.length + right.length > 12 ? 0.18 : 0.05, vanishing: null };
  }
  const u = (R.intercept - L.intercept) / (L.slope - R.slope);
  const v = L.slope * u + L.intercept;
  if (u < w * 0.15 || u > w * 0.85 || v < h * 0.15 || v > h * 0.78) {
    return { pitchRad: cam.pitchRad, horizonV: fallback, confidence: 0.12, vanishing: null };
  }
  const rawPitch = pitchFromHorizon(cam, v);
  const lo = (-8 * Math.PI) / 180;
  const hi = (12 * Math.PI) / 180;
  if (rawPitch < lo || rawPitch > hi) {
    return { pitchRad: cam.pitchRad, horizonV: fallback, confidence: 0.16, vanishing: null };
  }
  const pitch = rawPitch;
  const confidence = Math.min(1, 0.3 + 0.002 * (left.length + right.length));
  return { pitchRad: pitch, horizonV: v, confidence, vanishing: [u, v] };
}
