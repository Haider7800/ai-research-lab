import type { Finding, Language, RuleId, Severity } from '../types'
import { isJsFamily } from './language'

interface RuleHit {
  rule: RuleId
  severity: Severity
  line: number
  snippet: string
  title: string
  message: string
}

const SECRET_ASSIGN =
  /\b([A-Za-z_]\w*)\s*[:=]\s*(['"`])([^'"`]{6,})\2/g
const SECRET_KEY = /(api[_-]?key|secret|token|password|passwd|private[_-]?key)/i

const SQL_KEYWORD = /\b(SELECT|INSERT|UPDATE|DELETE|DROP|ALTER|UNION)\b/i

export function scan(code: string, language: Language): Finding[] {
  const lines = code.replace(/\r\n/g, '\n').split('\n')
  const hits: RuleHit[] = []

  hits.push(...scanInfiniteLoops(lines, language))
  hits.push(...scanMutableDefaults(lines, language))
  hits.push(...scanSqlInjection(lines, language))
  hits.push(...scanEvalExec(lines, language))
  hits.push(...scanUnguardedAsync(lines, code, language))
  hits.push(...scanMissingBaseCase(lines, code, language))
  hits.push(...scanHardcodedSecrets(lines))
  hits.push(...scanBareExcept(lines, language))
  hits.push(...scanLooseEquality(lines, language))
  hits.push(...scanConsoleLeaks(lines, language))

  return hits
    .sort((a, b) => a.line - b.line || severityRank(a.severity) - severityRank(b.severity))
    .map((hit, index) => ({
      id: `${hit.rule}-${hit.line}-${index}`,
      ...hit,
    }))
}

export function criticalFindings(findings: Finding[]): Finding[] {
  return findings.filter((finding) => finding.severity === 'critical')
}

function severityRank(severity: Severity): number {
  switch (severity) {
    case 'critical':
      return 0
    case 'high':
      return 1
    case 'medium':
      return 2
    default:
      return 3
  }
}

function scanInfiniteLoops(lines: string[], language: Language): RuleHit[] {
  const hits: RuleHit[] = []
  lines.forEach((line, index) => {
    const stripped = stripComment(line, language)
    if (language === 'python') {
      if (/^\s*while\s+(True|1)\s*:/.test(stripped)) {
        hits.push({
          rule: 'infinite_loop',
          severity: 'critical',
          line: index + 1,
          snippet: line.trim(),
          title: 'Unguarded infinite loop',
          message:
            'while True has no retry budget, backoff, or circuit breaker. A flaky tool call will spin forever.',
        })
      }
    } else if (
      /while\s*\(\s*(true|1)\s*\)/.test(stripped) ||
      /for\s*\(\s*;\s*;\s*\)/.test(stripped)
    ) {
      hits.push({
        rule: 'infinite_loop',
        severity: 'critical',
        line: index + 1,
        snippet: line.trim(),
        title: 'Unguarded infinite loop',
        message:
          'This loop never terminates on its own. Add a retry cap, backoff, and a halt condition.',
      })
    }
  })
  return hits
}

function scanMutableDefaults(lines: string[], language: Language): RuleHit[] {
  if (language !== 'python') return []
  const hits: RuleHit[] = []
  lines.forEach((line, index) => {
    const stripped = stripComment(line, language)
    if (
      /^\s*def\s+\w+\s*\(/.test(stripped) &&
      /=\s*(\[\]|\{\}|list\(\)|dict\(\)|set\(\))/.test(stripped)
    ) {
      hits.push({
        rule: 'mutable_default',
        severity: 'high',
        line: index + 1,
        snippet: line.trim(),
        title: 'Mutable default argument',
        message:
          'The default list/dict is allocated once and shared across calls, leaking caller state.',
      })
    }
  })
  return hits
}

function scanSqlInjection(lines: string[], language: Language): RuleHit[] {
  const hits: RuleHit[] = []
  lines.forEach((line, index) => {
    const stripped = stripComment(line, language)
    if (!SQL_KEYWORD.test(stripped)) return

    const pythonF =
      language === 'python' &&
      (/f(['"]).*\1/.test(stripped) ||
        /\.format\s*\(/.test(stripped) ||
        /%\s*\(/.test(stripped) ||
        /(['"][^'"]*['"]\s*%\s*[A-Za-z_(])/.test(stripped) ||
        /(['"]).*?\1\s*\+\s*[A-Za-z_]/.test(stripped) ||
        /\+\s*(['"]).*\b(SELECT|INSERT|UPDATE|DELETE)\b/i.test(stripped))

    const jsTemplate =
      isJsFamily(language) &&
      (/`[^`]*\$\{[^}]+\}[^`]*`/.test(stripped) ||
        /(['"]).*?\1\s*\+\s*[A-Za-z_$]/.test(stripped))

    if (pythonF || jsTemplate) {
      hits.push({
        rule: 'sql_injection',
        severity: 'critical',
        line: index + 1,
        snippet: line.trim(),
        title: 'SQL injection via string interpolation',
        message:
          'User-controlled values are interpolated into SQL. Use bound parameters instead of f-strings or concatenation.',
      })
    }
  })
  return hits
}

function scanEvalExec(lines: string[], language: Language): RuleHit[] {
  const hits: RuleHit[] = []
  lines.forEach((line, index) => {
    const stripped = stripComment(line, language)
    const dangerous =
      /\beval\s*\(/.test(stripped) ||
      /\bexec\s*\(/.test(stripped) ||
      /\bnew\s+Function\s*\(/.test(stripped)
    if (dangerous) {
      hits.push({
        rule: 'eval_exec',
        severity: 'critical',
        line: index + 1,
        snippet: line.trim(),
        title: 'Dynamic code execution',
        message: 'eval/exec/new Function can run attacker-controlled strings as code.',
      })
    }
  })
  return hits
}

function scanUnguardedAsync(lines: string[], code: string, language: Language): RuleHit[] {
  if (!isJsFamily(language)) return []
  const hits: RuleHit[] = []
  const hasAbort = /\bAbortController\b/.test(code) || /\bsignal\s*:/.test(code) || /\b_lbFetch\b/.test(code)
  const asyncNames = collectAsyncNames(code)

  lines.forEach((line, index) => {
    const stripped = stripComment(line, language)
    if (/\bfetch\s*\(/.test(stripped) && !hasAbort && !/\bsignal\s*:/.test(stripped)) {
      hits.push({
        rule: 'unguarded_async',
        severity: 'high',
        line: index + 1,
        snippet: line.trim(),
        title: 'fetch without AbortController',
        message:
          'Overlapping requests can resolve out of order. Guard fetch with AbortController and ignore stale responses.',
      })
    }

    for (const name of asyncNames) {
      const call = new RegExp(`(?<!\\bawait\\s)(?<!\\.)\\b${name}\\s*\\(`)
      const isDef =
        new RegExp(`\\basync\\s+function\\s+${name}\\b`).test(stripped) ||
        new RegExp(`\\b${name}\\s*=\\s*async\\b`).test(stripped)
      if (!isDef && call.test(stripped) && !/\bawait\s+/.test(stripped) && !/\.then\s*\(/.test(stripped)) {
        hits.push({
          rule: 'unguarded_async',
          severity: 'high',
          line: index + 1,
          snippet: line.trim(),
          title: 'Unawaited async call',
          message: `${name}() returns a promise that is neither awaited nor caught, so races and rejections escape.`,
        })
      }
    }
  })
  return hits
}

function scanMissingBaseCase(lines: string[], code: string, language: Language): RuleHit[] {
  const hits: RuleHit[] = []
  const functions = collectFunctions(lines, language)

  for (const fn of functions) {
    const body = lines.slice(fn.start, fn.end).join('\n')
    const recursive = new RegExp(`\\b${fn.name}\\s*\\(`).test(body)
    if (!recursive) continue
    const hasGuard =
      /\bif\s*\(/.test(body) ||
      (language === 'python' && /^\s*if\s+.+:/m.test(body)) ||
      /\b_lbDepth\b/.test(body) ||
      /\breturn\s+\[\]/.test(body)
    if (!hasGuard) {
      hits.push({
        rule: 'missing_base_case',
        severity: 'critical',
        line: fn.line,
        snippet: lines[fn.line - 1]?.trim() ?? fn.name,
        title: 'Recursive function missing base case',
        message: `${fn.name}() calls itself with no terminating condition, so the stack grows until it overflows.`,
      })
    }
  }

  void code
  return hits
}

function scanHardcodedSecrets(lines: string[]): RuleHit[] {
  const hits: RuleHit[] = []
  lines.forEach((line, index) => {
    if (/os\.environ|process\.env|getenv\(/.test(line)) return
    SECRET_ASSIGN.lastIndex = 0
    let assigned: RegExpExecArray | null
    while ((assigned = SECRET_ASSIGN.exec(line))) {
      const value = assigned[3]
      if (!SECRET_KEY.test(assigned[1])) continue
      if (/^\{.+\}$/.test(value) || value.includes('${') || value.includes('%s')) continue
      hits.push({
        rule: 'hardcoded_secret',
        severity: 'critical',
        line: index + 1,
        snippet: redactSecret(line.trim()),
        title: 'Hardcoded secret',
        message: 'A credential is embedded in source. Load it from the environment at runtime.',
      })
      break
    }
  })
  return hits
}

function scanBareExcept(lines: string[], language: Language): RuleHit[] {
  if (language !== 'python') return []
  const hits: RuleHit[] = []
  lines.forEach((line, index) => {
    const stripped = stripComment(line, language)
    if (/^\s*except\s*:/.test(stripped) || /^\s*except\s+Exception\s*:/.test(stripped)) {
      hits.push({
        rule: 'bare_except',
        severity: 'high',
        line: index + 1,
        snippet: line.trim(),
        title: 'Broad bare except',
        message: 'A bare/broad except swallows every failure, including the ones a retry loop must see.',
      })
    }
  })
  return hits
}

function scanLooseEquality(lines: string[], language: Language): RuleHit[] {
  if (!isJsFamily(language)) return []
  const hits: RuleHit[] = []
  lines.forEach((line, index) => {
    const stripped = stripComment(line, language)
    if (/(?<![!<>=])==(?!=)/.test(stripped) || /(?<![!<>=])!=(?!=)/.test(stripped)) {
      hits.push({
        rule: 'loose_equality',
        severity: 'medium',
        line: index + 1,
        snippet: line.trim(),
        title: 'Loose equality',
        message: '== / != coerce types. Use === / !== so DEBUG == true cannot surprise you.',
      })
    }
  })
  return hits
}

function scanConsoleLeaks(lines: string[], language: Language): RuleHit[] {
  const hits: RuleHit[] = []
  const leak = /(password|passwd|secret|token|api[_-]?key|authorization|credential)/i
  lines.forEach((line, index) => {
    const stripped = stripComment(line, language)
    const printer =
      (isJsFamily(language) && /\bconsole\.(log|debug|info|warn)\s*\(/.test(stripped)) ||
      (language === 'python' && /\bprint\s*\(/.test(stripped))
    if (printer && leak.test(stripped)) {
      hits.push({
        rule: 'console_leak',
        severity: 'medium',
        line: index + 1,
        snippet: line.trim(),
        title: 'Secret leaked to console',
        message: 'Sensitive values are written to logs. Redact or drop the print.',
      })
    }
  })
  return hits
}

function collectAsyncNames(code: string): string[] {
  const names = new Set<string>()
  const patterns = [
    /\basync\s+function\s+([A-Za-z_$][\w$]*)/g,
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*async\b/g,
  ]
  for (const pattern of patterns) {
    let match: RegExpExecArray | null
    while ((match = pattern.exec(code))) {
      names.add(match[1])
    }
  }
  return [...names]
}

interface FnSpan {
  name: string
  line: number
  start: number
  end: number
}

function collectFunctions(lines: string[], language: Language): FnSpan[] {
  const spans: FnSpan[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    let name: string | null = null
    if (language === 'python') {
      const match = line.match(/^\s*def\s+([A-Za-z_]\w*)\s*\(/)
      if (match) name = match[1]
    } else {
      const match =
        line.match(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/) ||
        line.match(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(|function\b)/)
      if (match) name = match[1]
    }
    if (!name) continue
    const end = findFunctionEnd(lines, i, language)
    spans.push({ name, line: i + 1, start: i + 1, end })
  }
  return spans
}

function findFunctionEnd(lines: string[], start: number, language: Language): number {
  if (language === 'python') {
    const base = indentWidth(lines[start])
    let end = start + 1
    while (end < lines.length) {
      const line = lines[end]
      if (line.trim() !== '' && indentWidth(line) <= base) break
      end += 1
    }
    return end
  }

  let depth = 0
  let seen = false
  for (let i = start; i < lines.length; i += 1) {
    for (const char of lines[i]) {
      if (char === '{') {
        depth += 1
        seen = true
      } else if (char === '}') {
        depth -= 1
      }
    }
    if (seen && depth <= 0) return i + 1
  }
  return lines.length
}

function indentWidth(line: string): number {
  const match = line.match(/^(\s*)/)
  return match ? match[1].replace(/\t/g, '    ').length : 0
}

function stripComment(line: string, language: Language): string {
  if (language === 'python') {
    const hash = line.indexOf('#')
    return hash >= 0 ? line.slice(0, hash) : line
  }
  const slash = line.indexOf('//')
  return slash >= 0 ? line.slice(0, slash) : line
}

function redactSecret(line: string): string {
  return line.replace(/(['"`])([^'"`]{6,})\1/, '$1••••••••$1')
}
