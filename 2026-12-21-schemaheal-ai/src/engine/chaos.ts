import { CLEAN_PAYLOAD } from './scenarios.ts'
import { isPlainObject, tryParseJson } from './json.ts'
import type { JsonValue } from './types.ts'

type ChaosOp = (input: string, rng: () => number) => string

function pick<T>(items: T[], rng: () => number): T {
  return items[Math.floor(rng() * items.length) % items.length]
}

function parseObject(input: string): Record<string, JsonValue> | null {
  const parsed = tryParseJson(input)
  if (parsed.ok && isPlainObject(parsed.value)) return parsed.value
  return null
}

const wrapMarkdown: ChaosOp = (input) => `Here is the tool call you asked for:\n\n\`\`\`json\n${input}\n\`\`\`\n\nDone.`

const singleQuotes: ChaosOp = (input) => input.replace(/"/g, "'")

const trailingCommas: ChaosOp = (input) =>
  input.replace(/(\n\s*)([}\]])/g, ',$1$2').replace(/([^,\s])(\s*[}\]])/g, '$1,$2')

const smartQuotes: ChaosOp = (input) => input.replace(/"/g, '“').replace(/'/g, '’')

const lineComment: ChaosOp = (input) => input.replace('{', '{\n  // agent note: retry budget exhausted')

const camelCaseKeys: ChaosOp = (input) => {
  const obj = parseObject(input)
  if (!obj) return input
  const mapped: Record<string, JsonValue> = {}
  for (const [key, value] of Object.entries(obj)) {
    const camel = key.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase())
    mapped[camel] = value
  }
  return JSON.stringify(mapped, null, 2)
}

const stringifyScalars: ChaosOp = (input) => {
  const obj = parseObject(input)
  if (!obj) return input
  if (typeof obj.error_rate_pct === 'number') obj.error_rate_pct = String(obj.error_rate_pct)
  if (typeof obj.auto_page === 'boolean') obj.auto_page = obj.auto_page ? 'true' : 'false'
  if (Array.isArray(obj.affected_endpoints) && obj.affected_endpoints.length > 0) {
    obj.affected_endpoints = obj.affected_endpoints[0]
  }
  return JSON.stringify(obj, null, 2)
}

const hallucinate: ChaosOp = (input) => {
  const obj = parseObject(input)
  if (!obj) return input
  obj.severity = 'SUPER_CRITICAL'
  obj.region = 'us-east'
  obj.error_rate_pct = 142.8
  return JSON.stringify(obj, null, 2)
}

const truncate: ChaosOp = (input) => {
  const marker = input.lastIndexOf('affected_endpoints')
  if (marker >= 0) {
    const cut = Math.min(input.length - 1, marker + 28)
    return input.slice(0, Math.max(cut, 24))
  }
  const cut = Math.max(24, input.length - 18)
  return input.slice(0, cut)
}

const dropId: ChaosOp = (input) => {
  const obj = parseObject(input)
  if (!obj) return input.replace(/"incident_id"\s*:\s*"[^"]*"\s*,?/, '')
  delete obj.incident_id
  return JSON.stringify(obj, null, 2)
}

const HEALABLE_OPS: ChaosOp[] = [
  wrapMarkdown,
  singleQuotes,
  trailingCommas,
  smartQuotes,
  lineComment,
  camelCaseKeys,
  stringifyScalars,
  hallucinate,
  truncate,
]

export function injectChaos(current: string, rng: () => number = Math.random): string {
  const source = current.trim().length > 0 ? current : CLEAN_PAYLOAD
  const dropIdentity = rng() < 0.22
  const count = 2 + Math.floor(rng() * 2)
  let next = source
  const used = new Set<ChaosOp>()
  for (let i = 0; i < count; i += 1) {
    let op = pick(HEALABLE_OPS, rng)
    let guard = 0
    while (used.has(op) && guard < 8) {
      op = pick(HEALABLE_OPS, rng)
      guard += 1
    }
    used.add(op)
    next = op(next, rng)
  }
  if (dropIdentity) next = dropId(next, rng)
  return next
}
