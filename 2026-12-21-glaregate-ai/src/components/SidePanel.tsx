import type { RefObject } from 'react'
import type { GateStatus, Thresholds, UiSnapshot, Verdict } from '../types.ts'

interface SidePanelProps {
  snapshot: UiSnapshot
  thresholds: Thresholds
  bestRef: RefObject<HTMLCanvasElement | null>
  onThresholds: (next: Thresholds) => void
  onReset: () => void
}

export function SidePanel({ snapshot, thresholds, bestRef, onThresholds, onReset }: SidePanelProps) {
  const analysis = snapshot.analysis
  const verdict: Verdict | 'ARMING' = analysis?.verdict ?? 'ARMING'
  const stageMax = Math.max(
    2,
    snapshot.stages.laplacian,
    snapshot.stages.glare,
    snapshot.stages.sobel,
    snapshot.stages.exposure,
  )

  return (
    <aside className="panel flex min-h-0 flex-col gap-1.5 overflow-auto p-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <p className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Verdict</p>
          <div
            data-testid="verdict"
            aria-live="polite"
            className={`inline-flex rounded-md px-2.5 py-0.5 text-[18px] font-semibold tracking-wide ${
              verdict === 'ARMING' ? 'text-slate-400' : `badge-${verdict}`
            }`}
          >
            {verdict}
          </div>
        </div>
        <div className="text-right">
          <p className="text-[10px] uppercase tracking-[0.14em] text-slate-500">Score</p>
          <p className="num text-[16px] leading-none text-slate-100">{analysis ? analysis.score.toFixed(1) : '—'}</p>
        </div>
      </div>
      <p data-testid="tip" className="text-[12px] leading-snug text-slate-300">
        {analysis ? analysis.tip : 'Arming the four-stage CV pipeline…'}
      </p>

      <div className="grid grid-cols-4 gap-1">
        <Gate
          label="Sharpness"
          testId="sharpness"
          value={analysis ? analysis.sharpness.toFixed(1) : '—'}
          hint={`min ${thresholds.sharpnessMin}`}
          status={analysis?.gates.sharpness}
        />
        <Gate
          label="Glare"
          testId="glare"
          value={analysis ? `${analysis.glarePct.toFixed(2)}%` : '—'}
          hint={`max ${thresholds.glareMaxPct}%`}
          status={analysis?.gates.glare}
        />
        <Gate
          label="Skew"
          testId="skew"
          value={analysis ? `${analysis.skewDeg.toFixed(2)}°` : '—'}
          hint={
            analysis
              ? `${analysis.framingSafe ? 'framed' : 'off-frame'} · ${analysis.marginMinPct.toFixed(1)}%`
              : `max ${thresholds.skewMaxDeg}°`
          }
          status={analysis?.gates.skew}
        />
        <Gate
          label="Exposure"
          testId="mean-luma"
          value={analysis ? analysis.meanLuma.toFixed(1) : '—'}
          hint={
            analysis
              ? `${analysis.darkClipPct.toFixed(0)}/${analysis.brightClipPct.toFixed(0)} · DR ${analysis.dynamicRange.toFixed(0)}`
              : 'mean luma'
          }
          status={analysis?.gates.exposure}
        />
      </div>
      <span data-testid="dark-clip" className="hidden">
        {analysis ? analysis.darkClipPct.toFixed(2) : ''}
      </span>
      <span data-testid="bright-clip" className="hidden">
        {analysis ? analysis.brightClipPct.toFixed(2) : ''}
      </span>
      <span data-testid="dynamic-range" className="hidden">
        {analysis ? analysis.dynamicRange.toFixed(2) : ''}
      </span>
      <span data-testid="framing" className="hidden">
        {analysis ? (analysis.framingSafe ? 'safe' : 'unsafe') : ''}
      </span>

      <div className="grid grid-cols-4 gap-1">
        <Metric label="FPS" testId="fps" value={snapshot.armed ? snapshot.fps.toFixed(1) : '—'} />
        <Metric label="Live ms" testId="lat-live" value={snapshot.armed ? snapshot.latencyLive.toFixed(2) : '—'} />
        <Metric label="Avg ms" testId="lat-avg" value={snapshot.armed ? snapshot.latencyAvg.toFixed(2) : '—'} />
        <Metric label="p95 ms" testId="lat-p95" value={snapshot.armed ? snapshot.latencyP95.toFixed(2) : '—'} />
      </div>

      <div className="space-y-1">
        <Stage label="Laplacian" testId="stage-laplacian" ms={snapshot.stages.laplacian} max={stageMax} />
        <Stage label="Glare" testId="stage-glare" ms={snapshot.stages.glare} max={stageMax} />
        <Stage label="Sobel skew" testId="stage-sobel" ms={snapshot.stages.sobel} max={stageMax} />
        <Stage label="Exposure" testId="stage-exposure" ms={snapshot.stages.exposure} max={stageMax} />
      </div>

      <div className="grid grid-cols-4 gap-1">
        <Metric label="Inspected" testId="frames" value={String(snapshot.counters.inspected)} />
        <Metric label="Passed" testId="passed" value={String(snapshot.counters.passed)} />
        <Metric label="Rejected" testId="rejected" value={String(snapshot.counters.rejected)} />
        <Metric
          label="Blocked"
          testId="blocked"
          value={String(snapshot.counters.blocked)}
          title="Bad frames blocked before OCR/VLM"
        />
      </div>
      <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/40 p-1">
        <canvas ref={bestRef} width={320} height={180} className="h-11 w-20 rounded object-cover" aria-label="Best pass frame" />
        <div className="min-w-0">
          <p className="text-[10px] uppercase tracking-[0.14em] text-slate-500">Best PASS frame</p>
          {snapshot.best ? (
            <p className="num truncate text-[11px] text-slate-200" data-testid="best-score">
              {snapshot.best.score.toFixed(1)} · sharp {snapshot.best.sharpness.toFixed(0)} · glare{' '}
              {snapshot.best.glarePct.toFixed(1)}%
            </p>
          ) : (
            <p className="text-[11px] text-slate-500" data-testid="best-score">
              No PASS frame yet
            </p>
          )}
        </div>
      </div>

      <div className="space-y-1">
        <Slider
          label="Sharpness min"
          testId="slider-sharpness"
          min={20}
          max={800}
          step={1}
          value={thresholds.sharpnessMin}
          display={String(thresholds.sharpnessMin)}
          onChange={(sharpnessMin) => onThresholds({ ...thresholds, sharpnessMin })}
        />
        <Slider
          label="Glare max %"
          testId="slider-glare"
          min={0.5}
          max={30}
          step={0.1}
          value={thresholds.glareMaxPct}
          display={thresholds.glareMaxPct.toFixed(1)}
          onChange={(glareMaxPct) => onThresholds({ ...thresholds, glareMaxPct })}
        />
        <Slider
          label="Skew max °"
          testId="slider-skew"
          min={1}
          max={30}
          step={0.5}
          value={thresholds.skewMaxDeg}
          display={thresholds.skewMaxDeg.toFixed(1)}
          onChange={(skewMaxDeg) => onThresholds({ ...thresholds, skewMaxDeg })}
        />
      </div>

      <button
        type="button"
        data-testid="reset-session"
        onClick={onReset}
        className="self-start text-[11px] text-slate-500 underline-offset-2 hover:text-slate-300 hover:underline"
      >
        Reset session
      </button>
    </aside>
  )
}

