import type { JsonValue } from './types.ts'

export function isPlainObject(value: unknown): value is Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function tryParseJson(text: string): { ok: true; value: JsonValue } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) as JsonValue }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'JSON.parse failed' }
  }
}

export function stableStringify(value: JsonValue, space = 2): string {
  return JSON.stringify(value, null, space)
}

function pretty(value: JsonValue, indent: number): string {
  const pad = '  '.repeat(indent)
  const inner = '  '.repeat(indent + 1)
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]'
    if (value.every((item) => item === null || typeof item !== 'object')) {
      const inline = `[${value.map((item) => JSON.stringify(item)).join(', ')}]`
      if (inline.length <= 56) return inline
    }
    return `[\n${value.map((item) => `${inner}${pretty(item, indent + 1)}`).join(',\n')}\n${pad}]`
  }
  const entries = Object.entries(value)
  if (entries.length === 0) return '{}'
  return `{\n${entries
    .map(([key, entry]) => `${inner}${JSON.stringify(key)}: ${pretty(entry, indent + 1)}`)
    .join(',\n')}\n${pad}}`
}

export function formatPayload(value: JsonValue): string {
  return pretty(value, 0)
}

export function cloneJson<T extends JsonValue>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function formatUnknown(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}
