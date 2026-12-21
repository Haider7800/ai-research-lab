import type { DragEvent, RefObject } from 'react'
import { SCENARIOS } from '../types.ts'
import type { Mode, Overlays, ScenarioId, UiSnapshot } from '../types.ts'

interface ViewportProps {
  canvasRef: RefObject<HTMLCanvasElement | null>
  videoRef: RefObject<HTMLVideoElement | null>
  mode: Mode
  scenario: ScenarioId
  autoCycle: boolean
  overlays: Overlays
  snapshot: UiSnapshot
  camError: string | null
  hasUpload: boolean
  onScenario: (id: ScenarioId) => void
  onAutoCycle: () => void
  onOverlay: (key: keyof Overlays) => void
  onPickFile: () => void
  onDropFile: (file: File) => void
}

const OVERLAYS: { key: keyof Overlays; label: string }[] = [
  { key: 'hud', label: 'Gate HUD' },
  { key: 'glare', label: 'Glare Heatmap' },
  { key: 'sobel', label: 'Sobel Edges' },
  { key: 'grid', label: 'Framing Grid' },
]

export function Viewport({
  canvasRef,
  videoRef,
  mode,
  scenario,
  autoCycle,
  overlays,
  snapshot,
  camError,
  hasUpload,
  onScenario,
  onAutoCycle,
  onOverlay,
  onPickFile,
  onDropFile,
}: ViewportProps) {
  const analysis = snapshot.analysis
  const verdict = analysis?.verdict

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    const file = event.dataTransfer.files[0]
    if (file) onDropFile(file)
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-col gap-2">
      <div
        className="relative min-h-0 flex-1 overflow-hidden rounded-2xl border border-slate-700/80 bg-[#070b14]"
        onDragOver={(event) => event.preventDefault()}
        onDrop={onDrop}
      >
        <canvas
          ref={canvasRef}
          className="view-canvas absolute inset-0"
          width={1280}
          height={720}
          aria-label="Live inspection viewport"
        />
        <video ref={videoRef} className="hidden" playsInline muted autoPlay />

        <span className="pointer-events-none absolute left-3 top-3 h-5 w-5 border-l-2 border-t-2 border-cyan-300/70" />
        <span className="pointer-events-none absolute right-3 top-3 h-5 w-5 border-r-2 border-t-2 border-cyan-300/70" />
        <span className="pointer-events-none absolute bottom-3 left-3 h-5 w-5 border-b-2 border-l-2 border-cyan-300/70" />
        <span className="pointer-events-none absolute bottom-3 right-3 h-5 w-5 border-b-2 border-r-2 border-cyan-300/70" />

        {overlays.hud ? (
          <div className="pointer-events-none absolute bottom-4 left-4 rounded-lg border border-white/10 bg-[#090d16]/80 px-3 py-2 backdrop-blur-sm">
            <div className="mb-1 flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span className="num text-[10px] tracking-[0.16em] text-slate-300">LIVE · 384×216</span>
            </div>
            <HudLine label="SHARP" value={analysis ? analysis.sharpness.toFixed(0) : '—'} status={analysis?.gates.sharpness} />
            <HudLine label="GLARE" value={analysis ? `${analysis.glarePct.toFixed(1)}%` : '—'} status={analysis?.gates.glare} />
            <HudLine label="SKEW" value={analysis ? `${analysis.skewDeg.toFixed(1)}°` : '—'} status={analysis?.gates.skew} />
            <HudLine label="EXPO" value={analysis ? analysis.meanLuma.toFixed(0) : '—'} status={analysis?.gates.exposure} />
          </div>
        ) : null}

        <div className="pointer-events-none absolute right-4 top-4 flex items-center gap-2">
          <span className="num rounded-md border border-white/10 bg-[#090d16]/75 px-2 py-1 text-[11px] text-slate-200">
            {snapshot.armed ? `${snapshot.fps.toFixed(0)} fps` : 'arming'}
          </span>
          {verdict ? (
            <span className={`rounded-md px-2 py-1 text-[11px] font-semibold badge-${verdict}`}>{verdict}</span>
          ) : null}
        </div>

        <div className="pointer-events-none absolute left-4 top-4 max-w-[60%] truncate rounded-md border border-white/10 bg-[#090d16]/70 px-2 py-1 text-[11px] text-slate-200">
          <span data-testid="scenario-label">{snapshot.sourceLabel}</span>
        </div>

        {mode === 'webcam' && camError ? (
          <div
            data-testid="cam-error"
            className="absolute inset-x-8 top-1/2 -translate-y-1/2 rounded-xl border border-amber-400/30 bg-[#090d16]/90 p-4 text-center text-sm text-amber-100"
          >
            {camError}
          </div>
        ) : null}

        {mode === 'upload' && !hasUpload ? (
          <div className="absolute inset-x-10 top-1/2 -translate-y-1/2 rounded-xl border border-dashed border-slate-500 bg-[#090d16]/85 p-5 text-center">
            <p className="text-sm text-slate-200">Drop an image here, or choose a file.</p>
            <button
              type="button"
              onClick={onPickFile}
              className="mt-3 rounded-md bg-slate-100 px-3 py-1.5 text-[12px] font-medium text-slate-950"
            >
              Choose photo
            </button>
          </div>
        ) : null}
      </div>

      {mode === 'demo' ? (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {SCENARIOS.map((item) => {
            const active = scenario === item.id
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`scenario-${item.id}`}
                onClick={() => onScenario(item.id)}
                className={`rounded-md border px-2 py-1 text-[11px] ${
                  active
                    ? 'border-cyan-300/60 bg-cyan-300/10 text-cyan-100'
                    : 'border-slate-700 text-slate-300 hover:border-slate-500'
                }`}
              >
                {item.label}
              </button>
            )
          })}
          <button
            type="button"
            data-testid="auto-cycle"
            aria-pressed={autoCycle}
            onClick={onAutoCycle}
            className={`rounded-md border px-2 py-1 text-[11px] ${
              autoCycle
                ? 'border-amber-300/60 bg-amber-300/10 text-amber-100'
                : 'border-slate-700 text-slate-300'
            }`}
          >
            Auto-Cycle Benchmark
          </button>
        </div>
      ) : null}

      {mode === 'upload' ? (
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onPickFile}
            className="rounded-md border border-slate-600 px-2.5 py-1 text-[11px] text-slate-200"
          >
            Choose photo
          </button>
          <span className="text-[11px] text-slate-400">Drag and drop works on the viewport.</span>
        </div>
      ) : null}

      <div className="flex shrink-0 flex-wrap gap-1.5">
        {OVERLAYS.map((item) => {
          const on = overlays[item.key]
          return (
            <button
              key={item.key}
              type="button"
              data-testid={`overlay-${item.key}`}
              aria-pressed={on}
              onClick={() => onOverlay(item.key)}
              className={`rounded-md border px-2 py-1 text-[11px] ${
                on ? 'border-emerald-400/50 bg-emerald-400/10 text-emerald-100' : 'border-slate-700 text-slate-400'
              }`}
            >
              {item.label}
            </button>
          )
        })}
      </div>
    </section>
  )
}

function HudLine({
  label,
  value,
  status,
}: {
  label: string
  value: string
  status?: 'pass' | 'warn' | 'fail'
}) {
  const tone = status === 'fail' ? 'fail' : status === 'warn' ? 'warn' : 'pass'
  return (
    <div className="flex items-center justify-between gap-6">
      <span className="num text-[10px] text-slate-400">{label}</span>
      <span className={`num text-[11px] ${status ? tone : 'text-slate-500'}`}>{value}</span>
    </div>
  )
}
