export type Language = 'python' | 'javascript' | 'typescript'

export type Severity = 'critical' | 'high' | 'medium' | 'low'

export type RuleId =
  | 'infinite_loop'
  | 'mutable_default'
  | 'sql_injection'
  | 'eval_exec'
  | 'unguarded_async'
  | 'missing_base_case'
  | 'hardcoded_secret'
  | 'bare_except'
  | 'loose_equality'
  | 'console_leak'

export type RoastIntensity = 'polite' | 'brutal'

export type CircuitState = 'CLOSED' | 'HALF-OPEN' | 'OPEN'

export type AgentId = 'scanner' | 'roast' | 'patch' | 'verifier'

export type StageStatus = 'idle' | 'running' | 'done' | 'failed' | 'halted'

export interface Finding {
  id: string
  rule: RuleId
  severity: Severity
  line: number
  snippet: string
  title: string
  message: string
}

export interface DiffLine {
  kind: 'equal' | 'add' | 'remove'
  text: string
  leftNo?: number
  rightNo?: number
}

export interface RoastResult {
  headline: string
  body: string
  bullets: string[]
  intensity: RoastIntensity
}

export interface PatchResult {
  original: string
  patched: string
  diff: DiffLine[]
  changed: boolean
  notes: string[]
}

export interface VerifyResult {
  status: 'PASS' | 'FAIL'
  remaining: Finding[]
  criticalCount: number
  highCount: number
  reason: string
  simulated: boolean
}

export interface BreakerEvent {
  iteration: number
  state: CircuitState
  hash: string
  latencyMs: number
  reason: string
}

export interface BreakerSnapshot {
  state: CircuitState
  consecutiveFailures: number
  hashes: string[]
  history: BreakerEvent[]
  tripTimeMs: number | null
  iterationsHalted: number
  reason: string | null
  tokensSaved: number
  oscillation: boolean
}

export interface StageTiming {
  stage: AgentId
  latencyMs: number
  iteration?: number
}

export interface PipelineResult {
  language: Language
  findings: Finding[]
  roast: RoastResult
  patch: PatchResult
  verify: VerifyResult
  breaker: BreakerSnapshot
  stageTimings: StageTiming[]
  totalLatencyMs: number
  halted: boolean
  runaway: boolean
}

export interface Preset {
  id: string
  filename: string
  language: Language
  title: string
  blurb: string
  code: string
}
