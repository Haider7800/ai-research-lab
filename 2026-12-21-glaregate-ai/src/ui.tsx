import type { RefObject } from 'react'
import { DEMO_MODES } from './lib/constants'
import { formatCount, formatMs, formatPct, formatSharpness } from './lib/format'
import { percentBand, sharpnessBand } from './lib/gate'
import type { Band, Decision, DemoMode, GateEvent, MetricKey, Source, Thresholds } from './lib/types'

export type Hud = {
  decision: Decision | 'IDLE'
  reason: string
  cause: MetricKey | null
  sharpness: number | null
  glarePct: number | null
  darkClipPct: number | null
  brightClipPct: number | null
  meanY: number | null
  fps: number
  latency: number
  avg: number
  p95: number
  frames: number
  blocked: number
  saved: number
  clock: string
}

const DECISION_COLOR: Record<Decision | 'IDLE', string> = {
  PASS: '#34d399',
  WARN: '#fbbf24',
  REJECT: '#ff6b6b',
  IDLE: '#94a3b8',
}

const FRAME_BORDER: Record<Decision | 'IDLE', string> = {
  PASS: 'border-emerald-400',
  WARN: 'border-amber-300',
  REJECT: 'border-[#ff6b6b]',
  IDLE: 'border-slate-700',
}

function bandText(band: Band | 'idle'): string {
  if (band === 'bad') return 'text-[#ff6b6b]'
  if (band === 'warn') return 'text-amber-300'
  if (band === 'ok') return 'text-emerald-300'
  return 'text-slate-200'
}

function bandBorder(band: Band | 'idle'): string {
  if (band === 'bad') return 'border-[#ff6b6b]/55'
  if (band === 'warn') return 'border-amber-300/45'
  return 'border-white/10'
}

function barFill(band: Band | 'idle'): string {
  if (band === 'bad') return 'bg-[#ff6b6b]'
  if (band === 'warn') return 'bg-amber-300'
  if (band === 'ok') return 'bg-emerald-400'
  return 'bg-slate-600'
}

function clampBar(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, value))
}

function forwardCopy(decision: Decision | 'IDLE'): string {
  if (decision === 'PASS') return 'Forward to VLM / OCR / YOLO'
  if (decision === 'WARN') return 'Borderline · still forwarded'
  if (decision === 'REJECT') return 'Blocked before inference'
  return 'Arming the pixel gate'
}

function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <circle cx="16" cy="16" r="13.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="16" cy="16" r="4.5" fill="none" stroke="#ff8f7a" strokeWidth="1.5" />
      <path
        d="M16 2.5v5.2M16 24.3v5.2M2.5 16h5.2M24.3 16h5.2"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

function sourceButtonClass(active: boolean): string {
  return active
    ? 'bg-emerald-400/15 text-emerald-200 ring-1 ring-emerald-400/50'
    : 'text-slate-300 ring-1 ring-white/10 hover:bg-white/5'
}

export function Header({
  source,
  overlayOn,
  onSource,
  onToggleOverlay,
}: {
  source: Source
  overlayOn: boolean
  onSource: (source: Source) => void
  onToggleOverlay: () => void
}) {
  return (
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/5 px-3 py-3 sm:px-4">
      <div className="flex min-w-0 items-center gap-3">
        <Mark className="h-9 w-9 shrink-0 text-emerald-300" />
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight text-white">
            GlareGate <span className="text-emerald-300">AI</span>
          </h1>
          <p className="truncate text-xs text-slate-400">
            Stops blur, glare, and bad exposure before VLM / OCR / YOLO.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-full bg-black/30 p-1" role="group" aria-label="Frame source">
          <button
            type="button"
            data-testid="source-demo"
            aria-pressed={source === 'demo'}
            className={`rounded-full px-3 py-1.5 text-xs font-medium ${sourceButtonClass(source === 'demo')}`}
            onClick={() => onSource('demo')}
          >
            1-Click Demo
          </button>
          <button
            type="button"
            data-testid="source-webcam"
            aria-pressed={source === 'webcam'}
            className={`rounded-full px-3 py-1.5 text-xs font-medium ${sourceButtonClass(source === 'webcam')}`}
            onClick={() => onSource('webcam')}
          >
            Live Webcam
          </button>
          <button
            type="button"
            data-testid="source-upload"
            aria-pressed={source === 'upload'}
            className={`rounded-full px-3 py-1.5 text-xs font-medium ${sourceButtonClass(source === 'upload')}`}
            onClick={() => onSource('upload')}
          >
            Upload Image
          </button>
        </div>
        <button
          type="button"
          data-testid="toggle-overlay"
          aria-pressed={overlayOn}
          className={`rounded-full px-3 py-1.5 text-xs font-medium ${sourceButtonClass(overlayOn)}`}
          onClick={onToggleOverlay}
        >
          {overlayOn ? 'Mask on' : 'Mask off'}
        </button>
      </div>
    </header>
  )
}

