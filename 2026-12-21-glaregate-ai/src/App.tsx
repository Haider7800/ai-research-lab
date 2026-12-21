import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { CYCLE_MS, DEFAULT_THRESHOLDS, DEMO_MODES, UI_INTERVAL_MS } from './lib/constants'
import { createRuntime, resetRuntimeStats, step, type Runtime, type StepResult } from './lib/engine'
import { formatClock } from './lib/format'
import type { DemoMode, GateEvent, Source, Thresholds } from './lib/types'
import { FooterDeck, FrameStage, Header, ModeBar, SidePanel, type Hud } from './ui'

const INITIAL_HUD: Hud = {
  decision: 'IDLE',
  reason: 'Starting pixel gate…',
  cause: null,
  sharpness: null,
  glarePct: null,
  darkClipPct: null,
  brightClipPct: null,
  meanY: null,
  fps: 0,
  latency: 0,
  avg: 0,
  p95: 0,
  frames: 0,
  blocked: 0,
  saved: 0,
  clock: '',
}

function cameraMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') {
      return 'Camera permission was blocked. Allow it and try again, or use 1-Click Demo.'
    }
    if (error.name === 'NotFoundError') return 'No camera was found. Use 1-Click Demo to run the gate.'
    return error.message || 'Camera unavailable.'
  }
  if (error instanceof Error && error.message) return error.message
  return 'Camera unavailable.'
}

function toHud(result: StepResult): Hud {
  const metrics = result.metrics
  return {
    decision: result.decision,
    reason: result.reason,
    cause: result.cause,
    sharpness: metrics ? metrics.sharpness : null,
    glarePct: metrics ? metrics.glarePct : null,
    darkClipPct: metrics ? metrics.darkClipPct : null,
    brightClipPct: metrics ? metrics.brightClipPct : null,
    meanY: metrics ? metrics.meanY : null,
    fps: result.fps,
    latency: result.latency,
    avg: result.avg,
    p95: result.p95,
    frames: result.frames,
    blocked: result.blocked,
    saved: result.saved,
    clock: formatClock(),
  }
}

