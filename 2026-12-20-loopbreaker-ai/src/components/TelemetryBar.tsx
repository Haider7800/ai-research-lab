import { formatMs } from '../engine/telemetry'
import type { CircuitState } from '../types'

interface TelemetryBarProps {
  totalMs: number | null
  avgMs: number
  p95Ms: number
  sampleCount: number
  circuitState: CircuitState
  loopsHalted: number
  bugsFixed: number
}

export function TelemetryBar({
  totalMs,
  avgMs,
  p95Ms,
  sampleCount,
  circuitState,
  loopsHalted,
  bugsFixed,
}: TelemetryBarProps) {
  return (
    <div className="grid grid-cols-2 gap-2 border-b border-[#1E293B] bg-[#0D1320] px-4 py-2 md:grid-cols-5">
      <Metric label="Total pipeline latency" value={totalMs === null ? '—' : `${formatMs(totalMs)} ms`} hint="performance.now()" />
      <Metric
        label="Avg / p95 stage latency"
        value={sampleCount === 0 ? '—' : `${formatMs(avgMs)} / ${formatMs(p95Ms)} ms`}
        hint={`${sampleCount} measured stages`}
      />
      <div className="flex items-center justify-between rounded-md border border-[#1E293B] bg-[#0B0F19] px-3 py-1.5">
        <div>
          <div className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Breaker state</div>
          <div className="mt-0.5 text-[11px] text-slate-500">Live state machine</div>
        </div>
        <StatePill state={circuitState} />
      </div>
      <Metric label="Loops halted" value={String(loopsHalted)} hint="OPEN trips" accent="rose" />
      <Metric label="Bugs fixed" value={String(bugsFixed)} hint="Verifier PASS" accent="emerald" />
    </div>
  )
}

function Metric({
  label,
  value,
  hint,
  accent,
}: {
  label: string
  value: string
  hint: string
  accent?: 'rose' | 'emerald'
}) {
  const valueClass =
    accent === 'rose' ? 'text-rose-300' : accent === 'emerald' ? 'text-emerald-300' : 'text-slate-100'
  return (
    <div className="rounded-md border border-[#1E293B] bg-[#0B0F19] px-3 py-1.5">
      <div className="text-[10px] uppercase tracking-[0.16em] text-slate-500">{label}</div>
      <div className={`font-mono text-sm ${valueClass}`}>{value}</div>
      <div className="text-[10px] text-slate-600">{hint}</div>
    </div>
  )
}

export function StatePill({ state }: { state: CircuitState }) {
  const styles =
    state === 'OPEN'
      ? 'border-rose-400/50 bg-rose-500/15 text-rose-300 trip-pulse'
      : state === 'HALF-OPEN'
        ? 'border-amber-400/50 bg-amber-500/15 text-amber-300'
        : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
  const label = state === 'OPEN' ? 'OPEN — TRIPPED' : state
  return (
    <span className={`rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold ${styles}`}>
      {label}
    </span>
  )
}
