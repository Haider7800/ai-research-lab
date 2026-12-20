export interface SpeakHandlers {
  onStart?: () => void
  onEnd?: () => void
  onWord?: (charIndex: number) => void
}

export class SpeechEngine {
  private fallbackTimer: number | null = null
  private startWatchdog: number | null = null
  private started = false
  private generation = 0

  get available(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window
  }

  speak(text: string, handlers: SpeakHandlers = {}): void {
    this.cancelInternal(false)
    const generation = ++this.generation
    this.started = false
    const estimatedMs = estimateSpeechMs(text)
    const spokenAt = performance.now()

    const finish = () => {
      if (generation !== this.generation) return
      this.clearTimers()
      handlers.onEnd?.()
    }

    const start = () => {
      if (generation !== this.generation || this.started) return
      this.started = true
      if (this.startWatchdog !== null) {
        window.clearTimeout(this.startWatchdog)
        this.startWatchdog = null
      }
      handlers.onStart?.()
    }

    if (!this.available) {
      start()
      this.fallbackTimer = window.setTimeout(finish, estimatedMs)
      return
    }

    const utterance = new SpeechSynthesisUtterance(text)
    utterance.rate = 1.02
    utterance.pitch = 1
    utterance.volume = 1
    const voice = pickEnglishVoice()
    if (voice) utterance.voice = voice

    utterance.onstart = () => start()
    utterance.onboundary = (event) => {
      if (generation !== this.generation) return
      if (event.name === 'word' || event.charIndex >= 0) {
        handlers.onWord?.(event.charIndex)
      }
    }
    utterance.onend = () => {
      if (generation !== this.generation) return
      const elapsed = performance.now() - spokenAt
      if (elapsed < 600) {
        start()
        this.fallbackTimer = window.setTimeout(finish, Math.max(400, estimatedMs - elapsed))
        return
      }
      finish()
    }
    utterance.onerror = () => {
      if (generation !== this.generation) return
      start()
      const elapsed = performance.now() - spokenAt
      this.fallbackTimer = window.setTimeout(finish, Math.max(400, estimatedMs - elapsed))
    }

    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(utterance)

    this.startWatchdog = window.setTimeout(() => {
      if (generation !== this.generation || this.started) return
      start()
      this.fallbackTimer = window.setTimeout(finish, estimatedMs)
    }, 280)
  }

  cancel(): void {
    this.cancelInternal(true)
  }

  private cancelInternal(callNative: boolean): void {
    this.generation += 1
    this.clearTimers()
    if (callNative && this.available) {
      window.speechSynthesis.cancel()
    }
  }

  private clearTimers(): void {
    if (this.fallbackTimer !== null) {
      window.clearTimeout(this.fallbackTimer)
      this.fallbackTimer = null
    }
    if (this.startWatchdog !== null) {
      window.clearTimeout(this.startWatchdog)
      this.startWatchdog = null
    }
  }
}

export function estimateSpeechMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length
  return Math.max(2200, words * 340)
}

function pickEnglishVoice(): SpeechSynthesisVoice | null {
  if (!('speechSynthesis' in window)) return null
  const voices = window.speechSynthesis.getVoices()
  return (
    voices.find((voice) => voice.lang.startsWith('en') && /google|samantha|natural|neural/i.test(voice.name)) ??
    voices.find((voice) => voice.lang.startsWith('en')) ??
    voices[0] ??
    null
  )
}
