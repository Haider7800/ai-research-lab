import { DopplerAnalyzer } from '../dsp/doppler'
import { GestureClassifier } from '../dsp/gestures'
import {
  DEFAULT_CARRIER_HZ,
  DEMO_SAMPLE_RATE,
  FFT_SIZE,
  HOP_SIZE,
  MAX_CARRIER_HZ,
  MIN_CARRIER_HZ,
  clamp,
} from '../dsp/physics'
import { SonarSynthesizer } from '../dsp/synth'
import type {
  DopplerFrame,
  EngineSnapshot,
  GestureEvent,
  RunMode,
  SimGesture,
  Telemetry,
} from '../lib/types'

type Listener = (snapshot: EngineSnapshot) => void

const EMPTY_TELEMETRY: Telemetry = {
  fftHz: 0,
  latencyLiveMs: 0,
  latencyAvgMs: 0,
  latencyP95Ms: 0,
  carrierHz: DEFAULT_CARRIER_HZ,
  peakDopplerHz: 0,
  velocityCmS: 0,
  snrDb: 0,
  confidence: 0,
  pushCount: 0,
  pullCount: 0,
  doubleCount: 0,
  totalGestures: 0,
}

export class RadarEngine {
  private readonly analyzer = new DopplerAnalyzer()
  private readonly classifier = new GestureClassifier()
  private readonly listeners = new Set<Listener>()
  private readonly latencies: number[] = []
  private readonly frameTimes: number[] = []

  private mode: RunMode = 'idle'
  private running = false
  private muted = false
  private autoCycle = false
  private carrierHz = DEFAULT_CARRIER_HZ
  private gain = 0.035
  private error: string | null = null
  private frame: DopplerFrame | null = null
  private lastGesture: GestureEvent | null = null
  private log: GestureEvent[] = []
  private telemetry: Telemetry = { ...EMPTY_TELEMETRY }

  private synth: SonarSynthesizer | null = null
  private demoRing = new Float32Array(FFT_SIZE)
  private demoWrite = { value: 0 }
  private demoRaf = 0
  private nextHopAt = 0
  private autoTimer = 0
  private autoStep = 0

