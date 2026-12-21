import type { RepairAction } from './types.ts'

const SMART_DOUBLE = /[\u201C\u201D\u201E\u201F\u2033\u2036]/g
const SMART_SINGLE = /[\u2018\u2019\u201A\u201B\u2032\u2035]/g

export interface Stage1Result {
  text: string
  actions: RepairAction[]
}

function action(code: string, message: string, before?: string, after?: string): RepairAction {
  return { stage: 1, code, message, before, after }
}

function normalizeSmartQuotes(input: string, actions: RepairAction[]): string {
  const next = input.replace(SMART_DOUBLE, '"').replace(SMART_SINGLE, "'")
  if (next !== input) {
    actions.push(action('smart_quotes', 'Normalized curly/smart quotes to ASCII quotes'))
  }
  return next
}

function stripMarkdownFences(input: string, actions: RepairAction[]): string {
  const closed = input.match(/```(?:json|JSON|javascript|js|ts)?\s*\r?\n?([\s\S]*?)```/)
  if (closed) {
    actions.push(action('markdown_fence', 'Stripped markdown code fence around the tool-call payload'))
    return closed[1].trim()
  }
  const open = input.match(/```(?:json|JSON|javascript|js|ts)?\s*\r?\n?([\s\S]*)$/)
  if (open && /[[{]/.test(open[1])) {
    actions.push(action('markdown_fence_unclosed', 'Stripped an unclosed markdown fence from truncated output'))
    return open[1].trim()
  }
  return input
}

function findJsonStart(input: string): number {
  let inString = false
  let quote: '"' | "'" | null = null
  let escape = false
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (inString) {
      if (escape) {
        escape = false
        continue
      }
      if (ch === '\\') {
        escape = true
        continue
      }
      if (ch === quote) {
        inString = false
        quote = null
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      inString = true
      quote = ch
      continue
    }
    if (ch === '{' || ch === '[') return i
  }
  return -1
}

function findJsonEnd(input: string): number {
  const stack: string[] = []
  let inString = false
  let quote: '"' | "'" | null = null
  let escape = false
  let started = false

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (inString) {
      if (escape) {
        escape = false
        continue
      }
      if (ch === '\\') {
        escape = true
        continue
      }
      if (ch === quote) {
        inString = false
        quote = null
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      inString = true
      quote = ch
      continue
    }
    if (ch === '/' && input[i + 1] === '/') {
      while (i < input.length && input[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && input[i + 1] === '*') {
      i += 2
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i += 1
      i += 1
      continue
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch)
      started = true
      continue
    }
    if (ch === '}' || ch === ']') {
      const open = stack.pop()
      if (!open) return -1
      if ((ch === '}' && open !== '{') || (ch === ']' && open !== '[')) return -1
      if (started && stack.length === 0) return i
    }
  }
  return -1
}

function extractEnvelope(input: string, actions: RepairAction[]): string {
  const start = findJsonStart(input)
  if (start < 0) return input.trim()

  const preamble = input.slice(0, start).trim()
  let body = input.slice(start)
  if (preamble.length > 0) {
    actions.push(action('preamble', 'Removed conversational preamble before the JSON envelope', preamble.slice(0, 80)))
  }

  const end = findJsonEnd(body)
  if (end >= 0) {
    const post = body.slice(end + 1).trim()
    if (post.length > 0) {
      actions.push(action('postscript', 'Removed conversational postscript after the JSON envelope', post.slice(0, 80)))
      body = body.slice(0, end + 1)
    }
  }
  return body.trim()
}

function escapeForDoubleQuoted(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]
    const code = ch.charCodeAt(0)
    if (ch === '"') out += '\\"'
    else if (ch === '\\') out += '\\\\'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, '0')}`
    else out += ch
  }
  return out
}

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_$]/.test(ch)
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch)
}

function skipComment(input: string, index: number): number {
  if (input[index] === '/' && input[index + 1] === '/') {
    let i = index + 2
    while (i < input.length && input[i] !== '\n') i += 1
    return i
  }
  if (input[index] === '/' && input[index + 1] === '*') {
    let i = index + 2
    while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i += 1
    return Math.min(input.length, i + 2)
  }
  return index
}

function lookAheadNonTrivia(input: string, index: number): number {
  let i = index
  while (i < input.length) {
    const ch = input[i]
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1
      continue
    }
    const afterComment = skipComment(input, i)
    if (afterComment !== i) {
      i = afterComment
      continue
    }
    break
  }
  return i
}

