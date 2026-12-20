export type DebateState =
  | 'IDLE'
  | 'BOT_SPEAKING'
  | 'BARGE_IN_CUT'
  | 'USER_SPEAKING'
  | 'ENDPOINTING'

export type EngineMode = 'idle' | 'demo' | 'mic'

export type CafeNoiseLevel = 'quiet' | 'office' | 'noisy'

export type TopicId =
  | 'rag-vs-long-context'
  | 'agents-vs-workflows'
  | 'local-vs-frontier'
  | 'python-vs-rust'

export interface VadParams {
  thresholdDb: number
  confirmWindowMs: number
  hangoverMs: number
  cafeNoise: CafeNoiseLevel
}

export interface VadFrame {
  rms: number
  dbfs: number
  voiceBandRatio: number
  zcr: number
  rawSpeech: boolean
  vadSpeech: boolean
  frameLatencyMs: number
  waveform: Float32Array<ArrayBuffer>
}

export interface TranscriptEvent {
  id: number
  tMs: number
  kind: 'sys' | 'bot' | 'user' | 'noise' | 'barge' | 'endpoint'
  text: string
}

export interface TelemetrySnapshot {
  vadFrameLatencyAvgMs: number | null
  vadFrameLatencyP95Ms: number | null
  bargeInCutLatencyMs: number | null
  endpointingLatencyMs: number | null
  analysisRateHz: number | null
  bargeInsCaught: number
  noiseBurstsRejected: number
  dbfs: number
  voiceBandRatio: number
  zcr: number
  vadSpeech: boolean
}

export interface SpeakingProgress {
  text: string
  words: string[]
  activeWordIndex: number
  progress: number
  speaking: boolean
}
