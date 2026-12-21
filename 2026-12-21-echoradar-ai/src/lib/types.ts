export type RunMode = 'idle' | 'live' | 'demo'

export type GestureKind = 'PUSH' | 'PULL' | 'DOUBLE-SWIPE'

export type SimGesture = 'PUSH' | 'PULL' | 'DOUBLE-SWIPE'

export interface DopplerFrame {
  timestampMs: number
  sampleRate: number
  carrierHz: number
  measuredCarrierHz: number
  peakDopplerHz: number
  velocityCmS: number
  approachingEnergy: number
  recedingEnergy: number
  snrDb: number
  confidence: number
  motion: boolean
  latencyMs: number
  bandHz: Float32Array
  bandDb: Float32Array
  fftHz: number
}

export interface GestureEvent {
  id: number
  wallTime: string
  perfMs: number
  kind: GestureKind
  dopplerHz: number
  velocityCmS: number
  confidence: number
  latencyMs: number
  snrDb: number
}

export interface Telemetry {
  fftHz: number
  latencyLiveMs: number
  latencyAvgMs: number
  latencyP95Ms: number
  carrierHz: number
  peakDopplerHz: number
  velocityCmS: number
  snrDb: number
  confidence: number
  pushCount: number
  pullCount: number
  doubleCount: number
  totalGestures: number
}

export interface EngineSnapshot {
  mode: RunMode
  running: boolean
  muted: boolean
  autoCycle: boolean
  frame: DopplerFrame | null
  telemetry: Telemetry
  lastGesture: GestureEvent | null
  log: GestureEvent[]
  error: string | null
}
