import type { BreakerEvent, BreakerSnapshot, CircuitState } from '../types'
import { estimateTokens } from './hash'

const UNGUARDED_RETRIES = 25

export class CircuitBreaker {
  private state: CircuitState = 'CLOSED'
  private consecutiveFailures = 0
  private hashes: string[] = []
  private history: BreakerEvent[] = []
  private startedAt: number | null = null
  private tripTimeMs: number | null = null
  private iterationsHalted = 0
  private reason: string | null = null
  private oscillation = false
  private tokensPerAttempt = 0

  reset(): void {
    this.state = 'CLOSED'
    this.consecutiveFailures = 0
    this.hashes = []
    this.history = []
    this.startedAt = null
    this.tripTimeMs = null
    this.iterationsHalted = 0
    this.reason = null
    this.oscillation = false
    this.tokensPerAttempt = 0
  }

  snapshot(): BreakerSnapshot {
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      hashes: [...this.hashes],
      history: [...this.history],
      tripTimeMs: this.tripTimeMs,
      iterationsHalted: this.iterationsHalted,
      reason: this.reason,
      tokensSaved: this.tokensSaved(),
      oscillation: this.oscillation,
    }
  }

  isOpen(): boolean {
    return this.state === 'OPEN'
  }

  recordSuccess(now: number, latencyMs: number, hash: string): BreakerSnapshot {
    this.consecutiveFailures = 0
    this.state = 'CLOSED'
    this.reason = null
    this.history.push({
      iteration: this.history.length + 1,
      state: this.state,
      hash,
      latencyMs,
      reason: 'verifier PASS — breaker closed',
    })
    void now
    return this.snapshot()
  }

  recordFailure(
    now: number,
    latencyMs: number,
    hash: string,
    patchText: string,
    errorSignature: string,
  ): BreakerSnapshot {
    if (this.startedAt === null) this.startedAt = now
    this.consecutiveFailures += 1
    this.hashes.push(hash)
    this.tokensPerAttempt = Math.max(
      this.tokensPerAttempt,
      estimateTokens(patchText) + estimateTokens(errorSignature) + 96,
    )

    const oscillation = detectOscillation(this.hashes)
    const repeated = detectRepeat(this.hashes)
    this.oscillation = oscillation

    let reason = `consecutive verifier failures: ${this.consecutiveFailures}`
    if (this.state === 'CLOSED' && this.consecutiveFailures >= 2) {
      this.state = 'HALF-OPEN'
      reason = 'HALF-OPEN: probing after consecutive patch rejections'
    }

    if (oscillation || repeated || this.consecutiveFailures >= 4) {
      this.state = 'OPEN'
      this.tripTimeMs = now - (this.startedAt ?? now)
      this.iterationsHalted = this.consecutiveFailures
      if (oscillation) {
        this.reason = `Patch-hash oscillation detected (${summarizeHashes(this.hashes)}). Runaway retry loop halted.`
      } else if (repeated) {
        this.reason = `Identical patch hash ${hash} repeated. Runaway retry loop halted.`
      } else {
        this.reason = `${this.consecutiveFailures} consecutive verifier failures. Runaway retry loop halted.`
      }
      reason = this.reason
    } else if (this.state === 'HALF-OPEN') {
      this.reason = reason
    }

    this.history.push({
      iteration: this.consecutiveFailures,
      state: this.state,
      hash,
      latencyMs,
      reason,
    })

    return this.snapshot()
  }

  private tokensSaved(): number {
    if (this.state !== 'OPEN') return 0
    const remaining = Math.max(0, UNGUARDED_RETRIES - this.iterationsHalted)
    return remaining * this.tokensPerAttempt
  }
}

export function detectOscillation(hashes: string[]): boolean {
  if (hashes.length < 3) return false
  const a = hashes[hashes.length - 3]
  const b = hashes[hashes.length - 2]
  const c = hashes[hashes.length - 1]
  if (a === c && a !== b) return true
  if (hashes.length >= 4) {
    const d = hashes[hashes.length - 4]
    const e = hashes[hashes.length - 3]
    const f = hashes[hashes.length - 2]
    const g = hashes[hashes.length - 1]
    return d === f && e === g && d !== e
  }
  return false
}

export function detectRepeat(hashes: string[]): boolean {
  if (hashes.length < 2) return false
  return hashes[hashes.length - 1] === hashes[hashes.length - 2]
}

function summarizeHashes(hashes: string[]): string {
  return hashes.slice(-4).join(' → ')
}

export { UNGUARDED_RETRIES }
