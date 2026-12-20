import type { Finding, Language, VerifyResult } from '../types'
import { criticalFindings, scan } from './scanner'

export function verifyPatch(
  patched: string,
  language: Language,
  options: { simulateFailure: boolean },
): VerifyResult {
  const remaining = scan(patched, language)
  const critical = criticalFindings(remaining)
  const highCount = remaining.filter((finding) => finding.severity === 'high').length

  if (options.simulateFailure) {
    return {
      status: 'FAIL',
      remaining,
      criticalCount: critical.length,
      highCount,
      reason:
        'Simulated flaky verifier: constraint UNSTABLE_RETRY_WINDOW unsatisfied. Patch rejected.',
      simulated: true,
    }
  }

  if (critical.length > 0) {
    return {
      status: 'FAIL',
      remaining,
      criticalCount: critical.length,
      highCount,
      reason: `${critical.length} critical issue${critical.length === 1 ? '' : 's'} remain after patch.`,
      simulated: false,
    }
  }

  return {
    status: 'PASS',
    remaining,
    criticalCount: 0,
    highCount,
    reason:
      highCount > 0
        ? `0 critical issues remain. ${highCount} high-severity warning${highCount === 1 ? '' : 's'} still listed.`
        : '0 critical issues remain. Static re-scan passed.',
    simulated: false,
  }
}

export function errorSignature(result: VerifyResult): string {
  const rules = result.remaining.map((finding: Finding) => finding.rule).join(',')
  return `${result.status}|${result.reason}|${rules}|sim=${result.simulated}`
}
