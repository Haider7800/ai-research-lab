import { hannWindow, parabolicOffset, Radix2FFT } from './fft'
import {
  FFT_SIZE,
  SIDEBAND_HZ,
  binToHz,
  clamp,
  dopplerToVelocityCmS,
  hzToBin,
} from './physics'
import type { DopplerFrame } from '../lib/types'

const GUARD_HZ = 28
const DISPLAY_SPAN_HZ = 340
const MIN_VALLEY_DB = 5.5

export class DopplerAnalyzer {
  private readonly fft = new Radix2FFT(FFT_SIZE)
  private readonly window = hannWindow(FFT_SIZE)
  private readonly windowed = new Float64Array(FFT_SIZE)
  private readonly power = new Float64Array(FFT_SIZE / 2 + 1)
  private baselineApproaching = 1e-12
  private baselineReceding = 1e-12
  private primed = false

  reset(): void {
    this.baselineApproaching = 1e-12
    this.baselineReceding = 1e-12
    this.primed = false
  }

  analyze(
    samples: Float32Array,
    sampleRate: number,
    carrierHz: number,
    fftHz: number,
  ): DopplerFrame {
    const t0 = performance.now()
    const n = FFT_SIZE

    for (let i = 0; i < n; i++) {
      this.windowed[i] = (samples[i] ?? 0) * this.window[i]
    }
    this.fft.forwardReal(this.windowed)
    this.fft.powerSpectrum(this.power)

    const measuredCarrierHz = this.trackCarrier(sampleRate, carrierHz)
    const binHz = sampleRate / n

    const carrierBin = hzToBin(measuredCarrierHz, sampleRate, FFT_SIZE)
    const approaching = this.sidebandStats(
      sampleRate,
      measuredCarrierHz + GUARD_HZ,
      measuredCarrierHz + SIDEBAND_HZ,
      carrierBin,
    )
    const receding = this.sidebandStats(
      sampleRate,
      measuredCarrierHz - SIDEBAND_HZ,
      measuredCarrierHz - GUARD_HZ,
      carrierBin,
    )

    if (!this.primed) {
      this.baselineApproaching = Math.max(approaching.energy, 1e-12)
      this.baselineReceding = Math.max(receding.energy, 1e-12)
      this.primed = true
    }

    const noiseFloor = this.noiseFloor(sampleRate, measuredCarrierHz)
    const approachingExcess = approaching.energy / (this.baselineApproaching + 1e-18)
    const recedingExcess = receding.energy / (this.baselineReceding + 1e-18)

    const approachingPeakSnr = 10 * Math.log10((approaching.peakPower + 1e-18) / (noiseFloor + 1e-18))
    const recedingPeakSnr = 10 * Math.log10((receding.peakPower + 1e-18) / (noiseFloor + 1e-18))

    const approachingScore = approaching.energy * (1 + Math.max(0, approachingPeakSnr))
    const recedingScore = receding.energy * (1 + Math.max(0, recedingPeakSnr))
    const useApproaching = approachingScore >= recedingScore

    const chosen = useApproaching ? approaching : receding
    const chosenSnr = useApproaching ? approachingPeakSnr : recedingPeakSnr
    const chosenExcess = useApproaching ? approachingExcess : recedingExcess
    const otherEnergy = useApproaching ? receding.energy : approaching.energy

    const peakDopplerHz = chosen.peakHz - measuredCarrierHz
    const velocityCmS = dopplerToVelocityCmS(peakDopplerHz, measuredCarrierHz)
    const dominance =
      chosen.energy / (chosen.energy + otherEnergy + 1e-18)

    const motion =
      chosenSnr >= 7.5 &&
      Math.abs(peakDopplerHz) >= GUARD_HZ &&
      Math.abs(peakDopplerHz) <= SIDEBAND_HZ &&
      dominance >= 0.58 &&
      chosenExcess >= 1.35 &&
      chosen.valleyDb >= MIN_VALLEY_DB &&
      chosen.localPeak

    if (!motion) {
      this.baselineApproaching = this.baselineApproaching * 0.96 + approaching.energy * 0.04
      this.baselineReceding = this.baselineReceding * 0.96 + receding.energy * 0.04
    }

    const snrScore = clamp((chosenSnr - 4) / 18, 0, 1)
    const shiftScore = clamp((Math.abs(peakDopplerHz) - 10) / 36, 0, 1)
    const excessScore = clamp((chosenExcess - 1) / 3, 0, 1)
    const confidence = motion
      ? 100 * (0.4 * snrScore + 0.25 * dominance + 0.2 * shiftScore + 0.15 * excessScore)
      : 100 * 0.25 * snrScore * dominance

    const { bandHz, bandDb } = this.extractBand(sampleRate, measuredCarrierHz, binHz)
    const latencyMs = performance.now() - t0

    return {
      timestampMs: performance.now(),
      sampleRate,
      carrierHz,
      measuredCarrierHz,
      peakDopplerHz: motion ? peakDopplerHz : 0,
      velocityCmS: motion ? velocityCmS : 0,
      approachingEnergy: approaching.energy,
      recedingEnergy: receding.energy,
      snrDb: chosenSnr,
      confidence,
      motion,
      latencyMs,
      bandHz,
      bandDb,
      fftHz,
    }
  }

