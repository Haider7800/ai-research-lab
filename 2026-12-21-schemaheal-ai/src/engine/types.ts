export type Verdict = 'PASS' | 'HEALED' | 'ESCALATE'

export type StageStatus = 'clean' | 'repaired' | 'escalated' | 'skipped'

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }

export interface RepairAction {
  stage: 1 | 2 | 3 | 4 | 5
  code: string
  message: string
  path?: string
  before?: string
  after?: string
}

export interface StageTrace {
  id: 1 | 2 | 3 | 4 | 5
  name: string
  shortName: string
  status: StageStatus
  durationMs: number
  actions: RepairAction[]
  summary: string
}

export interface ValidationCheck {
  id: string
  label: string
  ok: boolean
  detail: string
}

export interface ProvenanceTag {
  path: string
  label: string
  detail: string
}

export interface SchemaProperty {
  type: 'string' | 'number' | 'boolean' | 'array'
  required: boolean
  identifier?: boolean
  enum?: string[]
  minimum?: number
  maximum?: number
  items?: { type: 'string' }
  aliases?: string[]
  default?: JsonValue
  description: string
}

export interface ToolSchema {
  name: string
  description: string
  required: string[]
  properties: Record<string, SchemaProperty>
}

export interface PipelineResult {
  verdict: Verdict
  rawInput: string
  parsed: JsonValue | null
  repaired: JsonValue | null
  repairedText: string
  stages: StageTrace[]
  totalMs: number
  repairsApplied: number
  validation: ValidationCheck[]
  provenance: ProvenanceTag[]
  escalateReason?: string
}

export interface ScenarioDefinition {
  id: string
  index: number
  title: string
  blurb: string
  expected: Verdict
  raw: string
}