function Gate({
  label,
  testId,
  value,
  hint,
  status,
}: {
  label: string
  testId: string
  value: string
  hint: string
  status?: GateStatus
}) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/50 px-1.5 py-1">
      <div className="flex items-center justify-between gap-1">
        <span className="truncate text-[9px] uppercase tracking-[0.08em] text-slate-500">{label}</span>
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${status ? `gate-${status}` : 'bg-slate-600'}`} />
      </div>
      <p data-testid={testId} className="num truncate text-[13px] text-slate-100">
        {value}
      </p>
      <p className="num truncate text-[9px] text-slate-500">{hint}</p>
    </div>
  )
}

function Metric({
  label,
  testId,
  value,
  title,
}: {
  label: string
  testId: string
  value: string
  title?: string
}) {
  return (
    <div className="rounded-md border border-slate-800 px-1.5 py-1" title={title}>
      <p className="text-[9px] uppercase tracking-[0.12em] text-slate-500">{label}</p>
      <p data-testid={testId} className="num text-[13px] text-slate-100">
        {value}
      </p>
    </div>
  )
}

function Stage({ label, testId, ms, max }: { label: string; testId: string; ms: number; max: number }) {
  const width = Math.max(4, Math.min(100, (ms / max) * 100))
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-[10px] text-slate-400">{label}</span>
        <span data-testid={testId} className="num text-[10px] text-slate-200">
          {ms.toFixed(2)} ms
        </span>
      </div>
      <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-slate-800">
        <div className="h-full rounded-full bg-cyan-400/80" style={{ width: `${width}%` }} />
      </div>
    </div>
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
      <span className="flex items-center justify-between text-[10px] text-slate-400">
        <span>{label}</span>
        <span className="num text-slate-200">{display}</span>
      </span>
      <input
        data-testid={testId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="mt-1 w-full"
      />
    </label>
  )
}
