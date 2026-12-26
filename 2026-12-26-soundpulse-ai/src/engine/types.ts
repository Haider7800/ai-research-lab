export const SAMPLE_RATE = 16000;
export const FFT_SIZE = 512;
export const HOP = 256; // 16 ms
export const HOP_MS = (HOP / SAMPLE_RATE) * 1000;
export const SCENE_SECONDS = 12;

export type EventClass = "clap" | "glass" | "siren" | "knock";
export const EVENT_CLASSES: EventClass[] = ["clap", "glass", "siren", "knock"];
export const CLASS_LABEL: Record<EventClass, string> = {
  clap: "Clap",
  glass: "Glass Break",
  siren: "Siren/Alarm",
  knock: "Door Knock",
};
export const CLASS_COLOR: Record<EventClass, string> = {
  clap: "#22d3ee",
  glass: "#a78bfa",
  siren: "#fbbf24",
  knock: "#34d399",
};

export interface GroundTruthEvent {
  time: number; // seconds (onset)
  cls: EventClass;
  note?: string;
}

export interface SceneDef {
  id: string;
  name: string;
  seed: number;
  description: string;
  target: EventClass | null; // null = control
}

export interface Scene {
  def: SceneDef;
  samples: Float32Array;
  truth: GroundTruthEvent[];
}

export interface Features {
  rms: number;
  rmsDb: number;
  crest: number;
  zcr: number;
  centroid: number;
  flatness: number;
  hfRatio: number; // energy >= 3.5 kHz / total
  lowRatio: number; // energy < 250 Hz / total
  midRatio: number; // 250-1500 Hz
  flux: number;
  fluxNorm: number;
  periodicity: number; // normalized autocorr peak 80-1000 Hz
  peakHz: number;
}

export interface DetectedEvent {
  time: number; // seconds, time of the decision (onset hop)
  onsetTime: number;
  cls: EventClass;
  confidence: number;
  double?: boolean; // double-clap flag
  source: "soundpulse" | "naive";
}

export interface StageTimings {
  stage1: number;
  stage2: number;
  stage3: number;
  stage4: number;
  total: number;
}

export interface HopResult {
  index: number;
  time: number;
  features: Features;
  spectrum: Float32Array; // magnitude, 257 bins
  events: DetectedEvent[];
  activeSiren: boolean;
  onset: boolean;
  timings: StageTimings;
}