  private audioCtx: AudioContext | null = null
  private oscillator: OscillatorNode | null = null
  private carrierGain: GainNode | null = null
  private micStream: MediaStream | null = null
  private worklet: AudioWorkletNode | null = null
  private micSource: MediaStreamAudioSourceNode | null = null
  private silentGain: GainNode | null = null

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    listener(this.snapshot())
    return () => this.listeners.delete(listener)
  }

  snapshot(): EngineSnapshot {
    return {
      mode: this.mode,
      running: this.running,
      muted: this.muted,
      autoCycle: this.autoCycle,
      frame: this.frame,
      telemetry: { ...this.telemetry, carrierHz: this.carrierHz },
      lastGesture: this.lastGesture,
      log: this.log.slice(),
      error: this.error,
    }
  }

  setCarrier(hz: number): void {
    this.carrierHz = clamp(Math.round(hz), MIN_CARRIER_HZ, MAX_CARRIER_HZ)
    this.synth?.setCarrier(this.carrierHz)
    if (this.oscillator && this.audioCtx) {
      this.oscillator.frequency.setTargetAtTime(this.carrierHz, this.audioCtx.currentTime, 0.02)
    }
    this.emit()
  }

  setGain(gain: number): void {
    this.gain = clamp(gain, 0, 0.08)
    this.applyGain()
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    this.applyGain()
    this.emit()
  }

  async startLive(): Promise<void> {
    this.stopInternal(false)
    this.error = null
    this.mode = 'live'
    this.running = true
    this.resetDsp()
    this.emit()

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
        video: false,
      })
      this.micStream = stream

      const ctx = new AudioContext()
      this.audioCtx = ctx
      if (ctx.state === 'suspended') await ctx.resume()

      await ctx.audioWorklet.addModule('/capture-processor.js')

      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.value = this.carrierHz
      const gain = ctx.createGain()
      gain.gain.value = this.muted ? 0 : this.gain
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start()
      this.oscillator = osc
      this.carrierGain = gain

      const source = ctx.createMediaStreamSource(stream)
      const worklet = new AudioWorkletNode(ctx, 'capture-processor')
      const silent = ctx.createGain()
      silent.gain.value = 0
      source.connect(worklet)
      worklet.connect(silent)
      silent.connect(ctx.destination)
      worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (!this.running || this.mode !== 'live') return
        this.ingest(event.data, ctx.sampleRate)
      }

      this.micSource = source
      this.worklet = worklet
      this.silentGain = silent
      this.emit()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Microphone unavailable'
      this.error = `Live sonar could not start: ${message}. Use 1-Click Demo Mode if the mic is blocked.`
      this.stopInternal(false)
      this.emit()
    }
  }

  startDemo(): void {
    this.stopInternal(false)
    this.error = null
    this.mode = 'demo'
    this.running = true
    this.resetDsp()
    this.synth = new SonarSynthesizer(this.carrierHz, DEMO_SAMPLE_RATE)
    this.demoRing.fill(0)
    this.demoWrite.value = 0
    this.nextHopAt = performance.now()
    this.demoRaf = requestAnimationFrame(this.demoTick)
    this.emit()
  }

  simulate(kind: SimGesture): void {
    if (this.mode !== 'demo' || !this.running) this.startDemo()
    this.synth?.schedule(kind)
  }

  setAutoCycle(enabled: boolean): void {
    this.autoCycle = enabled
    if (this.autoTimer) {
      window.clearTimeout(this.autoTimer)
      this.autoTimer = 0
    }
    if (enabled) {
      if (this.mode !== 'demo' || !this.running) this.startDemo()
      this.autoStep = 0
      this.queueAuto()
    }
    this.emit()
  }

  stop(): void {
    this.stopInternal(true)
  }

  private queueAuto(): void {
    const sequence: SimGesture[] = ['PUSH', 'PULL', 'DOUBLE-SWIPE']
    const kind = sequence[this.autoStep % sequence.length]
    this.autoStep += 1
    this.synth?.schedule(kind)
    const wait = kind === 'DOUBLE-SWIPE' ? 1700 : 1400
    this.autoTimer = window.setTimeout(() => {
      if (this.autoCycle && this.running && this.mode === 'demo') this.queueAuto()
    }, wait)
  }

  private demoTick = (): void => {
    if (!this.running || this.mode !== 'demo' || !this.synth) return
    const now = performance.now()
    const hopMs = (HOP_SIZE / DEMO_SAMPLE_RATE) * 1000
    let steps = 0
    while (this.nextHopAt <= now && steps < 4) {
      const frame = this.synth.nextWindow(this.demoRing, this.demoWrite)
      this.ingest(frame, DEMO_SAMPLE_RATE)
      this.nextHopAt += hopMs
      steps += 1
    }
    if (this.nextHopAt < now - 80) this.nextHopAt = now
    this.demoRaf = requestAnimationFrame(this.demoTick)
  }

  private ingest(samples: Float32Array, sampleRate: number): void {
    const now = performance.now()
    this.frameTimes.push(now)
    while (this.frameTimes.length > 0 && now - this.frameTimes[0] > 1000) {
      this.frameTimes.shift()
    }
    const fftHz = this.frameTimes.length

    const frame = this.analyzer.analyze(samples, sampleRate, this.carrierHz, fftHz)
    this.frame = frame
    this.latencies.push(frame.latencyMs)
    if (this.latencies.length > 120) this.latencies.shift()

    const gesture = this.classifier.push(frame)
    if (gesture) {
      this.lastGesture = gesture
      this.log = [gesture, ...this.log].slice(0, 40)
      if (gesture.kind === 'PUSH') this.telemetry.pushCount += 1
      else if (gesture.kind === 'PULL') this.telemetry.pullCount += 1
      else this.telemetry.doubleCount += 1
      this.telemetry.totalGestures += 1
    }

    this.telemetry = {
      ...this.telemetry,
      fftHz,
      latencyLiveMs: frame.latencyMs,
      latencyAvgMs: average(this.latencies),
      latencyP95Ms: percentile(this.latencies, 0.95),
      carrierHz: this.carrierHz,
      peakDopplerHz: frame.peakDopplerHz,
      velocityCmS: frame.velocityCmS,
      snrDb: frame.snrDb,
      confidence: frame.confidence,
    }
    this.emit()
  }

  private resetDsp(): void {
    this.analyzer.reset()
    this.classifier.reset()
    this.latencies.length = 0
    this.frameTimes.length = 0
    this.frame = null
    this.lastGesture = null
    this.log = []
    this.telemetry = { ...EMPTY_TELEMETRY, carrierHz: this.carrierHz }
  }

  private applyGain(): void {
    if (!this.carrierGain || !this.audioCtx) return
    const value = this.muted ? 0 : this.gain
    this.carrierGain.gain.setTargetAtTime(value, this.audioCtx.currentTime, 0.015)
  }

  private stopInternal(emit: boolean): void {
    this.running = false
    this.autoCycle = false
    if (this.demoRaf) cancelAnimationFrame(this.demoRaf)
    this.demoRaf = 0
    if (this.autoTimer) window.clearTimeout(this.autoTimer)
    this.autoTimer = 0
    this.synth = null

    try {
      this.oscillator?.stop()
    } catch {
      /* already stopped */
    }
    this.oscillator?.disconnect()
    this.carrierGain?.disconnect()
    this.worklet?.disconnect()
    this.micSource?.disconnect()
    this.silentGain?.disconnect()
    this.micStream?.getTracks().forEach((track) => track.stop())
    void this.audioCtx?.close()

    this.oscillator = null
    this.carrierGain = null
    this.worklet = null
    this.micSource = null
    this.silentGain = null
    this.micStream = null
    this.audioCtx = null
    this.mode = 'idle'
    if (emit) this.emit()
  }

  private emit(): void {
    const snap = this.snapshot()
    for (const listener of this.listeners) listener(snap)
  }
}

function average(values: number[]): number {
  if (values.length === 0) return 0
  let sum = 0
  for (const v of values) sum += v
  return sum / values.length
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))
  return sorted[idx]
}
