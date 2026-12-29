export type VehicleClass = "car" | "truck" | "bus" | "motorcycle" | "van";

export const CLASS_DIMS: Record<string, [number, number, number]> = {
  car: [1.52, 1.8, 4.5],
  van: [1.9, 1.95, 5.0],
  truck: [2.8, 2.5, 8.0],
  bus: [3.2, 2.55, 10.5],
  motorcycle: [1.45, 0.8, 2.2],
};

export const YOLO_VEHICLE: Record<number, VehicleClass> = {
  2: "car",
  3: "motorcycle",
  5: "bus",
  7: "truck",
};

export interface CameraModel {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  width: number;
  height: number;
  cameraHeightM: number;
  pitchRad: number;
}

export interface Detection {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  score: number;
  cls: string;
  trackId?: number;
}

export interface CueEstimate {
  name: string;
  distanceM: number;
  sigmaM: number;
  valid: boolean;
}

export interface VehicleEstimate {
  detection: Detection;
  naiveM: number;
  fusedM: number;
  bandLowM: number;
  bandHighM: number;
  doubt: number;
  cues: CueEstimate[];
  bevX: number;
  bevZ: number;
  inEgoLane: boolean;
  lowConfidence: boolean;
}

export interface LaneCue {
  pitchRad: number;
  horizonV: number;
  confidence: number;
  vanishing: [number, number] | null;
}

export interface FrameResult {
  vehicles: VehicleEstimate[];
  lane: LaneCue;
  fcw: string;
  leadM: number | null;
  leadTtc: number | null;
  frameDoubt: number;
  latencyMs: number;
}

export function cameraFromPreset(width: number, height: number, heightM: number, hfovDeg: number): CameraModel {
  const fx = (0.5 * width) / Math.tan((hfovDeg * Math.PI) / 360);
  return {
    fx,
    fy: fx,
    cx: width / 2,
    cy: height * 0.5,
    width,
    height,
    cameraHeightM: heightM,
    pitchRad: 0,
  };
}