  private trackCarrier(sampleRate: number, carrierHz: number): number {
    const n = FFT_SIZE
    const center = Math.round(hzToBin(carrierHz, sampleRate, n))
    const radius = Math.max(2, Math.round(hzToBin(90, sampleRate, n)))
    const lo = Math.max(1, center - radius)
    const hi = Math.min(n / 2 - 2, center + radius)

    let best = center
    let bestPower = -1
    for (let k = lo; k <= hi; k++) {
      if (this.power[k] > bestPower) {
        bestPower = this.power[k]
        best = k
      }
    }

    const y0 = Math.log(this.power[best - 1] + 1e-18)
    const y1 = Math.log(this.power[best] + 1e-18)
    const y2 = Math.log(this.power[best + 1] + 1e-18)
    const frac = best + parabolicOffset(y0, y1, y2)
    const measured = binToHz(frac, sampleRate, n)

    // Stay near the commanded carrier so a loud interferer cannot steal lock.
    if (Math.abs(measured - carrierHz) > 80) return carrierHz
    return measured
  }

  private sidebandStats(
    sampleRate: number,
    lowHz: number,
    highHz: number,
    carrierBin: number,
  ): { energy: number; peakPower: number; peakHz: number; valleyDb: number; localPeak: boolean } {
    const n = FFT_SIZE
    const lo = Math.max(1, Math.ceil(hzToBin(lowHz, sampleRate, n)))
    const hi = Math.min(n / 2 - 2, Math.floor(hzToBin(highHz, sampleRate, n)))

    let energy = 0
    let peakPower = -1
    let peakBin = lo
    for (let k = lo; k <= hi; k++) {
      const p = this.power[k]
      energy += p
      if (p > peakPower) {
        peakPower = p
        peakBin = k
      }
    }

    const localPeak =
      peakBin > lo &&
      peakBin < hi &&
      this.power[peakBin] >= this.power[peakBin - 1] &&
      this.power[peakBin] >= this.power[peakBin + 1]

    const valleyDb = this.valleyDepthDb(peakBin, carrierBin)

    const y0 = Math.log(this.power[peakBin - 1] + 1e-18)
    const y1 = Math.log(this.power[peakBin] + 1e-18)
    const y2 = Math.log(this.power[peakBin + 1] + 1e-18)
    const frac = peakBin + parabolicOffset(y0, y1, y2)
    return {
      energy,
      peakPower: Math.max(peakPower, 0),
      peakHz: binToHz(frac, sampleRate, n),
      valleyDb,
      localPeak,
    }
  }

  /** A real Doppler tone dips between its peak and the carrier. A leakage skirt does not. */
  private valleyDepthDb(peakBin: number, carrierBin: number): number {
    const carrier = Math.round(carrierBin)
    if (peakBin === carrier) return 0
    const step = peakBin < carrier ? 1 : -1
    let minPower = this.power[peakBin]
    for (let k = peakBin + step; k !== carrier && k > 0 && k < this.power.length - 1; k += step) {
      minPower = Math.min(minPower, this.power[k])
    }
    return 10 * Math.log10((this.power[peakBin] + 1e-18) / (minPower + 1e-18))
  }

  private noiseFloor(sampleRate: number, carrierHz: number): number {
    const n = FFT_SIZE
    const bands: Array<[number, number]> = [
      [carrierHz - 780, carrierHz - 420],
      [carrierHz + 420, carrierHz + 780],
    ]
    const values: number[] = []
    for (const [low, high] of bands) {
      const lo = Math.max(1, Math.ceil(hzToBin(low, sampleRate, n)))
      const hi = Math.min(n / 2 - 1, Math.floor(hzToBin(high, sampleRate, n)))
      for (let k = lo; k <= hi; k++) values.push(this.power[k])
    }
    if (values.length === 0) return 1e-12
    values.sort((a, b) => a - b)
    return values[Math.floor(values.length * 0.5)] || 1e-12
  }

  private extractBand(
    sampleRate: number,
    carrierHz: number,
    binHz: number,
  ): { bandHz: Float32Array; bandDb: Float32Array } {
    const n = FFT_SIZE
    const low = carrierHz - DISPLAY_SPAN_HZ
    const high = carrierHz + DISPLAY_SPAN_HZ
    const lo = Math.max(1, Math.floor(hzToBin(low, sampleRate, n)))
    const hi = Math.min(n / 2 - 1, Math.ceil(hzToBin(high, sampleRate, n)))
    const count = Math.max(1, hi - lo + 1)
    const bandHz = new Float32Array(count)
    const bandDb = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const k = lo + i
      bandHz[i] = k * binHz
      bandDb[i] = 10 * Math.log10(this.power[k] + 1e-18)
    }
    return { bandHz, bandDb }
  }
}
