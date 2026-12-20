import { AudioEngine } from '../audio/engine'
import { getTopic, pickLine } from './content'
import { OptionalTranscriber } from '../speech/stt'
import { SpeechEngine } from '../speech/tts'
import { RateMeter, RollingStats } from '../telemetry/stats'
import type {
  DebateState,
  EngineMode,
  SpeakingProgress,
  TelemetrySnapshot,
  TopicId,
  TranscriptEvent,
  VadParams,
} from '../types'

export interface SessionView {
  mode: EngineMode
  state: DebateState
  topicId: TopicId
  params: VadParams
  telemetry: TelemetrySnapshot
  transcript: TranscriptEvent[]
  speaking: SpeakingProgress
  waveform: Float32Array<ArrayBuffer>
  thresholdDb: number
  sttSupported: boolean
  error: string | null
}

type Listener = (view: SessionView) => void

const DEFAULT_PARAMS: VadParams = {
  thresholdDb: -26,
  confirmWindowMs: 100,
  hangoverMs: 450,
  cafeNoise: 'office',
}

const EMPTY_WAVE = new Float32Array(new ArrayBuffer(2048 * 4))

export class DebateSession {
  private engine: AudioEngine | null = null
  private readonly tts = new SpeechEngine()
  private readonly stt = new OptionalTranscriber()
  private readonly vadLatency = new RollingStats()
  private readonly rate = new RateMeter()
  private listener: Listener | null = null
  private raf = 0
  private running = false
  private mode: EngineMode = 'idle'
  private state: DebateState = 'IDLE'
  private topicId: TopicId = 'rag-vs-long-context'
  private params: VadParams = { ...DEFAULT_PARAMS }
  private transcript: TranscriptEvent[] = []
  private eventId = 1
  private startedAt = 0
  private waveform: Float32Array<ArrayBuffer> = EMPTY_WAVE
  private error: string | null = null
  private lineIndex = 0
  private timers: number[] = []
  private bargeInsCaught = 0
  private noiseBurstsRejected = 0
  private bargeInCutLatencyMs: number | null = null
  private endpointingLatencyMs: number | null = null
  private lastDbfs = -90
  private lastVoiceBandRatio = 0
  private lastZcr = 0
  private lastVadSpeech = false
  private speechOnsetAt: number | null = null
  private confirmedSpeech = false
  private userHasFloor = false
  private lastSpeechAt = 0
  private pendingEndpointOnset = false
  private botTurnActive = false
  private speaking: SpeakingProgress = emptySpeaking()
  private wordTimer: number | null = null
  private noiseBurstActive = false
  private noiseBurstSawSpeech = false
  private noiseBurstPeakDb = -90
  private cutFlashTimer: number | null = null
  private lastUiEmitAt = 0

  subscribe(listener: Listener): void {
    this.listener = listener
    this.emit()
  }

  getView(): SessionView {
    return this.buildView()
  }

  setTopic(topicId: TopicId): void {
    this.topicId = topicId
    this.log('sys', `Topic set to ${getTopic(topicId).label}`)
    this.emit()
  }

  setParams(patch: Partial<VadParams>): void {
    this.params = { ...this.params, ...patch }
    this.engine?.setThresholdDb(this.params.thresholdDb)
    if (patch.cafeNoise) this.engine?.setCafeNoise(patch.cafeNoise)
    this.emit()
  }

  async startDemo(): Promise<void> {
    await this.startEngine('demo')
  }

  async startMic(): Promise<void> {
    await this.startEngine('mic')
  }

  async stop(): Promise<void> {
    const wasRunning = this.running || this.engine !== null
    this.running = false
    this.clearTimers()
    this.stopWordTimer()
    this.tts.cancel()
    this.stt.stop()
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    if (this.engine) {
      await this.engine.stop()
      this.engine = null
    }
    this.mode = 'idle'
    this.state = 'IDLE'
    this.botTurnActive = false
    this.userHasFloor = false
    this.speaking = emptySpeaking()
    if (wasRunning) this.log('sys', 'Session stopped')
    this.emit()
  }

  simulateBargeIn(): void {
    if (!this.engine || this.mode === 'idle') return
    this.engine.injectSpeechBurst()
    this.log('user', 'Stress test: simulated barge-in burst injected into the live VAD graph')
    this.emit()
  }

