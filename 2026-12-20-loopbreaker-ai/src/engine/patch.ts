import type { Finding, Language, PatchResult } from '../types'
import { diffLines } from './diff'
import { isJsFamily } from './language'

export function generatePatch(code: string, language: Language, findings: Finding[]): PatchResult {
  let patched = code.replace(/\r\n/g, '\n')
  const notes: string[] = []
  const rules = new Set(findings.map((finding) => finding.rule))

  if (rules.has('mutable_default')) {
    const next = patchMutableDefaults(patched)
    if (next !== patched) notes.push('Replaced mutable defaults with None + per-call allocation.')
    patched = next
  }
  if (rules.has('sql_injection')) {
    const next = patchSqlInjection(patched, language)
    if (next !== patched) notes.push('Rewrote interpolated SQL into bound parameters.')
    patched = next
  }
  if (rules.has('hardcoded_secret')) {
    const next = patchSecrets(patched, language)
    if (next !== patched) notes.push('Moved hardcoded credentials to environment lookups.')
    patched = next
  }
  if (rules.has('eval_exec')) {
    const next = patchEvalExec(patched, language)
    if (next !== patched) notes.push('Replaced dynamic execution with a safe parser.')
    patched = next
  }
  if (rules.has('infinite_loop')) {
    const next = patchInfiniteLoops(patched, language)
    if (next !== patched) notes.push('Bounded retry loops and added exponential backoff.')
    patched = next
  }
  if (rules.has('bare_except')) {
    const next = patchBareExcept(patched)
    if (next !== patched) notes.push('Narrowed bare except clauses so failures stay visible.')
    patched = next
  }
  if (rules.has('missing_base_case')) {
    const next = patchMissingBaseCase(patched, language, findings)
    if (next !== patched) notes.push('Inserted recursion guards / base cases.')
    patched = next
  }
  if (rules.has('unguarded_async')) {
    const next = patchUnguardedAsync(patched, language)
    if (next !== patched) notes.push('Added AbortController cancellation and awaited async calls.')
    patched = next
  }
  if (rules.has('loose_equality')) {
    const next = patchLooseEquality(patched, language)
    if (next !== patched) notes.push('Promoted == / != to strict equality.')
    patched = next
  }
  if (rules.has('console_leak')) {
    const next = patchConsoleLeaks(patched, language)
    if (next !== patched) notes.push('Redacted secrets from console / print statements.')
    patched = next
  }

  if (!patched.endsWith('\n') && code.endsWith('\n')) patched += '\n'

  return {
    original: code,
    patched,
    diff: diffLines(code, patched),
    changed: patched !== code,
    notes,
  }
}

export function oscillatingVariant(patched: string, iteration: number, language: Language): string {
  const stamp =
    language === 'python'
      ? `# loopbreaker-candidate:${iteration % 2 === 0 ? 'alpha' : 'beta'}`
      : `// loopbreaker-candidate:${iteration % 2 === 0 ? 'alpha' : 'beta'}`
  const stripped = patched
    .split('\n')
    .filter((line) => !/loopbreaker-candidate:(alpha|beta)/.test(line))
    .join('\n')
    .replace(/\n+$/, '')
  return `${stripped}\n${stamp}\n`
}

function patchMutableDefaults(code: string): string {
  const lines = code.split('\n')
  const out: string[] = []

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const match = line.match(/^(\s*)def\s+([A-Za-z_]\w*)\s*\((.*)\)\s*(?:->\s*[^:]+)?\s*:\s*$/)
    if (!match) {
      out.push(line)
      continue
    }

    const indent = match[1]
    const params = splitParams(match[2] ? match[3] : match[3])
    const mutable: { name: string; factory: string }[] = []
    const rewritten = params.map((param) => {
      const parsed = param.match(
        /^(\s*)([A-Za-z_]\w*)\s*=\s*(\[\]|\{\}|list\(\)|dict\(\)|set\(\))\s*$/,
      )
      if (!parsed) return param
      const factory = factoryFor(parsed[3])
      mutable.push({ name: parsed[2], factory })
      return `${parsed[1]}${parsed[2]}=None`
    })

    if (mutable.length === 0) {
      out.push(line)
      continue
    }

    out.push(`${indent}def ${match[2]}(${rewritten.join(', ')}):`)
    const bodyIndent = `${indent}    `
    for (const item of mutable) {
      out.push(`${bodyIndent}if ${item.name} is None:`)
      out.push(`${bodyIndent}    ${item.name} = ${item.factory}`)
    }
  }

  return out.join('\n')
}

