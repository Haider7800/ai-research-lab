import { isPlainObject } from './json.ts'
import type { JsonValue, RepairAction, ToolSchema, ValidationCheck, Verdict } from './types.ts'

export interface Stage5Result {
  verdict: Verdict
  checks: ValidationCheck[]
  actions: RepairAction[]
  escalateReason?: string
}

function check(id: string, label: string, ok: boolean, detail: string): ValidationCheck {
  return { id, label, ok, detail }
}

function typeOf(value: JsonValue): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

export function validateStrict(
  value: JsonValue | null,
  schema: ToolSchema,
  repairsApplied: number,
  parseError?: string,
): Stage5Result {
  const checks: ValidationCheck[] = []
  const actions: RepairAction[] = []

  if (value === null) {
    checks.push(check('parse', 'JSON parse', false, parseError ?? 'Unparseable after lexical repair'))
    checks.push(check('identity', 'incident_id identity', false, 'Cannot inspect identity'))
    return {
      verdict: 'ESCALATE',
      checks,
      actions: [
        {
          stage: 5,
          code: 'escalate_unparseable',
          message: 'Irreparable corruption — escalate to LLM retry instead of fabricating a payload',
        },
      ],
      escalateReason: parseError ?? 'Payload remained unparseable after Stages 1–2',
    }
  }

  checks.push(check('parse', 'JSON parse', true, 'parsed'))

  if (!isPlainObject(value)) {
    checks.push(check('type_object', 'Root object', false, `Received ${typeOf(value)}`))
    return {
      verdict: 'ESCALATE',
      checks,
      actions: [
        {
          stage: 5,
          code: 'escalate_root_type',
          message: 'Root payload is not an object — escalate to LLM retry',
        },
      ],
      escalateReason: 'Root value is not a JSON object',
    }
  }

  checks.push(check('type_object', 'Root object', true, schema.name))

  const missingRequired = schema.required.filter((key) => value[key] === undefined || value[key] === null)
  const missingIdentifier = missingRequired.filter((key) => schema.properties[key]?.identifier)
  checks.push(
    check(
      'required',
      'Required fields',
      missingRequired.length === 0,
      missingRequired.length === 0 ? '7/7 present' : `Missing: ${missingRequired.join(', ')}`,
    ),
  )
  checks.push(
    check(
      'identity',
      'incident_id identity',
      missingIdentifier.length === 0 && typeof value.incident_id === 'string' && value.incident_id.trim().length > 0,
      missingIdentifier.length > 0
        ? 'missing — not fabricated'
        : typeof value.incident_id === 'string' && value.incident_id.trim().length > 0
          ? String(value.incident_id)
          : 'empty',
    ),
  )

  const typeFailures: string[] = []
  const enumFailures: string[] = []
  const rangeFailures: string[] = []

  for (const [key, prop] of Object.entries(schema.properties)) {
    const current = value[key]
    if (current === undefined) continue
    if (prop.type === 'array') {
      if (!Array.isArray(current)) typeFailures.push(`${key} expected array`)
      else if (prop.items?.type === 'string' && current.some((item) => typeof item !== 'string')) {
        typeFailures.push(`${key} items must be strings`)
      }
    } else if (typeOf(current) !== prop.type) {
      typeFailures.push(`${key} expected ${prop.type}, got ${typeOf(current)}`)
    }

    if (prop.enum && typeof current === 'string' && !prop.enum.includes(current)) {
      enumFailures.push(`${key}="${current}"`)
    }
    if (prop.type === 'number' && typeof current === 'number') {
      if (prop.minimum !== undefined && current < prop.minimum) rangeFailures.push(`${key} < ${prop.minimum}`)
      if (prop.maximum !== undefined && current > prop.maximum) rangeFailures.push(`${key} > ${prop.maximum}`)
    }
  }

  checks.push(
    check('types', 'Field types', typeFailures.length === 0, typeFailures.join('; ') || 'match schema'),
  )
  checks.push(
    check('enums', 'Enum values', enumFailures.length === 0, enumFailures.join('; ') || 'canonical'),
  )
  checks.push(
    check('ranges', 'Numeric bounds', rangeFailures.length === 0, rangeFailures.join('; ') || '0..100'),
  )

  const identityOk = checks.find((item) => item.id === 'identity')?.ok === true
  const structurallyValid =
    missingRequired.length === 0 && typeFailures.length === 0 && enumFailures.length === 0 && rangeFailures.length === 0 && identityOk

  if (!structurallyValid) {
    const reason = !identityOk
      ? 'Missing un-inferable required identifier incident_id — escalate instead of fabricating data'
      : missingRequired.length > 0
        ? `Missing required field(s): ${missingRequired.join(', ')}`
        : typeFailures[0] ?? enumFailures[0] ?? rangeFailures[0] ?? 'Strict schema validation failed'
    actions.push({
      stage: 5,
      code: 'escalate_schema',
      message: reason,
    })
    return { verdict: 'ESCALATE', checks, actions, escalateReason: reason }
  }

  if (repairsApplied === 0) {
    actions.push({
      stage: 5,
      code: 'pass',
      message: 'Payload already satisfied the strict tool schema — 0 repairs, 0 LLM retries',
    })
    return { verdict: 'PASS', checks, actions }
  }

  actions.push({
    stage: 5,
    code: 'healed',
    message: `Repaired cleanly with ${repairsApplied} action${repairsApplied === 1 ? '' : 's'} — 0 LLM retries needed`,
  })
  return { verdict: 'HEALED', checks, actions }
}