export default function App() {
  const [source, setSource] = useState<Source>('demo')
  const [demoMode, setDemoMode] = useState<DemoMode>('clean')
  const [cycling, setCycling] = useState(false)
  const [overlayOn, setOverlayOn] = useState(true)
  const [thresholds, setThresholds] = useState<Thresholds>(DEFAULT_THRESHOLDS)
  const [hud, setHud] = useState<Hud>(INITIAL_HUD)
  const [events, setEvents] = useState<GateEvent[]>([])
  const [camState, setCamState] = useState<'off' | 'pending' | 'live' | 'error'>('off')
  const [camError, setCamError] = useState<string | null>(null)
  const [uploadName, setUploadName] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)

  const viewRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const histRef = useRef<HTMLCanvasElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const uploadRef = useRef<HTMLImageElement | null>(null)
  const runtimeRef = useRef<Runtime | null>(null)

  const sourceRef = useRef(source)
  const modeRef = useRef(demoMode)
  const thresholdsRef = useRef(thresholds)
  const overlayOnRef = useRef(overlayOn)
  const decisionRef = useRef(hud.decision)
  const lastUi = useRef(0)
  sourceRef.current = source
  modeRef.current = demoMode
  thresholdsRef.current = thresholds
  overlayOnRef.current = overlayOn

  useEffect(() => {
    const view = viewRef.current
    const overlay = overlayRef.current
    const hist = histRef.current
    if (!view || !overlay || !hist) return

    let raf = 0
    let cancelled = false
    let rt: Runtime | null = null

    const tick = (now: number) => {
      if (cancelled || !rt) return
      raf = requestAnimationFrame(tick)
      const result = step(rt, {
        source: sourceRef.current,
        mode: modeRef.current,
        thresholds: thresholdsRef.current,
        overlayOn: overlayOnRef.current,
        video: videoRef.current,
        upload: uploadRef.current,
        now,
      })
      if (cancelled) return
      if (result.event) {
        const event = result.event
        setEvents((prev) => [event, ...prev].slice(0, 40))
      }
      const decisionChanged = result.decision !== decisionRef.current
      if (decisionChanged || performance.now() - lastUi.current >= UI_INTERVAL_MS) {
        decisionRef.current = result.decision
        lastUi.current = performance.now()
        setHud(toHud(result))
      }
    }

    const start = async () => {
      await Promise.race([
        Promise.all([
          document.fonts.load('700 32px "IBM Plex Sans"'),
          document.fonts.load('600 16px "IBM Plex Sans"'),
          document.fonts.load('500 13px "IBM Plex Mono"'),
          document.fonts.ready,
        ]),
        new Promise((resolve) => window.setTimeout(resolve, 1500)),
      ])
      if (cancelled) return
      rt = createRuntime(view, overlay, hist)
      runtimeRef.current = rt
      raf = requestAnimationFrame(tick)
    }

    void start()
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      if (runtimeRef.current === rt) runtimeRef.current = null
    }
  }, [])

  useEffect(() => {
    if (source !== 'webcam') {
      setCamState('off')
      setCamError(null)
      return
    }
    const video = videoRef.current
    if (!video) return
    let stream: MediaStream | null = null
    let stopped = false
    setCamState('pending')
    setCamError(null)

    const run = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('This browser has no camera API. Use 1-Click Demo.')
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        })
        if (stopped) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        video.srcObject = stream
        await video.play()
        if (!stopped) setCamState('live')
      } catch (error) {
        if (stopped) return
        setCamState('error')
        setCamError(cameraMessage(error))
      }
    }

    void run()
    return () => {
      stopped = true
      stream?.getTracks().forEach((track) => track.stop())
      video.srcObject = null
    }
  }, [source])

  useEffect(() => {
    if (!cycling || source !== 'demo') return
    const order: DemoMode[] = ['clean', 'blur', 'glare', 'dark']
    const id = window.setInterval(() => {
      setDemoMode((current) => {
        const index = order.indexOf(current)
        return order[(index + 1) % order.length] ?? 'clean'
      })
    }, CYCLE_MS)
    return () => window.clearInterval(id)
  }, [cycling, source])

  const chooseSource = (next: Source) => {
    if (next === 'upload') {
      if (uploadRef.current) setSource('upload')
      setCycling(false)
      fileRef.current?.click()
      return
    }
    setSource(next)
    if (next !== 'demo') setCycling(false)
  }

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null
    event.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setUploadError('Choose a PNG, JPEG, WebP, or GIF.')
      return
    }
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      uploadRef.current = image
      setUploadName(file.name)
      setUploadError(null)
      setCycling(false)
      setSource('upload')
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      setUploadError('That file could not be decoded as an image.')
    }
    image.src = url
  }

  const modeMeta = DEMO_MODES.find((item) => item.id === demoMode) ?? DEMO_MODES[0]
  const modeChip =
    source === 'demo' ? (modeMeta?.chip ?? 'DEMO') : source === 'webcam' ? 'LIVE' : (uploadName ?? 'STILL')
  const camMessage =
    source === 'webcam' && camState === 'pending'
      ? 'Requesting the camera…'
      : source === 'webcam' && camState === 'error'
        ? camError
        : null

  return (
    <div
      id="gate-root"
      className="min-h-dvh bg-[#0a0f1c] text-slate-100 lg:flex lg:h-dvh lg:flex-col lg:overflow-hidden"
      data-decision={hud.decision}
      data-sharpness={hud.sharpness ?? ''}
      data-glare={hud.glarePct ?? ''}
      data-dark={hud.darkClipPct ?? ''}
      data-bright={hud.brightClipPct ?? ''}
      data-mean={hud.meanY ?? ''}
      data-latency={hud.latency}
      data-frames={hud.frames}
      data-blocked={hud.blocked}
      data-saved={hud.saved}
      data-mode={source === 'demo' ? demoMode : source}
    >
      <Header
        source={source}
        overlayOn={overlayOn}
        onSource={chooseSource}
        onToggleOverlay={() => setOverlayOn((value) => !value)}
      />
      <input
        ref={fileRef}
        data-testid="file-input"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="sr-only"
        aria-label="Upload an image to inspect"
        onChange={onFile}
      />
      <video ref={videoRef} className="hidden" playsInline muted />
      <main className="grid gap-3 px-3 py-3 sm:px-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1.35fr)_minmax(300px,0.78fr)] lg:py-3">
        <section className="flex min-h-0 flex-col justify-start lg:justify-center">
          <div className="mx-auto w-full max-w-[746px]">
            <FrameStage
              viewRef={viewRef}
              overlayRef={overlayRef}
              hud={hud}
              source={source}
              modeChip={modeChip}
              showScan={source === 'demo' || (source === 'webcam' && camState === 'live')}
              camMessage={camMessage}
              onUseDemo={() => {
                setCycling(false)
                setSource('demo')
              }}
            />
            <ModeBar
              mode={demoMode}
              cycling={cycling && source === 'demo'}
              demoActive={source === 'demo'}
              onMode={(mode) => {
                setSource('demo')
                setCycling(false)
                setDemoMode(mode)
                setUploadError(null)
              }}
              onCycle={() => {
                setSource('demo')
                setCycling((value) => !value)
              }}
            />
            {uploadError ? <p className="mt-2 text-xs text-[#ffb4a8]">{uploadError}</p> : null}
          </div>
        </section>
        <aside className="min-h-0 lg:h-full lg:overflow-y-auto">
          <SidePanel
            hud={hud}
            thresholds={thresholds}
            histRef={histRef}
            onThreshold={(key, value) => setThresholds((current) => ({ ...current, [key]: value }))}
            onResetThresholds={() => setThresholds(DEFAULT_THRESHOLDS)}
          />
        </aside>
      </main>
      <FooterDeck
        hud={hud}
        events={events}
        onReset={() => {
          const rt = runtimeRef.current
          if (rt) resetRuntimeStats(rt)
          decisionRef.current = 'IDLE'
          setEvents([])
          setHud((prev) => ({
            ...prev,
            frames: 0,
            blocked: 0,
            saved: 0,
            latency: 0,
            avg: 0,
            p95: 0,
          }))
        }}
      />
    </div>
  )
}