function factoryFor(token: string): string {
  if (token === '[]' || token === 'list()') return '[]'
  if (token === '{}' || token === 'dict()') return '{}'
  return 'set()'
}

function splitParams(source: string): string[] {
  const params: string[] = []
  let current = ''
  let depth = 0
  for (const char of source) {
    if (char === '(' || char === '[' || char === '{') depth += 1
    if (char === ')' || char === ']' || char === '}') depth -= 1
    if (char === ',' && depth === 0) {
      params.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }
  if (current.trim()) params.push(current.trim())
  return params
}

function patchSqlInjection(code: string, language: Language): string {
  if (language === 'python') return patchPythonSql(code)
  return patchJsSql(code)
}

function patchPythonSql(code: string): string {
  const lines = code.split('\n')
  const boundVars = new Map<string, string[]>()
  const placeholder = /\bsqlite3\b/.test(code) ? '?' : '%s'

  const rewritten = lines.map((line) => {
    const assign = line.match(/^(\s*)([A-Za-z_]\w*)\s*=\s*f(['"])([\s\S]*)\3\s*$/)
    if (assign && isSql(assign[4])) {
      const converted = interpolatePython(assign[4], placeholder)
      boundVars.set(assign[2], converted.vars)
      return `${assign[1]}${assign[2]} = "${converted.sql}"`
    }

    const executeF = line.match(
      /^(\s*)(.*\.execute\()\s*f(['"])([\s\S]*)\3\s*\)\s*$/,
    )
    if (executeF && isSql(executeF[4])) {
      const converted = interpolatePython(executeF[4], placeholder)
      return `${executeF[1]}${executeF[2]}"${converted.sql}", (${converted.vars.join(', ')}${converted.vars.length === 1 ? ',' : ''}))`
    }

    return line
  })

  return rewritten
    .map((line) => {
      const execVar = line.match(/^(\s*)(.*\.execute\()\s*([A-Za-z_]\w*)\s*\)\s*$/)
      if (execVar && boundVars.has(execVar[3])) {
        const vars = boundVars.get(execVar[3]) ?? []
        return `${execVar[1]}${execVar[2]}${execVar[3]}, (${vars.join(', ')}${vars.length === 1 ? ',' : ''}))`
      }
      return line
    })
    .join('\n')
}

function interpolatePython(
  template: string,
  placeholder: string,
): { sql: string; vars: string[] } {
  const vars: string[] = []
  const sql = template.replace(/'?\{([A-Za-z_]\w*)\}'?/g, (_all, name: string) => {
    vars.push(name)
    return placeholder
  })
  return { sql, vars }
}

function patchJsSql(code: string): string {
  return code.replace(/`([^`]*\$\{[^}]+\}[^`]*)`/g, (full, inner: string) => {
    if (!isSql(inner)) return full
    const vars: string[] = []
    const sql = inner.replace(/\$\{([^}]+)\}/g, (_all, expr: string) => {
      vars.push(expr.trim())
      return '?'
    })
    return `"${sql}" /* params: [${vars.join(', ')}] */`
  })
}

function isSql(text: string): boolean {
  return /\b(SELECT|INSERT|UPDATE|DELETE|DROP|ALTER|UNION)\b/i.test(text)
}

function patchSecrets(code: string, language: Language): string {
  let next = code.replace(
    /^(\s*)([A-Za-z_][\w]*)\s*=\s*(['"`])([^'"`]{6,})\3\s*$/gm,
    (full, indent: string, name: string) => {
      if (!/(api[_-]?key|secret|token|password|passwd|private[_-]?key)/i.test(name)) {
        return full
      }
      if (language === 'python') {
        return `${indent}${name} = os.environ.get("${name}", "")`
      }
      return `${indent}const ${name} = process.env.${name} ?? ""`
    },
  )

  if (next !== code && language === 'python' && !/^\s*import\s+os\b/m.test(next)) {
    next = insertPythonImport(next, 'import os')
  }
  return next
}

function patchEvalExec(code: string, language: Language): string {
  if (language === 'python') {
    let next = code.replace(/\beval\s*\(/g, 'ast.literal_eval(')
    next = next.replace(/\bexec\s*\(/g, '(_ for _ in ()).throw(')
    if (next !== code && /\bast\.literal_eval\b/.test(next) && !/^\s*import\s+ast\b/m.test(next)) {
      next = insertPythonImport(next, 'import ast')
    }
    return next
  }
  return code
    .replace(/\beval\s*\(/g, 'JSON.parse(')
    .replace(/\bnew\s+Function\s*\(/g, 'JSON.parse(')
}

function patchInfiniteLoops(code: string, language: Language): string {
  return language === 'python' ? patchPythonLoops(code) : patchJsLoops(code)
}

function patchPythonLoops(code: string): string {
  const lines = code.split('\n')
  const out: string[] = []
  let loopIndex = 0
  let needsTime = false

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const match = line.match(/^(\s*)while\s+(True|1)\s*:\s*(#.*)?$/)
    if (!match) {
      out.push(line)
      continue
    }

    loopIndex += 1
    const indent = match[1]
    const bodyIndent = `${indent}    `
    const attempt = `_lb_attempt_${loopIndex}`
    const maxRetries = `_lb_max_retries_${loopIndex}`
    const body: string[] = []
    let j = i + 1
    while (j < lines.length) {
      const current = lines[j]
      if (current.trim() !== '' && indentWidth(current) <= indent.length) break
      body.push(current)
      j += 1
    }
    while (body.length > 0 && body[body.length - 1].trim() === '') body.pop()

    const rewrittenBody = body.map((bodyLine) => {
      if (/^\s*continue\s*(#.*)?$/.test(bodyLine)) {
        needsTime = true
        const pad = bodyLine.match(/^(\s*)/)?.[1] ?? bodyIndent
        return `${pad}time.sleep(min(2 ** ${attempt}, 8))\n${bodyLine}`
      }
      return bodyLine
    })

    out.push(`${indent}${attempt} = 0`)
    out.push(`${indent}${maxRetries} = 5`)
    out.push(`${indent}while ${attempt} < ${maxRetries}:`)
    out.push(`${bodyIndent}${attempt} += 1`)
    out.push(...rewrittenBody)
    out.push(`${indent}else:`)
    out.push(`${bodyIndent}raise RuntimeError("LoopBreaker: retry budget exhausted")`)
    i = j - 1
  }

  let next = out.join('\n')
  if (needsTime && !/^\s*import\s+time\b/m.test(next) && !/^\s*from\s+time\s+import\b/m.test(next)) {
    next = insertPythonImport(next, 'import time')
  }
  return next
}

function patchJsLoops(code: string): string {
  let loopIndex = 0
  return code.replace(
    /^(\s*)(while\s*\(\s*(?:true|1)\s*\)|for\s*\(\s*;\s*;\s*\))/gm,
    (_full, indent: string) => {
      loopIndex += 1
      const attempt = `_lbAttempt${loopIndex}`
      return `${indent}let ${attempt} = 0;\n${indent}const _lbMaxRetries${loopIndex} = 5;\n${indent}while (${attempt} < _lbMaxRetries${loopIndex} && (++${attempt} > 0))`
    },
  )
}

function patchBareExcept(code: string): string {
  return code
    .replace(/^(\s*)except\s*:/gm, '$1except Exception as exc:')
    .replace(/^(\s*)except\s+Exception\s*:/gm, '$1except Exception as exc:')
}

function patchMissingBaseCase(code: string, language: Language, findings: Finding[]): string {
  const targets = findings.filter((finding) => finding.rule === 'missing_base_case')
  if (targets.length === 0) return code
  const lines = code.split('\n')

  for (const finding of [...targets].sort((a, b) => b.line - a.line)) {
    const header = lines[finding.line - 1]
    if (!header) continue
    const nameMatch =
      language === 'python'
        ? header.match(/def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/)
        : header.match(/function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/) ||
          header.match(/([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(([^)]*)\)/)
    if (!nameMatch) continue
    const fnName = nameMatch[1]
    const firstParam = (nameMatch[2].split(',')[0] ?? '')
      .trim()
      .replace(/:.*/, '')
      .replace(/=.*/, '')
      .trim()
    const body = collectBody(lines, finding.line - 1, language)
    const decrements = firstParam
      ? new RegExp(`\\b${fnName}\\s*\\(\\s*${firstParam}\\s*-\\s*1`).test(body)
      : false

    if (language === 'python') {
      const indent = `${header.match(/^(\s*)/)?.[1] ?? ''}    `
      const guard = decrements && firstParam
        ? [`${indent}if ${firstParam} <= 0:`, `${indent}    return ${firstParam}`]
        : [
            `${indent}if ${firstParam || 'None'} is None:`,
            `${indent}    return None`,
          ]
      lines.splice(finding.line, 0, ...guard)
    } else {
      const indent = `${header.match(/^(\s*)/)?.[1] ?? ''}  `
      const guard = decrements && firstParam
        ? [`${indent}if (${firstParam} <= 0) return ${firstParam};`]
        : [`${indent}if (!${firstParam || 'arguments.length'}) return [];`]
      const braceLine = header.includes('{') ? finding.line : finding.line + 1
      lines.splice(braceLine, 0, ...guard)
    }
  }

  return lines.join('\n')
}

function patchUnguardedAsync(code: string, language: Language): string {
  if (!isJsFamily(language)) return code
  let next = code
  const asyncNames = [
    ...next.matchAll(/\basync\s+function\s+([A-Za-z_$][\w$]*)/g),
    ...next.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*async\b/g),
  ].map((match) => match[1])

  for (const name of asyncNames) {
    const call = new RegExp(`^(\\s*)(?!.*\\bawait\\b)(.*\\b${name}\\s*\\(.*)$`, 'gm')
    next = next.replace(call, (full, indent: string, rest: string) => {
      if (new RegExp(`\\basync\\s+function\\s+${name}\\b`).test(full)) return full
      if (new RegExp(`\\b${name}\\s*=\\s*async\\b`).test(full)) return full
      return `${indent}${rest.replace(new RegExp(`\\b${name}\\s*\\(`), `await ${name}(`)}`
    })
  }

  next = next.replace(
    /^(\s*)function\s+([A-Za-z_$][\w$]*)\s*\(/gm,
    (full, indent: string, name: string) => {
      if (asyncNames.includes(name)) return full
      const after = next.slice(next.indexOf(full))
      const body = after.slice(0, 400)
      if (asyncNames.some((asyncName) => new RegExp(`\\bawait\\s+${asyncName}\\s*\\(`).test(body))) {
        return `${indent}async function ${name}(`
      }
      return full
    },
  )

  if (/\bfetch\s*\(/.test(next) && !/\bAbortController\b/.test(next)) {
    const helper =
      language === 'typescript'
        ? `let _lbFetchAbort: AbortController | null = null;

async function _lbFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  _lbFetchAbort?.abort();
  _lbFetchAbort = new AbortController();
  return fetch(input, { ...init, signal: _lbFetchAbort.signal });
}

`
        : `let _lbFetchAbort = null;

async function _lbFetch(input, init = {}) {
  if (_lbFetchAbort) _lbFetchAbort.abort();
  _lbFetchAbort = new AbortController();
  return fetch(input, Object.assign({}, init, { signal: _lbFetchAbort.signal }));
}

`
    next = helper + next.replace(/(?<!function )(?<!_lb)\bfetch\s*\(/g, '_lbFetch(')
  }

  return next
}

function patchLooseEquality(code: string, language: Language): string {
  if (!isJsFamily(language)) return code
  return code
    .replace(/(?<![!<>=])==(?!=)/g, '===')
    .replace(/(?<![!<>=])!=(?!=)/g, '!==')
}

function patchConsoleLeaks(code: string, language: Language): string {
  const leak = /(password|passwd|secret|token|api[_-]?key|authorization|credential)/i
  return code
    .split('\n')
    .map((line) => {
      if (!leak.test(line)) return line
      if (isJsFamily(language) && /\bconsole\.(log|debug|info|warn)\s*\(/.test(line)) {
        const indent = line.match(/^(\s*)/)?.[1] ?? ''
        return `${indent}console.log("[redacted]");`
      }
      if (language === 'python' && /\bprint\s*\(/.test(line)) {
        const indent = line.match(/^(\s*)/)?.[1] ?? ''
        return `${indent}print("[redacted]")`
      }
      return line
    })
    .join('\n')
}

function insertPythonImport(code: string, statement: string): string {
  const lines = code.split('\n')
  let index = 0
  if (lines[0]?.startsWith('"""') || lines[0]?.startsWith("'''")) {
    const quote = lines[0].slice(0, 3)
    if (lines[0].slice(3).includes(quote)) {
      index = 1
    } else {
      index = 1
      while (index < lines.length && !lines[index].includes(quote)) index += 1
      index += 1
    }
  }
  while (index < lines.length && lines[index].trim() === '') index += 1
  lines.splice(index, 0, statement)
  return lines.join('\n')
}

function indentWidth(line: string): number {
  const match = line.match(/^(\s*)/)
  return match ? match[1].replace(/\t/g, '    ').length : 0
}

function collectBody(lines: string[], start: number, language: Language): string {
  if (language === 'python') {
    const base = indentWidth(lines[start] ?? '')
    const body: string[] = []
    for (let i = start + 1; i < lines.length; i += 1) {
      if (lines[i].trim() !== '' && indentWidth(lines[i]) <= base) break
      body.push(lines[i])
    }
    return body.join('\n')
  }
  return lines.slice(start, start + 40).join('\n')
}
