import { useEffect, useRef, useState } from 'react'
import { Header } from './components/Header.tsx'
import { LogTable } from './components/LogTable.tsx'
import { SidePanel } from './components/SidePanel.tsx'
import { Viewport } from './components/Viewport.tsx'
import { useVisionLoop } from './hooks/useVisionLoop.ts'
import { DEFAULT_THRESHOLDS, SCENARIOS } from './types.ts'
import type { Mode, Overlays, ScenarioId, Thresholds, UiSnapshot } from './types.ts'

const EMPTY_SNAPSHOT: UiSnapshot = {
  armed: false,
  fps: 0,
  latencyLive: 0,
  latencyAvg: 0,
  latencyP95: 0,
  stages: { laplacian: 0, glare: 0, sobel: 0, exposure: 0 },
  analysis: null,
  counters: { inspected: 0, passed: 0, warned: 0, rejected: 0, blocked: 0 },
  best: null,
  log: [],
  sourceLabel: 'Crisp Document (PASS)',
}

export default function App() {
  const displayRef = useRef<HTMLCanvasElement>(null)
  const bestRef = useRef<HTMLCanvasElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const objectUrl = useRef<string | null>(null)

  const [mode, setMode] = useState<Mode>('demo')
  const [scenario, setScenario] = useState<ScenarioId>('crisp')
  const [autoCycle, setAutoCycle] = useState(false)
  const [overlays, setOverlays] = useState<Overlays>({
    hud: true,
    glare: true,
    sobel: false,
    grid: false,
  })
  const [thresholds, setThresholds] = useState<Thresholds>(DEFAULT_THRESHOLDS)
  const [voice, setVoice] = useState(false)
  const [camError, setCamError] = useState<string | null>(null)
  const [hasUpload, setHasUpload] = useState(false)
  const [snapshot, setSnapshot] = useState<UiSnapshot>(EMPTY_SNAPSHOT)
  const [resetToken, setResetToken] = useState(0)
  const spoken = useRef('')

  const sourceLabel =
    mode === 'demo'
      ? (SCENARIOS.find((item) => item.id === scenario)?.label ?? 'Demo')
      : mode === 'webcam'
        ? 'Live Webcam'
        : 'Uploaded Photo'

  useVisionLoop({
    displayRef,
    bestRef,
    videoRef,
    imageRef,
    mode,
    scenario,
    thresholds,
    overlays,
    sourceLabel,
    resetToken,
    onSnapshot: setSnapshot,
  })

  useEffect(() => {
    if (mode !== 'webcam') {
      setCamError(null)
      return
    }
    let cancelled = false
    let stream: MediaStream | null = null
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamError('This browser has no camera API. Stay on Demo Mode or upload a photo.')
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        })
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          await video.play()
        }
        setCamError(null)
      } catch {
        if (!cancelled) {
          setCamError('No camera available. Demo Mode and photo upload still run the same CV pipeline.')
        }
      }
    }
    void start()
    return () => {
      cancelled = true
      stream?.getTracks().forEach((track) => track.stop())
      if (videoRef.current) videoRef.current.srcObject = null
    }
  }, [mode])

  useEffect(() => {
    if (!autoCycle || mode !== 'demo') return
    const timer = window.setInterval(() => {
      setScenario((current) => {
        const index = SCENARIOS.findIndex((item) => item.id === current)
        return SCENARIOS[(index + 1) % SCENARIOS.length].id
      })
    }, 2600)
    return () => window.clearInterval(timer)
  }, [autoCycle, mode])

  useEffect(() => {
    if (!voice) {
      window.speechSynthesis?.cancel()
      spoken.current = ''
      return
    }
    const tip = snapshot.analysis?.tip
    const verdict = snapshot.analysis?.verdict
    if (!tip || !verdict || !window.speechSynthesis) return
    const key = `${verdict}:${tip}`
    if (key === spoken.current) return
    spoken.current = key
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(tip)
    utterance.rate = 1.04
    utterance.pitch = 0.92
    window.speechSynthesis.speak(utterance)
  }, [voice, snapshot.analysis?.tip, snapshot.analysis?.verdict])

  const acceptFile = (file: File) => {
    if (!file.type.startsWith('image/')) return
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
    const url = URL.createObjectURL(file)
    objectUrl.current = url
    const image = new Image()
    image.onload = () => {
      imageRef.current = image
      setHasUpload(true)
      setMode('upload')
      setAutoCycle(false)
    }
    image.src = url
  }

  useEffect(() => {
    return () => {
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
    }
  }, [])

  return (
    <div className="shell">
      <Header
        mode={mode}
        voice={voice}
        onMode={(next) => {
          setMode(next)
          if (next !== 'demo') setAutoCycle(false)
        }}
        onVoice={setVoice}
      />

      <main className="grid min-h-0 flex-1 grid-cols-1 gap-2 px-3 py-2 lg:grid-cols-[minmax(0,1.45fr)_minmax(340px,0.82fr)]">
        <Viewport
          canvasRef={displayRef}
          videoRef={videoRef}
          mode={mode}
          scenario={scenario}
          autoCycle={autoCycle}
          overlays={overlays}
          snapshot={snapshot}
          camError={camError}
          hasUpload={hasUpload}
          onScenario={(id) => {
            setScenario(id)
            setAutoCycle(false)
          }}
          onAutoCycle={() => setAutoCycle((value) => !value)}
          onOverlay={(key) => setOverlays((current) => ({ ...current, [key]: !current[key] }))}
          onPickFile={() => fileRef.current?.click()}
          onDropFile={acceptFile}
        />
        <SidePanel
          snapshot={snapshot}
          thresholds={thresholds}
          bestRef={bestRef}
          onThresholds={setThresholds}
          onReset={() => setResetToken((value) => value + 1)}
        />
      </main>

      <div className="h-[128px] shrink-0 px-3 pb-1.5">
        <LogTable rows={snapshot.log} />
      </div>

      <footer className="flex h-7 shrink-0 items-center justify-center border-t border-slate-800/80 px-3 text-[11px] text-slate-500">
        GlareGate AI · Real-Time Edge CV Gatekeeper · Built by Hafiz-builds-ai
      </footer>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) acceptFile(file)
          event.target.value = ''
        }}
      />
    </div>
  )
}
