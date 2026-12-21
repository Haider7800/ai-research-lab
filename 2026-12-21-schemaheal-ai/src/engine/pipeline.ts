import { formatPayload, isPlainObject, tryParseJson } from './json.ts'
import { CREATE_INCIDENT_TICKET_SCHEMA, SCHEMA_FIELD_ORDER } from './schema.ts'
import { sanitizeLexical } from './stage1-sanitize.ts'
import { balanceBrackets } from './stage2-balance.ts'
import { coerceAndAlign } from './stage3-coerce.ts'
import { repairSemantics } from './stage4-semantic.ts'
import { validateStrict } from './stage5-validate.ts'
import type {
  JsonValue,
  PipelineResult,
  ProvenanceTag,
  RepairAction,
  StageStatus,
  StageTrace,
  ToolSchema,
} from './types.ts'

const STAGE_META = [
  { id: 1 as const, name: 'Lexical & Envelope Sanitizer', shortName: 'Sanitize' },
  { id: 2 as const, name: 'AST Brace & Bracket Balancer', shortName: 'Balance' },
  { id: 3 as const, name: 'Schema Type Coercer & Key Aligner', shortName: 'Coerce' },
  { id: 4 as const, name: 'Semantic Enum & Range Repair', shortName: 'Semantic' },
  { id: 5 as const, name: 'Strict Validator & Escalation Gate', shortName: 'Validate' },
]

function now(): number {
  return performance.now()
}

function statusFor(actions: RepairAction[], escalated: boolean, skipped: boolean): StageStatus {
  if (skipped) return 'skipped'
  if (escalated) return 'escalated'
  return actions.length > 0 ? 'repaired' : 'clean'
}

function summarize(actions: RepairAction[], skipped: boolean, escalated: boolean): string {
  if (skipped) return 'Skipped — earlier stage could not recover a parseable payload'
  if (escalated && actions.length === 0) return 'Escalated to LLM retry'
  if (actions.length === 0) return 'No repairs needed'
  if (escalated) return actions[0]?.message ?? 'Escalated to LLM retry'
  return `${actions.length} repair${actions.length === 1 ? '' : 's'} applied`
}

function orderPayload(value: JsonValue): JsonValue {
  if (!isPlainObject(value)) return value
  const ordered: Record<string, JsonValue> = {}
  for (const key of SCHEMA_FIELD_ORDER) {
    if (key in value) ordered[key] = value[key]
  }
  for (const [key, entry] of Object.entries(value)) {
    if (!(key in ordered)) ordered[key] = entry
  }
  return ordered
}

function provenanceFrom(actions: RepairAction[]): ProvenanceTag[] {
  return actions
    .filter((item) => item.stage >= 3 && item.path)
    .map((item) => ({
      path: item.path ?? '',
      label: item.code,
      detail: item.message,
    }))
}

function skippedStage(id: 3 | 4, durationMs: number): StageTrace {
  const meta = STAGE_META[id - 1]
  return {
    id,
    name: meta.name,
    shortName: meta.shortName,
    status: 'skipped',
    durationMs,
    actions: [],
    summary: summarize([], true, false),
  }
}