  injectCafeNoise(): void {
    if (!this.engine || this.mode === 'idle') return
    this.engine.injectCafeBurst()
    this.log('noise', 'Stress test: cafe noise burst injected into the live VAD graph')
    this.emit()
  }

  private async startEngine(mode: 'demo' | 'mic'): Promise<void> {
    this.error = null
    if (this.running) {
      await this.stop()
    }
    try {
      this.engine = await AudioEngine.create(this.params.thresholdDb)
      this.engine.setCafeNoise(this.params.cafeNoise)
      if (mode === 'demo') {
        await this.engine.startDemo(this.params.cafeNoise)
      } else {
        await this.engine.startMic()
        if (this.stt.supported) {
          this.stt.start((text, final) => {
            this.log('user', `${final ? 'Transcript' : 'Hearing'}: ${text}`)
            this.emit()
          })
        }
      }
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Failed to start audio engine'
      this.mode = 'idle'
      this.state = 'IDLE'
      this.emit()
      return
    }

    this.running = true
    this.mode = mode
    this.startedAt = performance.now()
    this.vadLatency.reset()
    this.rate.reset()
    this.bargeInsCaught = 0
    this.noiseBurstsRejected = 0
    this.bargeInCutLatencyMs = null
    this.endpointingLatencyMs = null
    this.lineIndex = 0
    this.userHasFloor = false
    this.confirmedSpeech = false
    this.speechOnsetAt = null
    this.log('sys', mode === 'demo' ? '1-Click Demo Mode started — synthetic audio routed through the live AnalyserNode VAD' : 'Live Microphone Mode started')
    this.loop()
    this.beginBotTurn(false)
    this.emit()
  }

  private loop = (): void => {
    if (!this.running || !this.engine) return
    const now = performance.now()
    const frame = this.engine.vad.analyze(now)
    this.vadLatency.push(frame.frameLatencyMs)
    this.rate.mark(now)
    this.waveform = copyWaveform(frame.waveform)
    this.lastDbfs = frame.dbfs
    this.lastVoiceBandRatio = frame.voiceBandRatio
    this.lastZcr = frame.zcr
    this.lastVadSpeech = frame.vadSpeech
    this.trackNoiseBurst(frame.dbfs, frame.vadSpeech)
    this.trackTurnTaking(now, frame.vadSpeech)
    this.raf = requestAnimationFrame(this.loop)
    if (now - this.lastUiEmitAt >= 50) {
      this.lastUiEmitAt = now
      this.emit()
    }
  }

  private trackNoiseBurst(dbfs: number, vadSpeech: boolean): void {
    const burstFloor = Math.min(-36, this.params.thresholdDb - 6)
    if (!this.noiseBurstActive && dbfs >= burstFloor) {
      this.noiseBurstActive = true
      this.noiseBurstSawSpeech = vadSpeech
      this.noiseBurstPeakDb = dbfs
    } else if (this.noiseBurstActive) {
      if (vadSpeech) this.noiseBurstSawSpeech = true
      if (dbfs > this.noiseBurstPeakDb) this.noiseBurstPeakDb = dbfs
      if (dbfs < burstFloor - 2.5) {
        if (!this.noiseBurstSawSpeech) {
          this.noiseBurstsRejected += 1
          this.log('noise', `Noise burst rejected at ${this.noiseBurstPeakDb.toFixed(1)} dBFS (gate held)`)
        }
        this.noiseBurstActive = false
        this.noiseBurstSawSpeech = false
        this.noiseBurstPeakDb = -90
      }
    }
  }

  private trackTurnTaking(now: number, vadSpeech: boolean): void {
    if (vadSpeech) {
      this.lastSpeechAt = now
      if (this.speechOnsetAt === null) this.speechOnsetAt = now
      const held = now - this.speechOnsetAt
      if (!this.confirmedSpeech && held >= this.params.confirmWindowMs) {
        this.confirmedSpeech = true
        this.onConfirmedSpeech(now)
      } else if (this.confirmedSpeech && this.userHasFloor && this.state !== 'BARGE_IN_CUT') {
        this.state = 'USER_SPEAKING'
      }
      return
    }

    this.speechOnsetAt = null
    this.confirmedSpeech = false

    if (this.userHasFloor) {
      if (this.state !== 'ENDPOINTING' && this.state !== 'BARGE_IN_CUT') {
        this.state = 'ENDPOINTING'
        this.log('endpoint', 'User speech ended — endpointing hangover started')
      }
      const silentFor = now - this.lastSpeechAt
      if (silentFor >= this.params.hangoverMs) {
        this.finishEndpoint(now)
      }
    }
  }

