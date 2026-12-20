import type { CafeNoiseLevel, EngineMode } from '../types'
import { DemoSynth } from './demoSynth'
import { AcousticVad } from './vad'

export class AudioEngine {
  readonly ctx: AudioContext
  readonly analyser: AnalyserNode
  readonly vad: AcousticVad
  readonly demo: DemoSynth
  private readonly mix: GainNode
  private readonly silent: GainNode
  private micSource: MediaStreamAudioSourceNode | null = null
  private micStream: MediaStream | null = null
  private mode: EngineMode = 'idle'

  private constructor(ctx: AudioContext, thresholdDb: number) {
    this.ctx = ctx
    this.mix = ctx.createGain()
    this.analyser = ctx.createAnalyser()
    this.silent = ctx.createGain()
    this.analyser.fftSize = 2048
    this.analyser.smoothingTimeConstant = 0.15
    this.silent.gain.value = 0
    this.mix.connect(this.analyser)
    this.analyser.connect(this.silent)
    this.silent.connect(ctx.destination)
    this.vad = new AcousticVad(this.analyser, ctx.sampleRate, thresholdDb)
    this.demo = new DemoSynth(ctx, this.mix)
  }

  static async create(thresholdDb: number): Promise<AudioEngine> {
    const ctx = new AudioContext()
    if (ctx.state === 'suspended') {
      await ctx.resume()
    }
    return new AudioEngine(ctx, thresholdDb)
  }

  getMode(): EngineMode {
    return this.mode
  }

  setThresholdDb(thresholdDb: number): void {
    this.vad.setThresholdDb(thresholdDb)
  }

  setCafeNoise(level: CafeNoiseLevel): void {
    this.demo.setCafeNoise(level)
  }

  async startDemo(cafeNoise: CafeNoiseLevel): Promise<void> {
    await this.ensureRunning()
    this.stopMic()
    this.demo.setCafeNoise(cafeNoise)
    this.demo.start()
    this.mode = 'demo'
  }

  async startMic(): Promise<void> {
    await this.ensureRunning()
    this.demo.stop()
    this.stopMic()
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: false,
      },
    })
    this.micStream = stream
    this.micSource = this.ctx.createMediaStreamSource(stream)
    this.micSource.connect(this.mix)
    this.mode = 'mic'
  }

  injectCafeBurst(): void {
    if (this.mode === 'idle') return
    if (this.mode === 'mic') {
      this.demo.start()
    }
    this.demo.injectCafeBurst()
  }

  injectSpeechBurst(durationMs = 900, targetDb = -14): void {
    if (this.mode === 'idle') return
    if (this.mode === 'mic') {
      this.demo.start()
    }
    this.demo.injectSpeechBurst(durationMs, targetDb)
  }

  async stop(): Promise<void> {
    this.demo.stop()
    this.stopMic()
    this.mode = 'idle'
    if (this.ctx.state !== 'closed') {
      await this.ctx.close()
    }
  }

  private async ensureRunning(): Promise<void> {
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume()
    }
  }

  private stopMic(): void {
    if (this.micSource) {
      this.micSource.disconnect()
      this.micSource = null
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        track.stop()
      }
      this.micStream = null
    }
  }
}
