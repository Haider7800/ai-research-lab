import { cloneJson, formatUnknown, isPlainObject, tryParseJson } from './json.ts'
import { canonicalKey, closestKey } from './similarity.ts'
import type { JsonValue, RepairAction, SchemaProperty, ToolSchema } from './types.ts'

export interface Stage3Result {
  value: JsonValue
  actions: RepairAction[]
}

function action(code: string, message: string, path?: string, before?: string, after?: string): RepairAction {
  return { stage: 3, code, message, path, before, after }
}

function unwrapToolEnvelope(value: JsonValue, actions: RepairAction[]): JsonValue {
  if (!isPlainObject(value)) return value

  const candidates: Array<{ key: string; inner: JsonValue }> = []
  if ('arguments' in value) candidates.push({ key: 'arguments', inner: value.arguments })
  if ('parameters' in value) candidates.push({ key: 'parameters', inner: value.parameters })
  if (isPlainObject(value.function) && 'arguments' in value.function) {
    candidates.push({ key: 'function.arguments', inner: value.function.arguments })
  }

  for (const candidate of candidates) {
    let inner = candidate.inner
    if (typeof inner === 'string') {
      const parsed = tryParseJson(inner)
      if (parsed.ok) inner = parsed.value
    }
    if (isPlainObject(inner) && ('incident_id' in inner || 'incidentId' in inner || 'service_name' in inner || 'serviceName' in inner)) {
      actions.push(action('unwrap_envelope', `Unwrapped tool-call envelope field "${candidate.key}"`, candidate.key))
      return inner
    }
  }
  return value
}

function aliasIndex(schema: ToolSchema): Map<string, string> {
  const map = new Map<string, string>()
  for (const [key, prop] of Object.entries(schema.properties)) {
    map.set(canonicalKey(key), key)
    for (const alias of prop.aliases ?? []) {
      map.set(canonicalKey(alias), key)
    }
  }
  return map
}

function resolveKey(rawKey: string, schema: ToolSchema, aliases: Map<string, string>): string | null {
  if (rawKey in schema.properties) return rawKey
  const mapped = aliases.get(canonicalKey(rawKey))
  if (mapped) return mapped
  return closestKey(rawKey, Object.keys(schema.properties))
}

function parseNumericString(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const cleaned = trimmed.replace(/[$€£¥,\s]/g, '').replace(/%$/, '')
  if (!/^[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?$/.test(cleaned)) return null
  const num = Number(cleaned)
  return Number.isFinite(num) ? num : null
}

function coerceBoolean(value: JsonValue): boolean | null {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (value === 1) return true
    if (value === 0) return false
    return null
  }
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase()
    if (['true', 'yes', 'y', '1', 'on'].includes(lower)) return true
    if (['false', 'no', 'n', '0', 'off'].includes(lower)) return false
  }
  return null
}

function coerceValue(value: JsonValue, prop: SchemaProperty, path: string, actions: RepairAction[]): JsonValue {
  if (prop.type === 'string') {
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') {
      const next = String(value)
      actions.push(action('coerce_string', `Coerced ${path} to string`, path, formatUnknown(value), next))
      return next
    }
    return value
  }

  if (prop.type === 'number') {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string') {
      const parsed = parseNumericString(value)
      if (parsed !== null) {
        actions.push(action('coerce_number', `Coerced ${path} from string to number`, path, value, String(parsed)))
        return parsed
      }
    }
    if (typeof value === 'boolean') {
      const next = value ? 1 : 0
      actions.push(action('coerce_number', `Coerced ${path} from boolean to number`, path, String(value), String(next)))
      return next
    }
    return value
  }

  if (prop.type === 'boolean') {
    if (typeof value === 'boolean') return value
    const parsed = coerceBoolean(value)
    if (parsed !== null) {
      actions.push(action('coerce_boolean', `Coerced ${path} to boolean`, path, formatUnknown(value), String(parsed)))
      return parsed
    }
    return value
  }

  if (prop.type === 'array') {
    let arr: JsonValue[]
    if (Array.isArray(value)) {
      arr = value
    } else {
      arr = [value]
      actions.push(action('scalar_to_array', `Wrapped scalar ${path} as a single-item array`, path, formatUnknown(value)))
    }
    if (prop.items?.type === 'string') {
      return arr.map((item, index) => {
        if (typeof item === 'string') return item
        if (typeof item === 'number' || typeof item === 'boolean') {
          const next = String(item)
          actions.push(
            action('coerce_string', `Coerced ${path}[${index}] to string`, `${path}[${index}]`, formatUnknown(item), next),
          )
          return next
        }
        return item
      })
    }
    return arr
  }

  return value
}

export function coerceAndAlign(input: JsonValue, schema: ToolSchema): Stage3Result {
  const actions: RepairAction[] = []
  const unwrapped = unwrapToolEnvelope(cloneJson(input), actions)
  if (!isPlainObject(unwrapped)) {
    return { value: unwrapped, actions }
  }

  const aliases = aliasIndex(schema)
  const aligned: Record<string, JsonValue> = {}
  const claimed = new Set<string>()

  const entries = Object.entries(unwrapped)
  const exactFirst = [
    ...entries.filter(([key]) => key in schema.properties),
    ...entries.filter(([key]) => !(key in schema.properties)),
  ]

  for (const [rawKey, rawValue] of exactFirst) {
    const resolved = resolveKey(rawKey, schema, aliases)
    if (!resolved) {
      actions.push(action('drop_unknown_key', `Dropped unknown key "${rawKey}"`, rawKey, formatUnknown(rawValue)))
      continue
    }
    if (claimed.has(resolved)) {
      actions.push(action('drop_duplicate_alias', `Ignored duplicate alias "${rawKey}" for "${resolved}"`, resolved))
      continue
    }
    claimed.add(resolved)
    if (resolved !== rawKey) {
      actions.push(action('align_key', `Aligned key "${rawKey}" → "${resolved}"`, resolved, rawKey, resolved))
    }
    const prop = schema.properties[resolved]
    aligned[resolved] = coerceValue(rawValue, prop, resolved, actions)
  }

  return { value: aligned, actions }
}