  private onConfirmedSpeech(now: number): void {
    if (this.state === 'BOT_SPEAKING' || this.botTurnActive) {
      this.executeBargeInCut(now)
      return
    }
    if (!this.userHasFloor) {
      this.userHasFloor = true
      this.state = 'USER_SPEAKING'
      this.log('user', 'Confirmed user speech — floor granted')
    }
  }

  private executeBargeInCut(confirmedAt: number): void {
    const t0 = performance.now()
    this.tts.cancel()
    this.stopWordTimer()
    this.botTurnActive = false
    this.userHasFloor = true
    this.state = 'BARGE_IN_CUT'
    this.speaking = { ...this.speaking, speaking: false }
    const cutLatency = performance.now() - t0
    this.bargeInCutLatencyMs = cutLatency
    this.bargeInsCaught += 1
    const onsetLag = t0 - confirmedAt
    this.log(
      'barge',
      `BARGE-IN CUT — speechSynthesis.cancel() in ${cutLatency.toFixed(2)} ms (confirm lag ${onsetLag.toFixed(2)} ms)`,
    )

    if (this.cutFlashTimer !== null) window.clearTimeout(this.cutFlashTimer)
    this.cutFlashTimer = window.setTimeout(() => {
      if (this.userHasFloor && this.state === 'BARGE_IN_CUT') {
        this.state = this.lastVadSpeech ? 'USER_SPEAKING' : 'ENDPOINTING'
        this.emit()
      }
    }, 220)

    const topic = getTopic(this.topicId)
    const comeback = pickLine(topic.comebacks, this.lineIndex)
    this.speakBot(comeback, 'comeback')
  }

  private finishEndpoint(now: number): void {
    const speechEndedAt = this.lastSpeechAt
    this.userHasFloor = false
    this.pendingEndpointOnset = true
    this.log('endpoint', `Hangover complete after ${(now - speechEndedAt).toFixed(1)} ms of silence`)
    this.beginBotTurn(true)
  }

  private beginBotTurn(isRebuttal: boolean): void {
    this.clearTurnTimers()
    const topic = getTopic(this.topicId)
    const line = isRebuttal
      ? pickLine(topic.rebuttals, this.lineIndex)
      : pickLine(topic.hotTakes, this.lineIndex)
    this.lineIndex += 1
    this.speakBot(line, isRebuttal ? 'rebuttal' : 'hot-take')
  }

  private speakBot(text: string, kind: 'hot-take' | 'rebuttal' | 'comeback'): void {
    this.botTurnActive = kind !== 'comeback'
    if (kind !== 'comeback') {
      this.state = 'BOT_SPEAKING'
    }
    const words = text.split(/\s+/).filter(Boolean)
    this.speaking = {
      text,
      words,
      activeWordIndex: 0,
      progress: 0,
      speaking: true,
    }
    this.log('bot', `${kind === 'comeback' ? 'Comeback' : kind === 'rebuttal' ? 'Rebuttal' : 'Hot take'}: ${text}`)

    const startedAt = performance.now()
    this.startWordTimer(words.length, startedAt)
    if (this.mode === 'demo' && kind !== 'comeback') {
      this.scheduleDemoBeats()
    }

    this.tts.speak(text, {
      onStart: () => {
        const onset = performance.now()
        if (this.pendingEndpointOnset) {
          this.endpointingLatencyMs = onset - this.lastSpeechAt
          this.pendingEndpointOnset = false
          this.log('endpoint', `Turn-taking latency ${this.endpointingLatencyMs.toFixed(2)} ms from end of user speech to bot reply onset`)
        }
        this.emit()
      },
      onWord: (charIndex) => {
        this.speaking = {
          ...this.speaking,
          activeWordIndex: wordIndexFromChar(text, charIndex),
        }
      },
      onEnd: () => {
        this.stopWordTimer()
        this.speaking = { ...this.speaking, speaking: false, progress: 1, activeWordIndex: Math.max(0, words.length - 1) }
        if (this.botTurnActive && !this.userHasFloor && this.running) {
          this.botTurnActive = false
          if (this.mode === 'demo') {
            this.timers.push(
              window.setTimeout(() => {
                if (this.running && !this.userHasFloor && !this.botTurnActive) {
                  this.beginBotTurn(true)
                }
              }, 450),
            )
          } else {
            this.state = 'IDLE'
          }
        }
        this.emit()
      },
    })
  }

