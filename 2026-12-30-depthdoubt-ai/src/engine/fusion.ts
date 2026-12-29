import type { CueEstimate, VehicleEstimate } from "./types";

export function fuseCues(cues: CueEstimate[]): {
  fused: number;
  low: number;
  high: number;
  doubt: number;
  lowConfidence: boolean;
} {
  const valid = cues.filter((c) => c.valid && Number.isFinite(c.distanceM) && c.distanceM > 0);
  if (!valid.length) return { fused: NaN, low: NaN, high: NaN, doubt: 1, lowConfidence: true };
  if (valid.length === 1) {
    const z = valid[0].distanceM;
    const half = Math.max(valid[0].sigmaM, 0.18 * z);
    return { fused: z, low: Math.max(0.3, z - half), high: z + half, doubt: 0.72, lowConfidence: true };
  }
  const weights = valid.map((c) => 1 / Math.max(c.sigmaM, 0.15) ** 2);
  const wsum = weights.reduce((a, b) => a + b, 0);
  const fused = valid.reduce((s, c, i) => s + weights[i] * c.distanceM, 0) / wsum;
  const variance = valid.reduce((s, c, i) => s + weights[i] * (c.distanceM - fused) ** 2, 0) / wsum;
  const spread = Math.sqrt(Math.max(variance, 0));
  const zs = valid.map((c) => c.distanceM);
  const gap = (Math.max(...zs) - Math.min(...zs)) / Math.max(fused, 1);
  const rel = spread / Math.max(fused, 1);
  const doubt = Math.min(1, 0.55 * rel + 0.45 * Math.min(gap, 1.5) / 1.5);
  const half = Math.max(spread, 0.08 * fused) * (1 + 1.4 * doubt);
  return {
    fused,
    low: Math.max(0.3, fused - half),
    high: fused + half,
    doubt,
    lowConfidence: doubt >= 0.38 || gap > 0.35,
  };
}

export function leadVehicle(vehicles: VehicleEstimate[]): VehicleEstimate | null {
  const ego = vehicles.filter((v) => v.inEgoLane && Number.isFinite(v.fusedM));
  if (!ego.length) return null;
  return ego.reduce((a, b) => (a.fusedM < b.fusedM ? a : b));
}

export function fcwState(lead: VehicleEstimate | null, closingMps: number | null): { state: string; ttc: number | null } {
  if (!lead) return { state: "CLEAR", ttc: null };
  const dist = lead.fusedM;
  const ttc = closingMps != null && closingMps > 0.4 ? dist / closingMps : null;
  const risky = dist <= 8 || (ttc != null && ttc <= 2.6);
  const watch = dist <= 16 || (ttc != null && ttc <= 4);
  if (lead.lowConfidence && (risky || watch)) return { state: "LOW_CONFIDENCE", ttc };
  if (risky) return { state: "WARN", ttc };
  if (watch) return { state: "WATCH", ttc };
  return { state: "CLEAR", ttc };
}