function rewriteLexical(input: string, actions: RepairAction[]): string {
  const out: string[] = []
  const stack: Array<'object' | 'array'> = []
  let i = 0
  let expectingKey = false
  let comments = 0
  let singleQuoted = 0
  let trailingCommas = 0
  let unquotedKeys = 0
  let pythonLiterals = 0

  const current = (): 'object' | 'array' | null => stack[stack.length - 1] ?? null

  while (i < input.length) {
    const ch = input[i]

    if (ch === '/' && (input[i + 1] === '/' || input[i + 1] === '*')) {
      i = skipComment(input, i)
      comments += 1
      continue
    }

    if (ch === '"') {
      const start = i
      i += 1
      let closed = false
      while (i < input.length) {
        const c = input[i]
        if (c === '\\' && i + 1 < input.length) {
          i += 2
          continue
        }
        if (c === '"') {
          closed = true
          i += 1
          break
        }
        i += 1
      }
      out.push(closed ? input.slice(start, i) : input.slice(start))
      expectingKey = false
      continue
    }

    if (ch === "'") {
      i += 1
      let value = ''
      let closed = false
      while (i < input.length) {
        const c = input[i]
        if (c === '\\' && i + 1 < input.length) {
          const next = input[i + 1]
          if (next === "'" || next === '"' || next === '\\') {
            value += next
            i += 2
            continue
          }
          value += next
          i += 2
          continue
        }
        if (c === "'") {
          closed = true
          i += 1
          break
        }
        value += c
        i += 1
      }
      singleQuoted += 1
      out.push(closed ? `"${escapeForDoubleQuoted(value)}"` : `"${escapeForDoubleQuoted(value)}`)
      expectingKey = false
      continue
    }

    if (ch === '{') {
      stack.push('object')
      expectingKey = true
      out.push(ch)
      i += 1
      continue
    }
    if (ch === '[') {
      stack.push('array')
      expectingKey = false
      out.push(ch)
      i += 1
      continue
    }
    if (ch === '}' || ch === ']') {
      stack.pop()
      expectingKey = false
      out.push(ch)
      i += 1
      continue
    }
    if (ch === ':') {
      expectingKey = false
      out.push(ch)
      i += 1
      continue
    }
    if (ch === ',') {
      const nextIdx = lookAheadNonTrivia(input, i + 1)
      const next = input[nextIdx]
      if (next === '}' || next === ']' || next === undefined) {
        trailingCommas += 1
        i += 1
        continue
      }
      expectingKey = current() === 'object'
      out.push(ch)
      i += 1
      continue
    }

    if (expectingKey && current() === 'object' && isIdentStart(ch)) {
      let j = i + 1
      while (j < input.length && isIdentPart(input[j])) j += 1
      const ident = input.slice(i, j)
      const after = lookAheadNonTrivia(input, j)
      if (input[after] === ':') {
        out.push(`"${ident}"`)
        unquotedKeys += 1
        i = j
        expectingKey = false
        continue
      }
    }

    if (isIdentStart(ch) && current() !== null) {
      let j = i + 1
      while (j < input.length && isIdentPart(input[j])) j += 1
      const ident = input.slice(i, j)
      if (ident === 'True' || ident === 'False' || ident === 'None') {
        const mapped = ident === 'True' ? 'true' : ident === 'False' ? 'false' : 'null'
        out.push(mapped)
        pythonLiterals += 1
        i = j
        continue
      }
    }

    out.push(ch)
    i += 1
  }

  if (comments > 0) actions.push(action('comments', `Removed ${comments} // or /* */ comment${comments === 1 ? '' : 's'}`))
  if (singleQuoted > 0) {
    actions.push(action('single_quotes', `Rewrote ${singleQuoted} single-quoted string${singleQuoted === 1 ? '' : 's'} as JSON strings`))
  }
  if (trailingCommas > 0) {
    actions.push(action('trailing_commas', `Removed ${trailingCommas} trailing comma${trailingCommas === 1 ? '' : 's'}`))
  }
  if (unquotedKeys > 0) {
    actions.push(action('unquoted_keys', `Quoted ${unquotedKeys} unquoted object key${unquotedKeys === 1 ? '' : 's'}`))
  }
  if (pythonLiterals > 0) {
    actions.push(action('python_literals', `Normalized ${pythonLiterals} Python True/False/None literal${pythonLiterals === 1 ? '' : 's'}`))
  }

  return out.join('')
}

export function sanitizeLexical(raw: string): Stage1Result {
  const actions: RepairAction[] = []
  let text = raw.replace(/^\uFEFF/, '')
  text = normalizeSmartQuotes(text, actions)
  text = stripMarkdownFences(text, actions)
  text = extractEnvelope(text, actions)
  text = rewriteLexical(text, actions)
  return { text, actions }
}
