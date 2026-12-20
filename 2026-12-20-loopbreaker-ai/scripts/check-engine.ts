import { PRESETS } from '../src/data/presets.ts'
import { generatePatch } from '../src/engine/patch.ts'
import { scan } from '../src/engine/scanner.ts'
import { verifyPatch } from '../src/engine/verifier.ts'
import { CircuitBreaker } from '../src/engine/circuitBreaker.ts'
import { patchSignature } from '../src/engine/hash.ts'
import { oscillatingVariant } from '../src/engine/patch.ts'

let failed = 0

for (const preset of PRESETS) {
  const findings = scan(preset.code, preset.language)
  const patch = generatePatch(preset.code, preset.language, findings)
  const verify = verifyPatch(patch.patched, preset.language, { simulateFailure: false })
  const remainingCritical = verify.remaining.filter((finding) => finding.severity === 'critical')

  console.log(`\n=== ${preset.filename} ===`)
  console.log(
    'findings:',
    findings.map((finding) => `${finding.severity}:${finding.rule}@${finding.line}`).join(', ') ||
      '(none)',
  )
  console.log('patch changed:', patch.changed, 'notes:', patch.notes.join(' | '))
  console.log('verify:', verify.status, verify.reason)
  if (verify.remaining.length) {
    console.log(
      'remaining:',
      verify.remaining
        .map((finding) => `${finding.severity}:${finding.rule}@${finding.line} ${finding.snippet}`)
        .join('\n  '),
    )
  }

  if (findings.length === 0) {
    console.error('FAIL: expected findings')
    failed += 1
  }
  if (!patch.changed) {
    console.error('FAIL: expected a real patch')
    failed += 1
  }
  if (verify.status !== 'PASS' || remainingCritical.length > 0) {
    console.error('FAIL: patched code still has critical issues')
    console.error(patch.patched)
    failed += 1
  }
  if (preset.id === 'sql_injection' && (!patch.patched.includes('?') || patch.patched.includes('%s'))) {
    console.error('FAIL: sqlite3 patch should use ? placeholders')
    console.error(patch.patched)
    failed += 1
  }
}

const breaker = new CircuitBreaker()
const sample = PRESETS[0]
const findings = scan(sample.code, sample.language)
const base = generatePatch(sample.code, sample.language, findings)
for (let i = 1; i <= 6; i += 1) {
  const variant = oscillatingVariant(base.patched, i, sample.language)
  const verify = verifyPatch(variant, sample.language, { simulateFailure: true })
  const hash = patchSignature(variant, verify.reason)
  const snap = breaker.recordFailure(i * 10, 1.2, hash, variant, verify.reason)
  console.log(`breaker iter ${i}: ${snap.state} hash=${hash} reason=${snap.reason}`)
  if (snap.state === 'OPEN') {
    console.log('tripTimeMs', snap.tripTimeMs, 'tokensSaved', snap.tokensSaved)
    break
  }
}

if (!breaker.isOpen()) {
  console.error('FAIL: circuit breaker did not trip on oscillating runaway retries')
  failed += 1
}

if (failed > 0) {
  console.error(`\n${failed} check(s) failed`)
  process.exit(1)
}

console.log('\nAll engine checks passed')
