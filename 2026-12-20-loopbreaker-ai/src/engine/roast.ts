import type { Finding, RoastIntensity, RoastResult, RuleId } from '../types'

const POLITE: Record<RuleId, string> = {
  infinite_loop:
    'The retry loop has no budget. Cap attempts, back off, and trip a breaker before a flaky tool becomes an outage.',
  mutable_default:
    'That default list/dict is shared across callers. Allocate inside the function so session state cannot leak.',
  sql_injection:
    'Interpolating user input into SQL is an auth bypass waiting to happen. Bind parameters.',
  eval_exec:
    'Dynamic execution turns input into code. Parse data; do not evaluate it.',
  unguarded_async:
    'The async path can race: stale responses win, and rejected promises disappear. Abort and await.',
  missing_base_case:
    'The recursion never returns. Add a base case before the stack overflows in production.',
  hardcoded_secret:
    'A credential is sitting in source. Load it from the environment and rotate the leaked value.',
  bare_except:
    'A broad except hides the failure the retry loop needs to see. Catch a specific error and log it.',
  loose_equality:
    'Loose equality coerces types. Strict equality keeps the branch honest.',
  console_leak:
    'Secrets in logs become secrets in tickets. Redact before printing.',
}

const BRUTAL: Record<RuleId, string> = {
  infinite_loop:
    'while True with no breaker is not resilience, it is a self-DDoS with better branding. You built a space heater that occasionally calls an API.',
  mutable_default:
    'You invented a global by accident. Every caller shares the same cart, which is a cute way to ship other people\'s session state.',
  sql_injection:
    'This login query trusts the internet with a format string. Congratulations, the password field is now a SQL console.',
  eval_exec:
    'eval() is you handing the attacker the interpreter and asking them to be cool about it.',
  unguarded_async:
    'You fired promises into the void and hoped the last one back was the right one. That is not concurrency, that is a coin toss with UI updates.',
  missing_base_case:
    'This function calls itself until the runtime files a missing-persons report. A base case is not optional garnish.',
  hardcoded_secret:
    'You committed the keys to the kingdom and then asked the agent to be careful. Rotate it, then put it in the environment like an adult.',
  bare_except:
    'except: continue is how incidents become folklore. You swallowed the smoke alarm and called it reliability.',
  loose_equality:
    '== is how "false", 0, and empty strings sneak into admin branches. Use === before production uses you.',
  console_leak:
    'You logged the token. The browser console is not a vault, it is a group chat with worse retention.',
}

export function generateRoast(findings: Finding[], intensity: RoastIntensity): RoastResult {
  if (findings.length === 0) {
    return {
      intensity,
      headline:
        intensity === 'brutal'
          ? 'Annoyingly clean. I came here to roast, not to applaud.'
          : 'No concrete defects jumped out. The scanner is quiet.',
      body:
        intensity === 'brutal'
          ? 'Either this snippet is actually fine, or you hid the chaos behind names I cannot see. Paste the real file.'
          : 'Paste a larger slice if you expected a finding. The current heuristics look for the classic production foot-guns.',
      bullets: [],
    }
  }

  const uniqueRules = [...new Set(findings.map((finding) => finding.rule))]
  const catalog = intensity === 'brutal' ? BRUTAL : POLITE
  const bullets = findings.slice(0, 6).map((finding) => {
    const line = `L${finding.line}`
    const detail = roastDetail(finding, catalog[finding.rule])
    return intensity === 'brutal'
      ? `${line} · ${finding.title}: ${detail}`
      : `${line} · ${finding.title} — ${detail}`
  })

  const headline =
    intensity === 'brutal'
      ? roastHeadlineBrutal(findings.length, uniqueRules[0])
      : roastHeadlinePolite(findings.length)

  const body =
    intensity === 'brutal'
      ? `I found ${findings.length} issue${findings.length === 1 ? '' : 's'} a staff engineer would bounce in review. The patch agent can fix the mechanical ones; the taste ones are on you.`
      : `Scanner flagged ${findings.length} concrete issue${findings.length === 1 ? '' : 's'}. The notes below are specific to those lines, not generic style nits.`

  return { intensity, headline, body, bullets }
}

function roastDetail(finding: Finding, fallback: string): string {
  if (finding.rule !== 'sql_injection') return fallback
  if (/\bUPDATE\b/i.test(finding.snippet)) {
    return 'The UPDATE interpolates email and the new password. Bind both values or anyone can rewrite another account.'
  }
  if (/\bSELECT\b/i.test(finding.snippet)) {
    return 'The login SELECT interpolates username and password. Bind parameters or the WHERE clause is attacker-controlled.'
  }
  return fallback
}

function roastHeadlinePolite(count: number): string {
  if (count === 1) return 'One sharp edge. Easy to fix, expensive to ignore.'
  if (count <= 3) return 'A few production bugs wearing demo clothes.'
  return 'This file is a guided tour of avoidable incidents.'
}

function roastHeadlineBrutal(count: number, primary: RuleId): string {
  if (primary === 'infinite_loop') {
    return 'Your agent does not retry. It haunts the endpoint.'
  }
  if (primary === 'sql_injection') {
    return 'This is not authentication. This is a suggestion box for attackers.'
  }
  if (count >= 4) return 'I have seen incident reports with fewer root causes.'
  return 'Ship this and the postmortem writes itself.'
}