  private scheduleDemoBeats(): void {
    this.clearTurnTimers()
    this.timers.push(
      window.setTimeout(() => {
        if (!this.running || this.userHasFloor) return
        this.engine?.injectCafeBurst()
        this.log('noise', 'Demo cafe noise burst injected (~broadband)')
      }, 1250),
    )
    this.timers.push(
      window.setTimeout(() => {
        if (!this.running || this.userHasFloor || !this.botTurnActive) return
        this.engine?.injectSpeechBurst(920, -14)
        this.log('user', 'Demo user barge-in burst injected (~voice-band)')
      }, 2450),
    )
  }

  private startWordTimer(wordCount: number, startedAt: number): void {
    this.stopWordTimer()
    const totalMs = Math.max(1800, wordCount * 340)
    this.wordTimer = window.setInterval(() => {
      if (!this.speaking.speaking) return
      const elapsed = performance.now() - startedAt
      const progress = Math.min(1, elapsed / totalMs)
      const activeWordIndex = Math.min(wordCount - 1, Math.floor(progress * wordCount))
      this.speaking = { ...this.speaking, progress, activeWordIndex }
      this.emit()
    }, 80)
  }

  private stopWordTimer(): void {
    if (this.wordTimer !== null) {
      window.clearInterval(this.wordTimer)
      this.wordTimer = null
    }
  }

  private log(kind: TranscriptEvent['kind'], text: string): void {
    const tMs = this.startedAt > 0 ? performance.now() - this.startedAt : 0
    this.transcript = [
      ...this.transcript.slice(-90),
      { id: this.eventId, tMs, kind, text },
    ]
    this.eventId += 1
  }

  private emit(): void {
    this.listener?.(this.buildView())
  }

  private buildView(): SessionView {
    return {
      mode: this.mode,
      state: this.state,
      topicId: this.topicId,
      params: this.params,
      telemetry: {
        vadFrameLatencyAvgMs: this.vadLatency.avg(),
        vadFrameLatencyP95Ms: this.vadLatency.p95(),
        bargeInCutLatencyMs: this.bargeInCutLatencyMs,
        endpointingLatencyMs: this.endpointingLatencyMs,
        analysisRateHz: this.rate.hz(),
        bargeInsCaught: this.bargeInsCaught,
        noiseBurstsRejected: this.noiseBurstsRejected,
        dbfs: this.lastDbfs,
        voiceBandRatio: this.lastVoiceBandRatio,
        zcr: this.lastZcr,
        vadSpeech: this.lastVadSpeech,
      },
      transcript: this.transcript,
      speaking: this.speaking,
      waveform: this.waveform,
      thresholdDb: this.params.thresholdDb,
      sttSupported: this.stt.supported,
      error: this.error,
    }
  }

  private clearTurnTimers(): void {
    for (const timer of this.timers) window.clearTimeout(timer)
    this.timers = []
  }

  private clearTimers(): void {
    this.clearTurnTimers()
    if (this.cutFlashTimer !== null) {
      window.clearTimeout(this.cutFlashTimer)
      this.cutFlashTimer = null
    }
  }
}

function copyWaveform(source: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  const copy = new Float32Array(new ArrayBuffer(source.length * 4))
  copy.set(source)
  return copy
}

function emptySpeaking(): SpeakingProgress {
  return { text: '', words: [], activeWordIndex: 0, progress: 0, speaking: false }
}

function wordIndexFromChar(text: string, charIndex: number): number {
  const slice = text.slice(0, Math.max(0, charIndex))
  return Math.max(0, slice.trim().split(/\s+/).filter(Boolean).length - (slice.endsWith(' ') ? 0 : 1))
}
