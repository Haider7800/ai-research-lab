import { DEMO_SAMPLE_RATE, FFT_SIZE, HOP_SIZE } from './physics'
import type { SimGesture } from '../lib/types'

interface Burst {
  start: number
  duration: number
  dopplerHz: number
  amplitude: number
}

/**
 * Physics-accurate CW sonar synthesizer.
 * Mixes a commanded carrier, Doppler-shifted echoes, and ambient room noise.
 */
export class SonarSynthesizer {
  readonly sampleRate: number
  private sampleIndex = 0
  private carrierHz: number
  private bursts: Burst[] = []
  private noiseState = 0x9e3779b9
  private carrierPhase = 0
  private multipathPhaseA = 0.7
  private multipathPhaseB = 1.9
  private humPhase = 0
  private echoPhase = 0

  constructor(carrierHz: number, sampleRate = DEMO_SAMPLE_RATE) {
    this.carrierHz = carrierHz
    this.sampleRate = sampleRate
  }

  setCarrier(hz: number): void {
    this.carrierHz = hz
  }

  reset(): void {
    this.sampleIndex = 0
    this.bursts = []
    this.carrierPhase = 0
    this.multipathPhaseA = 0.7
    this.multipathPhaseB = 1.9
    this.humPhase = 0
    this.echoPhase = 0
  }

  schedule(kind: SimGesture): void {
    // A new demo gesture replaces any burst still in flight so PUSH/PULL
    // buttons stay unambiguous even if the visitor clicks quickly.
    this.bursts = []
    const now = this.sampleIndex + Math.floor(this.sampleRate * 0.04)
    if (kind === 'PUSH') {
      this.bursts.push({
        start: now,
        duration: Math.floor(this.sampleRate * 0.46),
        dopplerHz: 46,
        amplitude: 0.145,
      })
      return
    }
    if (kind === 'PULL') {
      this.bursts.push({
        start: now,
        duration: Math.floor(this.sampleRate * 0.46),
        dopplerHz: -42,
        amplitude: 0.145,
      })
      return
    }
    this.bursts.push(
      {
        start: now,
        duration: Math.floor(this.sampleRate * 0.24),
        dopplerHz: 54,
        amplitude: 0.15,
      },
      {
        start: now + Math.floor(this.sampleRate * 0.36),
        duration: Math.floor(this.sampleRate * 0.24),
        dopplerHz: 50,
        amplitude: 0.15,
      },
    )
  }

  /** Fill the next hop and return a view of the latest 4096-sample analysis window. */
  nextWindow(ring: Float32Array, writeIndex: { value: number }): Float32Array {
    for (let i = 0; i < HOP_SIZE; i++) {
      ring[writeIndex.value] = this.nextSample()
      writeIndex.value = (writeIndex.value + 1) & (FFT_SIZE - 1)
    }

    const frame = new Float32Array(FFT_SIZE)
    let idx = writeIndex.value
    for (let k = 0; k < FFT_SIZE; k++) {
      frame[k] = ring[idx]
      idx = (idx + 1) & (FFT_SIZE - 1)
    }
    this.pruneBursts()
    return frame
  }

  private nextSample(): number {
    const twoPi = 2 * Math.PI
    const dt = 1 / this.sampleRate
    let sample = 0.22 * Math.sin(this.carrierPhase)

    // Weak stationary multipath so the idle spectrum is not a perfect tone.
    sample += 0.010 * Math.sin(this.multipathPhaseA)
    sample += 0.007 * Math.sin(this.multipathPhaseB)

    let echo = 0
    let echoFreq = this.carrierHz
    let echoActive = false
    for (const burst of this.bursts) {
      const local = this.sampleIndex - burst.start
      if (local < 0 || local >= burst.duration) continue
      const env = raisedCosine(local / burst.duration)
      // Phase accumulation keeps a slow Doppler offset honest. sin(2π f(t) t)
      // is not valid FM: its instantaneous frequency is f(t) + t f'(t).
      const jitter = 1.6 * Math.sin(twoPi * 3.2 * (this.sampleIndex * dt))
      echoFreq = this.carrierHz + burst.dopplerHz + jitter
      echo += burst.amplitude * env * Math.sin(this.echoPhase)
      echoActive = true
    }
    sample += echo
    if (echoActive) {
      this.echoPhase += twoPi * echoFreq * dt
      if (this.echoPhase > twoPi) this.echoPhase -= twoPi
    }

    sample += 0.014 * this.gaussian()
    sample += 0.004 * Math.sin(this.humPhase)

    this.carrierPhase += twoPi * this.carrierHz * dt
    this.multipathPhaseA += twoPi * (this.carrierHz + 9) * dt
    this.multipathPhaseB += twoPi * (this.carrierHz - 12) * dt
    this.humPhase += twoPi * 60 * dt
    if (this.carrierPhase > twoPi) this.carrierPhase -= twoPi
    if (this.multipathPhaseA > twoPi) this.multipathPhaseA -= twoPi
    if (this.multipathPhaseB > twoPi) this.multipathPhaseB -= twoPi
    if (this.humPhase > twoPi) this.humPhase -= twoPi

    this.sampleIndex += 1
    return sample
  }

  private pruneBursts(): void {
    this.bursts = this.bursts.filter((b) => this.sampleIndex < b.start + b.duration + this.sampleRate * 0.05)
  }

  private gaussian(): number {
    // Box–Muller from a fast LCG so demo runs are deterministic enough to debug.
    this.noiseState = (1664525 * this.noiseState + 1013904223) >>> 0
    const u1 = ((this.noiseState >>> 8) + 1) / 16777217
    this.noiseState = (1664525 * this.noiseState + 1013904223) >>> 0
    const u2 = ((this.noiseState >>> 8) + 1) / 16777217
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
  }
}

function raisedCosine(x: number): number {
  if (x <= 0 || x >= 1) return 0
  if (x < 0.18) return 0.5 - 0.5 * Math.cos((Math.PI * x) / 0.18)
  if (x > 0.82) return 0.5 - 0.5 * Math.cos((Math.PI * (1 - x)) / 0.18)
  return 1
}
