import type { CafeNoiseLevel } from '../types'
import { rmsFromDbfs } from './vad'

const WHITE_NOISE_RMS = 1 / Math.sqrt(3)

interface CafeProfile {
  backgroundDb: number
  burstDb: number
}

const CAFE_PROFILES: Record<CafeNoiseLevel, CafeProfile> = {
  quiet: { backgroundDb: -52, burstDb: -38 },
  office: { backgroundDb: -46, burstDb: -34 },
  noisy: { backgroundDb: -41, burstDb: -30 },
}

export class DemoSynth {
  private readonly ctx: AudioContext
  private readonly mix: GainNode
  private noiseSource: AudioBufferSourceNode | null = null
  private noiseGain: GainNode
  private speechGain: GainNode
  private oscillators: OscillatorNode[] = []
  private speechFilterHp: BiquadFilterNode
  private speechFilterLp: BiquadFilterNode
  private cafeNoise: CafeNoiseLevel = 'office'
  private running = false

  constructor(ctx: AudioContext, mix: GainNode) {
    this.ctx = ctx
    this.mix = mix
    this.noiseGain = ctx.createGain()
    this.speechGain = ctx.createGain()
    this.speechFilterHp = ctx.createBiquadFilter()
    this.speechFilterLp = ctx.createBiquadFilter()

    this.noiseGain.gain.value = 0
    this.speechGain.gain.value = 0

    this.speechFilterHp.type = 'highpass'
    this.speechFilterHp.frequency.value = 300
    this.speechFilterHp.Q.value = 0.707
    this.speechFilterLp.type = 'lowpass'
    this.speechFilterLp.frequency.value = 3400
    this.speechFilterLp.Q.value = 0.707

    this.speechGain.connect(this.speechFilterHp)
    this.speechFilterHp.connect(this.speechFilterLp)
    this.speechFilterLp.connect(this.mix)
    this.noiseGain.connect(this.mix)
  }

  setCafeNoise(level: CafeNoiseLevel): void {
    this.cafeNoise = level
    if (this.running) {
      this.noiseGain.gain.setTargetAtTime(this.backgroundGain(), this.ctx.currentTime, 0.04)
    }
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.startNoise()
    this.startSpeechOscillators()
    this.noiseGain.gain.setValueAtTime(this.backgroundGain(), this.ctx.currentTime)
  }

  stop(): void {
    this.running = false
    this.speechGain.gain.cancelScheduledValues(this.ctx.currentTime)
    this.noiseGain.gain.cancelScheduledValues(this.ctx.currentTime)
    this.speechGain.gain.setValueAtTime(0, this.ctx.currentTime)
    this.noiseGain.gain.setValueAtTime(0, this.ctx.currentTime)
    this.stopNoise()
    this.stopSpeechOscillators()
  }

  injectCafeBurst(durationMs = 380): void {
    if (!this.running) return
    const now = this.ctx.currentTime
    const burstGain = this.dbToNoiseGain(CAFE_PROFILES[this.cafeNoise].burstDb)
    const background = this.backgroundGain()
    this.noiseGain.gain.cancelScheduledValues(now)
    this.noiseGain.gain.setValueAtTime(this.noiseGain.gain.value, now)
    this.noiseGain.gain.linearRampToValueAtTime(burstGain, now + 0.03)
    this.noiseGain.gain.setValueAtTime(burstGain, now + durationMs / 1000 - 0.04)
    this.noiseGain.gain.linearRampToValueAtTime(background, now + durationMs / 1000)
  }

  injectSpeechBurst(durationMs = 900, targetDb = -14): void {
    if (!this.running) return
    const now = this.ctx.currentTime
    const peak = this.dbToSpeechGain(targetDb)
    const end = now + durationMs / 1000
    this.speechGain.gain.cancelScheduledValues(now)
    this.speechGain.gain.setValueAtTime(0.0001, now)

    let t = now
    const syllable = 0.11
    const gap = 0.018
    while (t < end - 0.05) {
      const up = Math.min(t + 0.018, end)
      const hold = Math.min(t + syllable, end)
      this.speechGain.gain.linearRampToValueAtTime(peak, up)
      this.speechGain.gain.setValueAtTime(peak, hold)
      const fall = Math.min(hold + gap, end)
      this.speechGain.gain.linearRampToValueAtTime(peak * 0.22, fall)
      t = fall
    }
    this.speechGain.gain.linearRampToValueAtTime(0.0001, end)
  }

  private startNoise(): void {
    const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i += 1) {
      data[i] = Math.random() * 2 - 1
    }
    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.connect(this.noiseGain)
    source.start()
    this.noiseSource = source
  }

  private stopNoise(): void {
    if (!this.noiseSource) return
    try {
      this.noiseSource.stop()
    } catch {
      // already stopped
    }
    this.noiseSource.disconnect()
    this.noiseSource = null
  }

  private startSpeechOscillators(): void {
    const partials: Array<{ freq: number; gain: number; type: OscillatorType }> = [
      { freq: 128, gain: 0.55, type: 'sawtooth' },
      { freq: 700, gain: 0.28, type: 'sine' },
      { freq: 1220, gain: 0.22, type: 'sine' },
      { freq: 2550, gain: 0.12, type: 'sine' },
    ]
    this.oscillators = partials.map((partial) => {
      const osc = this.ctx.createOscillator()
      const gain = this.ctx.createGain()
      osc.type = partial.type
      osc.frequency.value = partial.freq
      gain.gain.value = partial.gain
      osc.connect(gain)
      gain.connect(this.speechGain)
      osc.start()
      return osc
    })
  }

  private stopSpeechOscillators(): void {
    for (const osc of this.oscillators) {
      try {
        osc.stop()
      } catch {
        // already stopped
      }
      osc.disconnect()
    }
    this.oscillators = []
  }

  private backgroundGain(): number {
    return this.dbToNoiseGain(CAFE_PROFILES[this.cafeNoise].backgroundDb)
  }

  private dbToNoiseGain(dbfs: number): number {
    return rmsFromDbfs(dbfs) / WHITE_NOISE_RMS
  }

  private dbToSpeechGain(dbfs: number): number {
    // Harmonic stack after 300–3400 Hz filtering lands near 0.28 RMS at gain 1.
    return rmsFromDbfs(dbfs) / 0.35
  }
}