export function FrameStage({
  viewRef,
  overlayRef,
  hud,
  source,
  modeChip,
  showScan,
  camMessage,
  onUseDemo,
}: {
  viewRef: RefObject<HTMLCanvasElement | null>
  overlayRef: RefObject<HTMLCanvasElement | null>
  hud: Hud
  source: Source
  modeChip: string
  showScan: boolean
  camMessage: string | null
  onUseDemo: () => void
}) {
  const color = DECISION_COLOR[hud.decision]
  const sourceLabel = source === 'demo' ? 'DEMO FEED' : source === 'webcam' ? 'WEBCAM' : 'UPLOAD'
  return (
    <div
      data-testid="viewport"
      className={`relative aspect-video w-full overflow-hidden rounded-xl border-2 bg-[#070b14] ${FRAME_BORDER[hud.decision]}`}
    >
      <canvas
        ref={viewRef}
        className="absolute inset-0 h-full w-full"
        role="img"
        aria-label={`${sourceLabel} frame. Gate ${hud.decision}. ${hud.reason}`}
      />
      <canvas
        ref={overlayRef}
        data-testid="overlay-canvas"
        className="pointer-events-none absolute inset-0 h-full w-full"
        aria-hidden="true"
      />
      {showScan ? <div className="scanline" /> : null}
      <span className="pointer-events-none absolute left-2 top-2 h-5 w-5 border-l-2 border-t-2" style={{ borderColor: color }} />
      <span className="pointer-events-none absolute right-2 top-2 h-5 w-5 border-r-2 border-t-2" style={{ borderColor: color }} />
      <span className="pointer-events-none absolute bottom-2 left-2 h-5 w-5 border-b-2 border-l-2" style={{ borderColor: color }} />
      <span className="pointer-events-none absolute bottom-2 right-2 h-5 w-5 border-b-2 border-r-2" style={{ borderColor: color }} />
      <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2">
        <span className="rounded-full bg-[#0a0f1c]/80 px-2 py-1 font-mono text-[10px] tracking-wider text-slate-200 ring-1 ring-white/10">
          {sourceLabel}
          {hud.clock ? ` · ${hud.clock}` : ''}
        </span>
      </div>
      <div className="pointer-events-none absolute right-3 top-3">
        <span
          data-testid="demo-mode"
          className="rounded-full bg-[#0a0f1c]/80 px-2 py-1 font-mono text-[10px] tracking-wider ring-1 ring-white/10"
          style={{ color }}
        >
          {modeChip}
        </span>
      </div>
      {camMessage ? (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0a0f1c]/80 p-6 text-center">
          <div className="max-w-sm">
            <p className="text-sm text-slate-200">{camMessage}</p>
            <button
              type="button"
              className="mt-3 rounded-full bg-emerald-400/15 px-3 py-1.5 text-xs font-medium text-emerald-200 ring-1 ring-emerald-400/40"
              onClick={onUseDemo}
            >
              Use 1-Click Demo
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function modeClass(active: boolean, tone: 'emerald' | 'sky' | 'amber' | 'slate' | 'coral'): string {
  if (!active) return 'bg-black/30 text-slate-300 ring-1 ring-white/10 hover:bg-white/5'
  if (tone === 'emerald') return 'bg-emerald-400/15 text-emerald-200 ring-1 ring-emerald-400/50'
  if (tone === 'sky') return 'bg-sky-400/15 text-sky-200 ring-1 ring-sky-400/50'
  if (tone === 'amber') return 'bg-amber-400/15 text-amber-200 ring-1 ring-amber-300/50'
  if (tone === 'coral') return 'bg-[#ff6b6b]/15 text-[#ffb4a8] ring-1 ring-[#ff6b6b]/50'
  return 'bg-slate-400/15 text-slate-100 ring-1 ring-slate-300/40'
}

const MODE_TONE: Record<DemoMode, 'emerald' | 'sky' | 'amber' | 'slate'> = {
  clean: 'emerald',
  blur: 'sky',
  glare: 'amber',
  dark: 'slate',
}

export function ModeBar({
  mode,
  cycling,
  demoActive,
  onMode,
  onCycle,
}: {
  mode: DemoMode
  cycling: boolean
  demoActive: boolean
  onMode: (mode: DemoMode) => void
  onCycle: () => void
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {DEMO_MODES.map((item) => (
        <button
          key={item.id}
          type="button"
          data-testid={`mode-${item.id}`}
          title={item.hint}
          aria-pressed={demoActive && mode === item.id && !cycling}
          className={`rounded-full px-2.5 py-1.5 text-[11px] font-medium ${modeClass(demoActive && mode === item.id, MODE_TONE[item.id])}`}
          onClick={() => onMode(item.id)}
        >
          {item.label}
        </button>
      ))}
      <button
        type="button"
        data-testid="mode-cycle"
        aria-pressed={cycling}
        className={`rounded-full px-2.5 py-1.5 text-[11px] font-medium ${modeClass(cycling, 'coral')}`}
        onClick={onCycle}
      >
        {cycling ? 'Auto-Cycle Stress Test · On' : 'Auto-Cycle Stress Test'}
      </button>
      <span className="ml-auto hidden items-center gap-2 text-[10px] text-slate-500 sm:flex">
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-cyan-300" /> edges
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-[#ff6b6b]" /> glare
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-amber-300" /> soft
        </span>
      </span>
    </div>
  )
}

function MetricTile({
  label,
  value,
  hint,
  band,
  bar,
  testId,
}: {
  label: string
  value: string
  hint: string
  band: Band | 'idle'
  bar: number
  testId: string
}) {
  return (
      <div className={`rounded-lg border bg-black/25 px-2 py-1.5 ${bandBorder(band)}`}>
      <div className="text-[10px] uppercase tracking-[0.14em] text-slate-400">{label}</div>
      <div data-testid={testId} className={`mt-0.5 font-mono text-base leading-none ${bandText(band)}`}>
        {value}
      </div>
      <div className="mt-0.5 text-[10px] text-slate-500">{hint}</div>
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
        <div className={`h-full rounded-full ${barFill(band)}`} style={{ width: `${clampBar(bar)}%` }} />
      </div>
    </div>
  )
}

export function SidePanel({
  hud,
  thresholds,
  histRef,
  onThreshold,
  onResetThresholds,
}: {
  hud: Hud
  thresholds: Thresholds
  histRef: RefObject<HTMLCanvasElement | null>
  onThreshold: (key: keyof Thresholds, value: number) => void
  onResetThresholds: () => void
}) {
  const color = DECISION_COLOR[hud.decision]
  const sharpBand = hud.sharpness === null ? 'idle' : sharpnessBand(hud.sharpness, thresholds.minSharpness)
  const glareBand = hud.glarePct === null ? 'idle' : percentBand(hud.glarePct, thresholds.maxGlarePct)
  const darkBand = hud.darkClipPct === null ? 'idle' : percentBand(hud.darkClipPct, thresholds.maxDarkClipPct)
  const brightBand = hud.brightClipPct === null ? 'idle' : percentBand(hud.brightClipPct, thresholds.maxBrightClipPct)
  const label = hud.decision === 'IDLE' ? 'STANDBY' : hud.decision

  return (
    <section className="flex min-h-full flex-col rounded-xl border border-white/10 bg-[#101828] p-2.5 shadow-[0_16px_40px_rgba(0,0,0,0.28)]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[10px] uppercase tracking-[0.16em] text-slate-400">Gate decision</div>
          <div
            data-testid="gate-badge"
            className={`mt-1 inline-flex items-center gap-2 rounded-full px-3 py-0.5 font-mono text-xl font-semibold tracking-wide ${hud.decision === 'REJECT' ? 'pulse-reject' : ''}`}
            style={{ color, background: `${color}22` }}
          >
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
            {label}
          </div>
        </div>
        <p className="max-w-[11rem] text-right text-[11px] leading-snug text-slate-400">{forwardCopy(hud.decision)}</p>
      </div>
      <p data-testid="gate-reason" className="mt-1.5 text-sm leading-snug" style={{ color }}>
        {hud.reason}
      </p>

      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <MetricTile
          label="Sharpness"
          testId="sharpness"
          value={hud.sharpness === null ? '—' : formatSharpness(hud.sharpness)}
          hint={`floor ${formatSharpness(thresholds.minSharpness)} · Laplacian σ²`}
          band={sharpBand}
          bar={hud.sharpness === null ? 0 : (hud.sharpness / (thresholds.minSharpness * 2)) * 100}
        />
        <MetricTile
          label="Specular glare"
          testId="glare"
          value={hud.glarePct === null ? '—' : formatPct(hud.glarePct)}
          hint={`max ${formatPct(thresholds.maxGlarePct)}`}
          band={glareBand}
          bar={hud.glarePct === null ? 0 : (hud.glarePct / (thresholds.maxGlarePct * 1.5)) * 100}
        />
        <MetricTile
          label="Dark clip"
          testId="dark-clip"
          value={hud.darkClipPct === null ? '—' : formatPct(hud.darkClipPct)}
          hint={`max ${formatPct(thresholds.maxDarkClipPct)} · Y≤8`}
          band={darkBand}
          bar={hud.darkClipPct === null ? 0 : (hud.darkClipPct / (thresholds.maxDarkClipPct * 1.5)) * 100}
        />
        <MetricTile
          label="Bright clip"
          testId="bright-clip"
          value={hud.brightClipPct === null ? '—' : formatPct(hud.brightClipPct)}
          hint={`max ${formatPct(thresholds.maxBrightClipPct)} · Y≥250`}
          band={brightBand}
          bar={hud.brightClipPct === null ? 0 : (hud.brightClipPct / (thresholds.maxBrightClipPct * 1.5)) * 100}
        />
      </div>

      <div className="mt-2">
        <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-[0.14em] text-slate-400">
          <span>Luminance histogram</span>
          <span className="font-mono normal-case tracking-normal text-slate-500">
            32 bins{hud.meanY === null ? '' : ` · mean ${hud.meanY.toFixed(0)}`}
          </span>
        </div>
        <canvas ref={histRef} data-testid="histogram" className="h-11 w-full rounded-md" />
        <div className="mt-1 flex justify-between text-[10px] text-slate-500">
          <span>dark clip</span>
          <span>bright clip</span>
        </div>
      </div>

      <div className="mt-2 pb-1">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-[10px] uppercase tracking-[0.14em] text-slate-400">Thresholds</h2>
          <button
            type="button"
            data-testid="reset-thresholds"
            className="text-[11px] text-slate-400 underline-offset-2 hover:text-slate-200 hover:underline"
            onClick={onResetThresholds}
          >
            Reset
          </button>
        </div>
        <div className="grid grid-cols-1 gap-x-3 gap-y-1.5 sm:grid-cols-2">
          <Slider
            label="Sharpness floor"
            testId="slider-sharpness"
            min={20}
            max={6000}
            step={10}
            value={thresholds.minSharpness}
            display={formatSharpness(thresholds.minSharpness)}
            onChange={(value) => onThreshold('minSharpness', value)}
          />
          <Slider
            label="Max glare"
            testId="slider-glare"
            min={0.5}
            max={40}
            step={0.1}
            value={thresholds.maxGlarePct}
            display={formatPct(thresholds.maxGlarePct)}
            onChange={(value) => onThreshold('maxGlarePct', value)}
          />
          <Slider
            label="Max dark clip"
            testId="slider-dark"
            min={1}
            max={80}
            step={0.5}
            value={thresholds.maxDarkClipPct}
            display={formatPct(thresholds.maxDarkClipPct)}
            onChange={(value) => onThreshold('maxDarkClipPct', value)}
          />
          <Slider
            label="Max bright clip"
            testId="slider-bright"
            min={1}
            max={60}
            step={0.5}
            value={thresholds.maxBrightClipPct}
            display={formatPct(thresholds.maxBrightClipPct)}
            onChange={(value) => onThreshold('maxBrightClipPct', value)}
          />
        </div>
      </div>
    </section>
  )
}

function Slider({
  label,
  testId,
  min,
  max,
  step,
  value,
  display,
  onChange,
}: {
  label: string
  testId: string
  min: number
  max: number
  step: number
  value: number
  display: string
  onChange: (value: number) => void
}) {
  return (
    <label className="block">
      <span className="mb-0.5 flex items-center justify-between gap-3 text-[11px] text-slate-400">
        <span>{label}</span>
        <span className="font-mono text-slate-200">{display}</span>
      </span>
      <input
        data-testid={testId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={display}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  )
}

function Stat({
  label,
  testId,
  value,
  unit,
  detail,
}: {
  label: string
  testId?: string
  value: string
  unit?: string
  detail?: string
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-[#101828] px-3 py-1.5">
      <div className="text-[10px] uppercase tracking-[0.14em] text-slate-400">{label}</div>
      <div className="mt-0.5 font-mono text-base leading-none text-white">
        {testId ? <span data-testid={testId}>{value}</span> : value}
        {unit ? <span className="ml-1 text-xs text-slate-400">{unit}</span> : null}
      </div>
      {detail ? <div className="mt-1 font-mono text-[11px] text-slate-400">{detail}</div> : <div className="mt-1 h-[15px]" />}
    </div>
  )
}

export function FooterDeck({
  hud,
  events,
  onReset,
}: {
  hud: Hud
  events: GateEvent[]
  onReset: () => void
}) {
  return (
    <footer className="shrink-0 space-y-1.5 px-3 pb-2 sm:px-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label="Live FPS" testId="fps" value={formatCount(hud.fps)} />
        <Stat
          label="CV gate latency"
          testId="latency"
          value={formatMs(hud.latency)}
          unit="ms"
          detail={`avg ${formatMs(hud.avg)} · p95 ${formatMs(hud.p95)}`}
        />
        <Stat label="Frames inspected" testId="frames" value={formatCount(hud.frames)} />
        <Stat label="Bad frames blocked" testId="blocked" value={formatCount(hud.blocked)} />
        <Stat
          label="Inference calls saved"
          testId="saved"
          value={hud.saved.toFixed(1)}
          unit="%"
          detail="rejected ÷ inspected"
        />
      </div>
      <div className="rounded-xl border border-white/10 bg-[#101828]">
        <div className="flex items-center justify-between px-3 pt-2">
          <h2 className="text-[10px] uppercase tracking-[0.14em] text-slate-400">Gate event log</h2>
          <button
            type="button"
            data-testid="reset-stats"
            className="text-[11px] text-slate-400 underline-offset-2 hover:text-slate-200 hover:underline"
            onClick={onReset}
          >
            Reset counters
          </button>
        </div>
        <ol data-testid="event-log" aria-live="polite" className="h-[56px] overflow-y-auto px-3 pb-1.5">
          {events.length === 0 ? (
            <li className="py-1 font-mono text-[11px] text-slate-500">Waiting for the first inspected frame…</li>
          ) : (
            events.map((event) => (
              <li key={event.id} className="py-0.5 font-mono text-[11px] leading-5">
                <span className="text-slate-500">{event.time}</span>{' '}
                <span style={{ color: DECISION_COLOR[event.decision] }}>{event.message}</span>
              </li>
            ))
          )}
        </ol>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1 px-1 text-[11px] text-slate-500">
        <p>Laplacian variance · saturated hotspot glare · rail clip ratios · on-device</p>
        <p>GlareGate AI · Built by Hafiz-builds-ai</p>
      </div>
      <span className="sr-only" data-testid="latency-avg">
        {formatMs(hud.avg)}
      </span>
      <span className="sr-only" data-testid="latency-p95">
        {formatMs(hud.p95)}
      </span>
    </footer>
  )
}
