import type {
  AgentId,
  BreakerSnapshot,
  Finding,
  Language,
  PatchResult,
  PipelineResult,
  RoastIntensity,
  RoastResult,
  StageTiming,
  VerifyResult,
} from '../types'
import { CircuitBreaker } from './circuitBreaker'
import { patchSignature } from './hash'
import { generatePatch, oscillatingVariant } from './patch'
import { generateRoast } from './roast'
import { scan } from './scanner'
import { errorSignature, verifyPatch } from './verifier'

export interface PipelineHooks {
  onStageStart?: (stage: AgentId, iteration?: number) => void
  onStageDone?: (stage: AgentId, latencyMs: number, iteration?: number) => void
  onFindings?: (findings: Finding[]) => void
  onRoast?: (roast: RoastResult) => void
  onPatch?: (patch: PatchResult, iteration: number) => void
  onVerify?: (verify: VerifyResult, iteration: number) => void
  onBreaker?: (snapshot: BreakerSnapshot) => void
  shouldAbort?: () => boolean
}

export interface PipelineOptions {
  code: string
  language: Language
  intensity: RoastIntensity
  runaway: boolean
  paceMs?: number
}

const DEFAULT_PACE = 320
const MAX_RUNAWAY_ITERS = 8

export async function runPipeline(
  options: PipelineOptions,
  hooks: PipelineHooks = {},
): Promise<PipelineResult> {
  const paceMs = options.paceMs ?? DEFAULT_PACE
  const breaker = new CircuitBreaker()
  const stageTimings: StageTiming[] = []
  const pipelineStart = performance.now()

  hooks.onBreaker?.(breaker.snapshot())

  const findings = await runStage('scanner', paceMs, hooks, stageTimings, () =>
    scan(options.code, options.language),
  )
  hooks.onFindings?.(findings)
  abortIfNeeded(hooks)

  const roast = await runStage('roast', paceMs, hooks, stageTimings, () =>
    generateRoast(findings, options.intensity),
  )
  hooks.onRoast?.(roast)
  abortIfNeeded(hooks)

  let patch = emptyPatch(options.code)
  let verify: VerifyResult = {
    status: 'FAIL',
    remaining: findings,
    criticalCount: findings.filter((finding) => finding.severity === 'critical').length,
    highCount: findings.filter((finding) => finding.severity === 'high').length,
    reason: 'Verifier has not run yet.',
    simulated: false,
  }

  if (!options.runaway) {
    patch = await runStage('patch', paceMs, hooks, stageTimings, () =>
      generatePatch(options.code, options.language, findings),
    )
    hooks.onPatch?.(patch, 1)
    abortIfNeeded(hooks)

    verify = await runStage('verifier', paceMs, hooks, stageTimings, () =>
      verifyPatch(patch.patched, options.language, { simulateFailure: false }),
    )
    hooks.onVerify?.(verify, 1)

    const hash = patchSignature(patch.patched, errorSignature(verify))
    const lastLatency = stageTimings[stageTimings.length - 1]?.latencyMs ?? 0
    if (verify.status === 'PASS') {
      hooks.onBreaker?.(breaker.recordSuccess(performance.now(), lastLatency, hash))
    } else {
      hooks.onBreaker?.(
        breaker.recordFailure(
          performance.now(),
          lastLatency,
          hash,
          patch.patched,
          errorSignature(verify),
        ),
      )
    }
  } else {
    const basePatch = generatePatch(options.code, options.language, findings)
    for (let iteration = 1; iteration <= MAX_RUNAWAY_ITERS; iteration += 1) {
      abortIfNeeded(hooks)
      if (breaker.isOpen()) break

      patch = await runStage(
        'patch',
        paceMs,
        hooks,
        stageTimings,
        () => {
          const generated = generatePatch(options.code, options.language, findings)
          const variant = oscillatingVariant(generated.patched, iteration, options.language)
          return {
            ...generated,
            patched: variant,
            diff: generated.diff,
            notes: [
              ...generated.notes,
              `Runaway retry ${iteration}: emitted candidate ${iteration % 2 === 0 ? 'beta' : 'alpha'}.`,
            ],
            changed: true,
          }
        },
        iteration,
      )
      // Keep a real unified diff against the original source, not the oscillating stamp alone.
      patch = {
        ...patch,
        diff: basePatch.diff,
        original: options.code,
      }
      hooks.onPatch?.(patch, iteration)
      abortIfNeeded(hooks)

      verify = await runStage(
        'verifier',
        paceMs,
        hooks,
        stageTimings,
        () => verifyPatch(patch.patched, options.language, { simulateFailure: true }),
        iteration,
      )
      hooks.onVerify?.(verify, iteration)

      const hash = patchSignature(patch.patched, errorSignature(verify))
      const latencyMs = stageTimings[stageTimings.length - 1]?.latencyMs ?? 0
      const snapshot = breaker.recordFailure(
        performance.now(),
        latencyMs,
        hash,
        patch.patched,
        errorSignature(verify),
      )
      hooks.onBreaker?.(snapshot)
      if (snapshot.state === 'OPEN') break
    }
  }

  const totalLatencyMs = performance.now() - pipelineStart
  return {
    language: options.language,
    findings,
    roast,
    patch,
    verify,
    breaker: breaker.snapshot(),
    stageTimings,
    totalLatencyMs,
    halted: breaker.isOpen(),
    runaway: options.runaway,
  }
}

async function runStage<T>(
  stage: AgentId,
  paceMs: number,
  hooks: PipelineHooks,
  timings: StageTiming[],
  work: () => T,
  iteration?: number,
): Promise<T> {
  hooks.onStageStart?.(stage, iteration)
  await wait(paceMs)
  abortIfNeeded(hooks)
  const start = performance.now()
  const result = work()
  const latencyMs = performance.now() - start
  timings.push({ stage, latencyMs, iteration })
  hooks.onStageDone?.(stage, latencyMs, iteration)
  return result
}

function abortIfNeeded(hooks: PipelineHooks): void {
  if (hooks.shouldAbort?.()) {
    throw new DOMException('Pipeline aborted', 'AbortError')
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

function emptyPatch(code: string): PatchResult {
  return {
    original: code,
    patched: code,
    diff: [],
    changed: false,
    notes: [],
  }
}
