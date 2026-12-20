interface BrowserSpeechRecognition extends EventTarget {
  continuous: boolean
  interimResults: boolean
  lang: string
  start: () => void
  stop: () => void
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null
  onerror: ((event: Event) => void) | null
  onend: (() => void) | null
}

interface SpeechRecognitionResultEvent extends Event {
  resultIndex: number
  results: ArrayLike<{
    isFinal: boolean
    0: { transcript: string }
  }>
}

type RecognitionCtor = new () => BrowserSpeechRecognition

function getRecognitionCtor(): RecognitionCtor | null {
  const candidate = window as Window & {
    SpeechRecognition?: RecognitionCtor
    webkitSpeechRecognition?: RecognitionCtor
  }
  return candidate.SpeechRecognition ?? candidate.webkitSpeechRecognition ?? null
}

export class OptionalTranscriber {
  private recognition: BrowserSpeechRecognition | null = null
  private active = false
  private onText: ((text: string, final: boolean) => void) | null = null

  get supported(): boolean {
    return getRecognitionCtor() !== null
  }

  start(onText: (text: string, final: boolean) => void): boolean {
    const Ctor = getRecognitionCtor()
    if (!Ctor) return false
    this.stop()
    this.onText = onText
    const recognition = new Ctor()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = 'en-US'
    recognition.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i]
        if (!result) continue
        const transcript = result[0]?.transcript?.trim()
        if (transcript) this.onText?.(transcript, result.isFinal)
      }
    }
    recognition.onerror = () => {
      // Optional path: keep the rest of the app running.
    }
    recognition.onend = () => {
      if (this.active) {
        try {
          recognition.start()
        } catch {
          this.active = false
        }
      }
    }
    this.recognition = recognition
    this.active = true
    try {
      recognition.start()
      return true
    } catch {
      this.active = false
      return false
    }
  }

  stop(): void {
    this.active = false
    if (this.recognition) {
      this.recognition.onend = null
      try {
        this.recognition.stop()
      } catch {
        // ignore
      }
      this.recognition = null
    }
  }
}
