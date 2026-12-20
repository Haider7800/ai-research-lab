import { UNGUARDED_RETRIES } from '../engine/circuitBreaker'
import { formatMs } from '../engine/telemetry'
import type { BreakerSnapshot } from '../types'
import { StatePill } from './TelemetryBar'

interface CircuitPanelProps {
  breaker: BreakerSnapshot
  runaway: boolean
  disabled?: boolean
  onToggleRunaway: (value: boolean) => void
}

export function CircuitPanel({ breaker, runaway, disabled, onToggleRunaway }: CircuitPanelProps) {
  const maxLatency = Math.max(1, ...breaker.history.map((event) => event.latencyMs))

  return (
    <div className="rounded-lg border border-[#1E293B] bg-[#101624] p-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">
            Runaway-loop circuit breaker
          </h2>
          <p className="mt-1 text-[11px] leading-4 text-slate-500">
            Hashes each patch + error signature, watches oscillation, and halts retries.
          </p>
        </div>
        <StatePill state={breaker.state} />
      </div>

      <label className="mt-3 flex cursor-pointer items-center justify-between rounded-md border border-[#1E293B] bg-[#0B0F19] px-3 py-2">
        <span>
          <span className="block text-xs font-medium text-slate-100">Simulate Runaway Loop</span>
          <span className="block text-[11px] text-slate-500">
            Verifier rejects every patch so Patch → Verifier retries live.
          </span>
        </span>
        <input
          type="checkbox"
          className="h-4 w-4 accent-rose-400"
          checked={runaway}
          disabled={disabled}
          onChange={(event) => onToggleRunaway(event.target.checked)}
        />
      </label>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <Stat label="Time to trip" value={breaker.tripTimeMs === null ? '—' : `${formatMs(breaker.tripTimeMs)} ms`} />
        <Stat label="Iterations halted" value={breaker.iterationsHalted ? String(breaker.iterationsHalted) : '—'} />
        <Stat
          label="Tokens saved"
          value={breaker.tokensSaved ? breaker.tokensSaved.toLocaleString() : '—'}
          hint={`vs unguarded ${UNGUARDED_RETRIES}-retry loop`}
        />
        <Stat label="Oscillation" value={breaker.oscillation ? 'detected' : 'none'} />
      </div>

      {breaker.reason ? (
        <p className="mt-2 rounded border border-rose-400/20 bg-rose-500/5 px-2 py-1.5 text-[11px] leading-4 text-rose-200">
          {breaker.reason}
        </p>
      ) : null}

      <div className="mt-3">
        <div className="mb-1 text-[10px] uppercase tracking-[0.16em] text-slate-500">
          State history / latency
        </div>
        {breaker.history.length === 0 ? (
          <div className="rounded border border-dashed border-[#1E293B] px-2 py-4 text-center text-[11px] text-slate-600">
            Breaker history appears after a verify cycle.
          </div>
        ) : (
          <div className="flex h-24 items-end gap-1 rounded border border-[#1E293B] bg-[#0B0F19] px-2 py-2">
            {breaker.history.map((event) => {
              const barPx = Math.max(12, Math.round((event.latencyMs / maxLatency) * 56))
              const color =
                event.state === 'OPEN'
                  ? 'bg-rose-400'
                  : event.state === 'HALF-OPEN'
                    ? 'bg-amber-400'
                    : 'bg-emerald-400'
              return (
                <div
                  key={`${event.iteration}-${event.hash}`}
                  className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                >
                  <div
                    title={`#${event.iteration} ${event.state} ${formatMs(event.latencyMs)} ms · ${event.hash}`}
                    className={`w-full rounded-sm ${color}`}
                    style={{ height: `${barPx}px` }}
                  />
                  <span className="font-mono text-[9px] text-slate-500">{event.iteration}</span>
                </div>
              )
            })}
          </div>
        )}
        {breaker.hashes.length > 0 ? (
          <div className="mt-1 truncate font-mono text-[10px] text-slate-500">
            hashes {breaker.hashes.join(' → ')}
          </div>
        ) : null}
      </div>
    </div>
  )
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded border border-[#1E293B] bg-[#0B0F19] px-2 py-1.5">
      <div className="text-[10px] uppercase tracking-[0.14em] text-slate-500">{label}</div>
      <div className="font-mono text-sm text-slate-100">{value}</div>
      {hint ? <div className="text-[10px] text-slate-600">{hint}</div> : null}
    </div>
  )
}
