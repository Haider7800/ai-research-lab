export type Source = 'demo' | 'webcam' | 'upload'

export type DemoMode = 'clean' | 'blur' | 'glare' | 'dark'

export type Decision = 'PASS' | 'WARN' | 'REJECT'

export type MetricKey = 'sharpness' | 'glare' | 'dark' | 'bright'

export type Band = 'ok' | 'warn' | 'bad'

export type Thresholds = {
  minSharpness: number
  maxGlarePct: number
  maxDarkClipPct: number
  maxBrightClipPct: number
}

export type GateEvent = {
  id: number
  time: string
  decision: Decision
  message: string
}
