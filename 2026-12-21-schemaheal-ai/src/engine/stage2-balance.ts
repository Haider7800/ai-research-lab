import type { RepairAction } from './types.ts'

export interface Stage2Result {
  text: string
  actions: RepairAction[]
}

interface ScanState {
  inString: boolean
  escape: boolean
  stack: Array<'{' | '['>
}

function action(code: string, message: string, before?: string, after?: string): RepairAction {
  return { stage: 2, code, message, before, after }
}

function scan(input: string): ScanState {
  const stack: Array<'{' | '['> = []
  let inString = false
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
      if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{' || ch === '[') stack.push(ch)
    else if (ch === '}' && stack[stack.length - 1] === '{') stack.pop()
    else if (ch === ']' && stack[stack.length - 1] === '[') stack.pop()
  }
  return { inString, escape, stack }
}

function trimEndWs(input: string): string {
  return input.replace(/\s+$/g, '')
}

function lastUnescapedQuote(input: string): number {
  let inString = false
  let escape = false
  let lastOpen = -1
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
      if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      lastOpen = i
    }
  }
  return lastOpen
}

function stripTrailingKey(input: string): string {
  const s = trimEndWs(input)
  if (s.endsWith('"')) {
    let i = s.length - 2
    let escape = false
    while (i >= 0) {
      if (s[i] === '"' && !escape) break
      escape = s[i] === '\\' ? !escape : false
      i -= 1
    }
    if (i >= 0) {
      const before = trimEndWs(s.slice(0, i))
      if (before.endsWith('{') || before.endsWith(',')) {
        return before.endsWith(',') ? trimEndWs(before.slice(0, -1)) : before
      }
    }
  }
  const ident = s.match(/^(.*?)([A-Za-z_][A-Za-z0-9_]*)$/)
  if (ident) {
    const before = trimEndWs(ident[1])
    if (before.endsWith('{') || before.endsWith(',')) {
      return before.endsWith(',') ? trimEndWs(before.slice(0, -1)) : before
    }
  }
  return s
}

function completeLiteralPrefix(word: string): string | null {
  const lower = word.toLowerCase()
  const literals = ['true', 'false', 'null']
  const hits = literals.filter((item) => item.startsWith(lower) && lower.length > 0)
  return hits.length === 1 ? hits[0] : null
}

function repairEofFragments(input: string, actions: RepairAction[]): string {
  let s = input
  let guard = 0
  while (guard < 40) {
    guard += 1
    const before = s
    s = trimEndWs(s)

    if (s.endsWith(',')) {
      s = trimEndWs(s.slice(0, -1))
      actions.push(action('eof_comma', 'Removed a dangling comma left by truncated output'))
      continue
    }

    if (s.endsWith(':')) {
      s = stripTrailingKey(s.slice(0, -1))
      actions.push(action('eof_colon', 'Stripped an incomplete key/colon fragment at EOF'))
      continue
    }

    if (/\d+\.$/.test(s)) {
      s = `${s}0`
      actions.push(action('eof_decimal', 'Completed a truncated decimal number'))
      continue
    }

    if (/[eE][+-]?$/.test(s)) {
      s = s.replace(/[eE][+-]?$/, '')
      actions.push(action('eof_exponent', 'Dropped a truncated numeric exponent at EOF'))
      continue
    }

    const bare = s.match(/^(.*?)([A-Za-z_][A-Za-z0-9_]*)$/)
    if (bare) {
      const prefix = bare[1]
      const word = bare[2]
      const prev = trimEndWs(prefix)
      if (prev.endsWith(':') || prev.endsWith('[') || prev.endsWith(',')) {
        const completed = completeLiteralPrefix(word)
        if (completed) {
          s = `${prefix}${completed}`
          actions.push(action('eof_literal', `Completed truncated literal "${word}" → ${completed}`))
          continue
        }
        if (word !== 'true' && word !== 'false' && word !== 'null') {
          s = trimEndWs(prefix.endsWith(',') || prev.endsWith(',') ? prev.replace(/,$/, '') : prefix)
          if (prev.endsWith(':')) s = stripTrailingKey(prev.slice(0, -1))
          actions.push(action('eof_bareword', `Stripped incomplete value fragment "${word}" at EOF`))
          continue
        }
      } else if (scan(s).stack.at(-1) === '{' && (prev.endsWith('{') || prev.endsWith(','))) {
        s = stripTrailingKey(s)
        actions.push(action('eof_key', `Stripped dangling key fragment "${word}" at EOF`))
        continue
      }
    }

    const state = scan(s)
    if (!state.inString && s.endsWith('"')) {
      const open = lastUnescapedQuote(s)
      if (open >= 0) {
        const beforeKey = trimEndWs(s.slice(0, open))
        const afterKeyProbe = s.slice(open)
        const keyOnly = /^"(?:\\.|[^"\\])*"$/.test(afterKeyProbe)
        if (keyOnly && state.stack.at(-1) === '{' && (beforeKey.endsWith('{') || beforeKey.endsWith(','))) {
          s = stripTrailingKey(s)
          actions.push(action('eof_key_string', 'Stripped a dangling key with no value at EOF'))
          continue
        }
      }
    }

    if (s === before) break
  }
  return s
}

export function balanceBrackets(input: string): Stage2Result {
  const actions: RepairAction[] = []
  let text = input

  let state = scan(text)
  if (state.escape) {
    text = text.slice(0, -1)
    actions.push(action('eof_escape', 'Dropped a dangling escape character at EOF'))
    state = scan(text)
  }
  if (state.inString) {
    text = `${text}"`
    actions.push(action('close_string', 'Closed an unclosed string truncated by max_tokens'))
  }

  const beforeFragments = text
  text = repairEofFragments(text, actions)
  if (text !== beforeFragments && actions.every((item) => item.code !== 'eof_colon' && item.code !== 'eof_key' && item.code !== 'eof_key_string' && item.code !== 'eof_comma')) {
    // fragment repairs already recorded individually
  }

  state = scan(text)
  if (state.inString) {
    text = `${text}"`
    actions.push(action('close_string', 'Closed an unclosed string after EOF cleanup'))
    state = scan(text)
  }

  if (state.stack.length > 0) {
    const closers = [...state.stack]
      .reverse()
      .map((open) => (open === '{' ? '}' : ']'))
      .join('')
    text = `${text}${closers}`
    actions.push(
      action(
        'balance_brackets',
        `Balanced ${state.stack.length} missing closer${state.stack.length === 1 ? '' : 's'}: ${closers}`,
        undefined,
        closers,
      ),
    )
  }

  return { text, actions }
}
