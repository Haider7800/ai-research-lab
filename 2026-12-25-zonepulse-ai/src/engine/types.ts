// Shared types for the ZonePulse AI computer-vision pipeline.
export const PROC_W = 384;
export const PROC_H = 216;
export const SIM_FPS = 20;

export interface Point { x: number; y: number }

export interface ZoneDef {
  id: string;
  name: string;
  polygon: Point[];
  alertThreshold: number;
  color: string;
}

export interface TripwireDef {
  /** Vertical tripwire at this x (processing pixels). */
  x: number;
  /** Half-width of the hysteresis deadband (processing pixels). */
  deadband: number;
}

export interface Pillar { x: number; y: number; w: number; h: number }

export interface GtPerson {
  id: number;
  x: number;
  y: number;
  visible: boolean;
}

export interface GtCrossing { frame: number; personId: number; dir: "IN" | "OUT" }

export interface FrameTruth {
  people: GtPerson[];
  /** Cumulative ground-truth crossings up to and including this frame. */
  inCount: number;
  outCount: number;
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  seed: number;
  frames: number;
  tripwire: TripwireDef;
  zones: ZoneDef[];
  pillars: Pillar[];
  stressFlicker: boolean;
}

export interface Blob {
  cx: number;
  cy: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  area: number;
}

export interface TrackView {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  confirmed: boolean;
  coasting: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  dwell: Record<string, number>;
}

export interface ZoneStats {
  id: string;
  name: string;
  occupancy: number;
  avgDwell: number;
  maxDwell: number;
  alert: boolean;
  threshold: number;
}

export interface CrossingEvent { frame: number; trackId: number; dir: "IN" | "OUT" }

export interface StageTimings {
  stage1: number;
  stage2: number;
  stage3: number;
  stage4: number;
  total: number;
}

export interface PipelineOutput {
  inCount: number;
  outCount: number;
  blobs: Blob[];
  tracks: TrackView[];
  zones: ZoneStats[];
  events: CrossingEvent[];
  mask: Uint8Array;
  timings: StageTimings;
  detections: number;
}
