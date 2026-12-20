import { formatDb, formatHz, formatMs } from '../telemetry/stats'
import type { TelemetrySnapshot } from '../types'

function Metric({
  label,
  value,
  unit,
  testId,
  accent,
}: {
  label: string
  value: string
  unit?: string
  testId: string
  accent: string
}) {
  return (
    <div className="rounded-md border border-zinc-800 bg-zinc-950/80 px-2.5 py-2">
      <div className="text-[10px] uppercase tracking-[0.14em] text-zinc-500">{label}</div>
      <div className={`mt-1 font-mono text-lg leading-none ${accent}`} data-testid={testId}>
        {value}
        {unit ? <span className="ml-1 text-xs text-zinc-500">{unit}</span> : null}
      </div>
    </div>
  )
}

export function TelemetryPanel({ telemetry }: { telemetry: TelemetrySnapshot }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-400">
        Live Measured Telemetry
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Metric
          label="VAD Frame Latency avg"
          value={formatMs(telemetry.vadFrameLatencyAvgMs)}
          unit="ms"
          testId="vad-latency-avg"
          accent="text-cyan-300"
        />
        <Metric
          label="VAD Frame Latency p95"
          value={formatMs(telemetry.vadFrameLatencyP95Ms)}
          unit="ms"
          testId="vad-latency-p95"
          accent="text-cyan-300"
        />
        <Metric
          label="Barge-In Cut Latency"
          value={formatMs(telemetry.bargeInCutLatencyMs, 3)}
          unit="ms"
          testId="barge-in-latency"
          accent="text-rose-300"
        />
        <Metric
          label="Endpointing Latency"
          value={formatMs(telemetry.endpointingLatencyMs, 2)}
          unit="ms"
          testId="endpoint-latency"
          accent="text-amber-300"
        />
        <Metric
          label="Analysis Rate"
          value={formatHz(telemetry.analysisRateHz)}
          unit="Hz"
          testId="analysis-rate"
          accent="text-emerald-300"
        />
        <Metric
          label="Live Energy"
          value={telemetry.analysisRateHz === null ? '—' : formatDb(telemetry.dbfs)}
          unit="dBFS"
          testId="live-dbfs"
          accent="text-zinc-100"
        />
        <Metric
          label="Barge-Ins Caught"
          value={String(telemetry.bargeInsCaught)}
          testId="barge-ins-caught"
          accent="text-rose-300"
        />
        <Metric
          label="Noise Bursts Rejected"
          value={String(telemetry.noiseBurstsRejected)}
          testId="noise-rejected"
          accent="text-amber-300"
        />
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[11px] text-zinc-400">
        <div>Voice-band {(telemetry.voiceBandRatio * 100).toFixed(0)}%</div>
        <div>ZCR {telemetry.zcr.toFixed(3)}</div>
        <div className={telemetry.vadSpeech ? 'text-emerald-300' : 'text-zinc-500'}>
          {telemetry.vadSpeech ? 'VAD SPEECH' : 'VAD SILENCE'}
        </div>
      </div>
    </div>
  )
}