export function runPipeline(rawInput: string, schema: ToolSchema = CREATE_INCIDENT_TICKET_SCHEMA): PipelineResult {
  const t0 = now()

  const s1Start = now()
  const stage1 = sanitizeLexical(rawInput)
  const s1End = now()

  const s2Start = now()
  const stage2 = balanceBrackets(stage1.text)
  const s2End = now()

  const parsed = tryParseJson(stage2.text)
  const stages: StageTrace[] = [
    {
      id: 1,
      name: STAGE_META[0].name,
      shortName: STAGE_META[0].shortName,
      status: statusFor(stage1.actions, false, false),
      durationMs: s1End - s1Start,
      actions: stage1.actions,
      summary: summarize(stage1.actions, false, false),
    },
    {
      id: 2,
      name: STAGE_META[1].name,
      shortName: STAGE_META[1].shortName,
      status: statusFor(stage2.actions, false, false),
      durationMs: s2End - s2Start,
      actions: stage2.actions,
      summary: summarize(stage2.actions, false, false),
    },
  ]

  let repaired: JsonValue | null = null
  let repairsApplied = stage1.actions.length + stage2.actions.length
  const allActions: RepairAction[] = [...stage1.actions, ...stage2.actions]

  if (!parsed.ok) {
    const skipStart = now()
    stages.push(skippedStage(3, 0))
    stages.push(skippedStage(4, 0))
    const skipEnd = now()
    stages[2].durationMs = (skipEnd - skipStart) / 2
    stages[3].durationMs = (skipEnd - skipStart) / 2

    const s5Start = now()
    const stage5 = validateStrict(null, schema, repairsApplied, parsed.error)
    const s5End = now()
    stages.push({
      id: 5,
      name: STAGE_META[4].name,
      shortName: STAGE_META[4].shortName,
      status: 'escalated',
      durationMs: s5End - s5Start,
      actions: stage5.actions,
      summary: summarize(stage5.actions, false, true),
    })

    return {
      verdict: 'ESCALATE',
      rawInput,
      parsed: null,
      repaired: null,
      repairedText: '',
      stages,
      totalMs: now() - t0,
      repairsApplied,
      validation: stage5.checks,
      provenance: provenanceFrom(allActions),
      escalateReason: stage5.escalateReason,
    }
  }

  const s3Start = now()
  const stage3 = coerceAndAlign(parsed.value, schema)
  const s3End = now()
  repairsApplied += stage3.actions.length
  allActions.push(...stage3.actions)
  stages.push({
    id: 3,
    name: STAGE_META[2].name,
    shortName: STAGE_META[2].shortName,
    status: statusFor(stage3.actions, false, false),
    durationMs: s3End - s3Start,
    actions: stage3.actions,
    summary: summarize(stage3.actions, false, false),
  })

  const s4Start = now()
  const stage4 = repairSemantics(stage3.value, schema, repairsApplied > 0)
  const s4End = now()
  repairsApplied += stage4.actions.length
  allActions.push(...stage4.actions)
  stages.push({
    id: 4,
    name: STAGE_META[3].name,
    shortName: STAGE_META[3].shortName,
    status: statusFor(stage4.actions, false, false),
    durationMs: s4End - s4Start,
    actions: stage4.actions,
    summary: summarize(stage4.actions, false, false),
  })

  repaired = orderPayload(stage4.value)

  const s5Start = now()
  const stage5 = validateStrict(repaired, schema, repairsApplied)
  const s5End = now()
  const escalated = stage5.verdict === 'ESCALATE'
  stages.push({
    id: 5,
    name: STAGE_META[4].name,
    shortName: STAGE_META[4].shortName,
    status: escalated ? 'escalated' : stage5.verdict === 'PASS' ? 'clean' : 'repaired',
    durationMs: s5End - s5Start,
    actions: stage5.actions,
    summary:
      stage5.verdict === 'PASS'
        ? 'Payload already valid — 0 repairs, 0 LLM retries'
        : stage5.verdict === 'HEALED'
          ? `Validation passed after ${repairsApplied} repair${repairsApplied === 1 ? '' : 's'} — 0 LLM retries`
          : (stage5.escalateReason ?? 'Escalated to LLM retry'),
  })
  allActions.push(...stage5.actions)

  return {
    verdict: stage5.verdict,
    rawInput,
    parsed: parsed.value,
    repaired,
    repairedText: repaired === null ? '' : formatPayload(repaired),
    stages,
    totalMs: now() - t0,
    repairsApplied: stage1.actions.length + stage2.actions.length + stage3.actions.length + stage4.actions.length,
    validation: stage5.checks,
    provenance: provenanceFrom(allActions),
    escalateReason: stage5.escalateReason,
  }
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

export function mean(values: number[]): number {
  if (values.length === 0) return 0
  return values.reduce((sum, value) => sum + value, 0) / values.length
}
