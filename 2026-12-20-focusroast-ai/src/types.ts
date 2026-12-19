export type FocusState = "idle" | "focused" | "slouching" | "looking_away" | "absent";

export type DemoState = "focused" | "slouching" | "phone" | "left";

export type AppMode = "idle" | "webcam" | "demo";

export type PersonaId = "tech-lead" | "study-buddy" | "zen-coach";

export type RoastKind = "slouching" | "looking_away" | "absent";

export interface Point2 {
  x: number;
  y: number;
}

export interface Landmark extends Point2 {
  z: number;
}

export interface HeadPose {
  yaw: number;
  pitch: number;
  roll: number;
  gazeX: number;
  gazeY: number;
}

export interface BoundingBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FrameAnalysis {
  state: FocusState;
  facePresent: boolean;
  pose: HeadPose | null;
  landmarks: Landmark[];
  box: BoundingBox | null;
  source: "mediapipe" | "demo-sim" | "none";
}

export interface RoastEvent {
  id: number;
  at: number;
  persona: PersonaId;
  kind: RoastKind;
  text: string;
}

export interface TelemetrySnapshot {
  fps: number;
  latencyMs: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgFps: number;
}

export interface SessionStats {
  startedAt: number | null;
  elapsedMs: number;
  focusedMs: number;
  distractedMs: number;
  focusScore: number;
  distractionCount: number;
  streakMs: number;
  longestStreakMs: number;
}
