export type Mode = 'demo' | 'webcam' | 'upload'

export type ScenarioId = 'crisp' | 'blur' | 'glare' | 'tilt' | 'dark'

export type GateStatus = 'pass' | 'warn' | 'fail'

export type Verdict = 'PASS' | 'WARN' | 'REJECT'

export type PrimaryGate = 'sharpness' | 'glare' | 'skew' | 'exposure' | 'none'

export interface Thresholds {
  sharpnessMin: number
  glareMaxPct: number
  skewMaxDeg: number
}

export interface Overlays {
  hud: boolean
  glare: boolean
  sobel: boolean
  grid: boolean
}

export interface StageTiming {
  laplacianMs: number
  glareMs: number
  sobelMs: number
  exposureMs: number
  stagesMs: number
}

export interface AnalysisResult {
  sharpness: number
  glarePct: number
  glareTiles: Float32Array
  skewDeg: number
  framingSafe: boolean
  marginMinPct: number
  margins: { left: number; right: number; top: number; bottom: number }
  meanLuma: number
  darkClipPct: number
  brightClipPct: number
  dynamicRange: number
  strongEdges: number
  timing: StageTiming
  verdict: Verdict
  score: number
  tip: string
  primary: PrimaryGate
  gates: {
    sharpness: GateStatus
    glare: GateStatus
    skew: GateStatus
    exposure: GateStatus
  }
  edgeMask: Uint8Array
}

export interface LogRow {
  id: number
  time: string
  source: string
  verdict: Verdict
  sharpness: number
  glarePct: number
  skewDeg: number
  latencyMs: number
}

export interface BestFrameMeta {
  score: number
  sharpness: number
  glarePct: number
  skewDeg: number
  source: string
}

export interface UiSnapshot {
  armed: boolean
  fps: number
  latencyLive: number
  latencyAvg: number
  latencyP95: number
  stages: {
    laplacian: number
    glare: number
    sobel: number
    exposure: number
  }
  analysis: {
    sharpness: number
    glarePct: number
    skewDeg: number
    framingSafe: boolean
    marginMinPct: number
    meanLuma: number
    darkClipPct: number
    brightClipPct: number
    dynamicRange: number
    verdict: Verdict
    score: number
    tip: string
    primary: PrimaryGate
    gates: AnalysisResult['gates']
  } | null
  counters: {
    inspected: number
    passed: number
    warned: number
    rejected: number
    blocked: number
  }
  best: BestFrameMeta | null
  log: LogRow[]
  sourceLabel: string
}

export const SCENARIOS: { id: ScenarioId; label: string; short: string }[] = [
  { id: 'crisp', label: 'Crisp Document (PASS)', short: 'Crisp' },
  { id: 'blur', label: 'Motion Blur (REJECT)', short: 'Blur' },
  { id: 'glare', label: 'Specular Glare Flash (REJECT)', short: 'Glare' },
  { id: 'tilt', label: 'Tilted & Off-Frame (REJECT)', short: 'Tilt' },
  { id: 'dark', label: 'Low-Light Underexposed (REJECT)', short: 'Low-light' },
]

export const DEFAULT_THRESHOLDS: Thresholds = {
  sharpnessMin: 120,
  glareMaxPct: 4,
  skewMaxDeg: 8,
}

export const SCENE_W = 1280
export const SCENE_H = 720
export const ANALYSIS_W = 384
export const ANALYSIS_H = 216
export const TILE_COLS = 16
export const TILE_ROWS = 9
