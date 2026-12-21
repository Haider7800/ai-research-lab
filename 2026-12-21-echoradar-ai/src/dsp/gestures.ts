import type { DopplerFrame, GestureEvent, GestureKind } from '../lib/types'

const MIN_CONFIDENCE = 52
const MIN_FRAMES = 4
const COOLDOWN_MS = 280
const DOUBLE_WINDOW_MS = 780

export class GestureClassifier {
  private direction: 1 | -1 | 0 = 0
  private streak = 0
  private armed = true
  private lastFireMs = -1e9
  private lastKind: GestureKind | null = null
  private nextId = 1
  private lastDoppler = 0
  private lastVelocity = 0
  private lastConfidence = 0
  private lastLatency = 0
  private lastSnr = 0

  reset(): void {
    this.direction = 0
    this.streak = 0
    this.armed = true
    this.lastFireMs = -1e9
    this.lastKind = null
  }

  push(frame: DopplerFrame): GestureEvent | null {
    const sign: 1 | -1 | 0 = frame.peakDopplerHz > 0 ? 1 : frame.peakDopplerHz < 0 ? -1 : 0
    const active = frame.motion && frame.confidence >= MIN_CONFIDENCE && sign !== 0

    if (!active) {
      this.direction = 0
      this.streak = 0
      if (frame.timestampMs - this.lastFireMs > COOLDOWN_MS) this.armed = true
      return null
    }

    if (sign === this.direction) this.streak += 1
    else {
      this.direction = sign
      this.streak = 1
    }

    this.lastDoppler = frame.peakDopplerHz
    this.lastVelocity = frame.velocityCmS
    this.lastConfidence = frame.confidence
    this.lastLatency = frame.latencyMs
    this.lastSnr = frame.snrDb

    if (!this.armed || this.streak < MIN_FRAMES) return null
    if (frame.timestampMs - this.lastFireMs < COOLDOWN_MS) return null

    const base: GestureKind = sign > 0 ? 'PUSH' : 'PULL'
    const withinDouble =
      this.lastKind !== null && frame.timestampMs - this.lastFireMs <= DOUBLE_WINDOW_MS
    const kind: GestureKind = withinDouble ? 'DOUBLE-SWIPE' : base

    this.armed = false
    this.lastFireMs = frame.timestampMs
    this.lastKind = kind === 'DOUBLE-SWIPE' ? null : base
    this.streak = 0

    const event: GestureEvent = {
      id: this.nextId++,
      wallTime: new Date().toLocaleTimeString('en-GB', { hour12: false }),
      perfMs: frame.timestampMs,
      kind,
      dopplerHz: this.lastDoppler,
      velocityCmS: this.lastVelocity,
      confidence: this.lastConfidence,
      latencyMs: this.lastLatency,
      snrDb: this.lastSnr,
    }
    return event
  }
}
