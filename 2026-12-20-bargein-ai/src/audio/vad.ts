import type { VadFrame } from '../types'

const VOICE_LOW_HZ = 300
const VOICE_HIGH_HZ = 3400
const SPEECH_GLUE_MS = 55
const MIN_VOICE_BAND_RATIO = 0.38
const MIN_ZCR = 0.012
const MAX_ZCR = 0.32

export class AcousticVad {
  private readonly analyser: AnalyserNode
  private readonly timeDomain: Float32Array<ArrayBuffer>
  private readonly frequencyDb: Float32Array<ArrayBuffer>
  private readonly sampleRate: number
  private lastRawSpeechAt = 0
  private thresholdDb: number

  constructor(analyser: AnalyserNode, sampleRate: number, thresholdDb: number) {
    this.analyser = analyser
    this.sampleRate = sampleRate
    this.thresholdDb = thresholdDb
    this.timeDomain = new Float32Array(new ArrayBuffer(analyser.fftSize * 4))
    this.frequencyDb = new Float32Array(new ArrayBuffer(analyser.frequencyBinCount * 4))
  }

  setThresholdDb(thresholdDb: number): void {
    this.thresholdDb = thresholdDb
  }

  analyze(now: number): VadFrame {
    const t0 = performance.now()
    this.analyser.getFloatTimeDomainData(this.timeDomain)
    this.analyser.getFloatFrequencyData(this.frequencyDb)

    let sumSq = 0
    let crossings = 0
    let prev = this.timeDomain[0] ?? 0
    for (let i = 0; i < this.timeDomain.length; i += 1) {
      const sample = this.timeDomain[i] ?? 0
      sumSq += sample * sample
      if (i > 0 && ((prev >= 0 && sample < 0) || (prev < 0 && sample >= 0))) {
        crossings += 1
      }
      prev = sample
    }

    const rms = Math.sqrt(sumSq / this.timeDomain.length)
    const dbfs = 20 * Math.log10(Math.max(rms, 1e-12))
    const zcr = crossings / Math.max(1, this.timeDomain.length - 1)
    const voiceBandRatio = this.computeVoiceBandRatio()

    const energyGate = dbfs >= this.thresholdDb
    const spectralGate = voiceBandRatio >= MIN_VOICE_BAND_RATIO
    const zcrGate = zcr >= MIN_ZCR && zcr <= MAX_ZCR
    const rawSpeech = energyGate && spectralGate && zcrGate

    if (rawSpeech) {
      this.lastRawSpeechAt = now
    }
    const vadSpeech = rawSpeech || (this.lastRawSpeechAt > 0 && now - this.lastRawSpeechAt < SPEECH_GLUE_MS)

    const frameLatencyMs = performance.now() - t0
    return {
      rms,
      dbfs,
      voiceBandRatio,
      zcr,
      rawSpeech,
      vadSpeech,
      frameLatencyMs,
      waveform: this.timeDomain,
    }
  }

  private computeVoiceBandRatio(): number {
    const binHz = this.sampleRate / this.analyser.fftSize
    let voice = 0
    let total = 0
    for (let i = 1; i < this.frequencyDb.length; i += 1) {
      const db = this.frequencyDb[i] ?? -120
      const power = 10 ** (db / 10)
      total += power
      const hz = i * binHz
      if (hz >= VOICE_LOW_HZ && hz <= VOICE_HIGH_HZ) {
        voice += power
      }
    }
    if (total <= 0) return 0
    return voice / total
  }
}

export function dbfsFromRms(rms: number): number {
  return 20 * Math.log10(Math.max(rms, 1e-12))
}

export function rmsFromDbfs(dbfs: number): number {
  return 10 ** (dbfs / 20)
}
