import type { Telemetry } from '../lib/types'

export function TelemetryHud({ telemetry }: { telemetry: Telemetry }) {
  const rows: Array<[string, string, string]> = [
    ['FFT rate', `${telemetry.fftHz.toFixed(0)} Hz`, 'telemetry-fft-hz'],
    [
      'DSP latency',
      `${telemetry.latencyLiveMs.toFixed(2)} / ${telemetry.latencyAvgMs.toFixed(2)} / ${telemetry.latencyP95Ms.toFixed(2)} ms`,
      'telemetry-latency',
    ],
    ['Carrier', `${telemetry.carrierHz.toFixed(0)} Hz`, 'telemetry-carrier'],
    [
      'Peak Δf',
      `${telemetry.peakDopplerHz >= 0 ? '+' : ''}${telemetry.peakDopplerHz.toFixed(2)} Hz`,
      'telemetry-doppler',
    ],
    [
      'Velocity',
      `${telemetry.velocityCmS >= 0 ? '+' : ''}${telemetry.velocityCmS.toFixed(1)} cm/s`,
      'telemetry-velocity-hud',
    ],
    ['Sideband SNR', `${telemetry.snrDb.toFixed(1)} dB`, 'telemetry-snr'],
    [
      'Gestures',
      `${telemetry.pushCount} / ${telemetry.pullCount} / ${telemetry.doubleCount}`,
      'telemetry-gestures',
    ],
  ]

  return (
    <div className="panel rounded-xl p-3" data-testid="telemetry-hud">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-[11px] uppercase tracking-[0.2em] text-[#8aa0b8]">Live telemetry</div>
        <div className="mono text-[10px] text-[#34d399]">performance.now()</div>
      </div>
      <dl className="space-y-1">
        {rows.map(([label, value, id]) => (
          <div key={id} className="flex items-baseline justify-between gap-2 border-b border-[rgba(34,211,238,0.08)] pb-0.5">
            <dt className="text-[11px] text-[#8aa0b8]">{label}</dt>
            <dd className="mono text-right text-[11px] text-[#e8eef7]" data-testid={id}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-1.5 text-[10px] leading-snug text-[#8aa0b8]">
        Latency is live / avg / p95. Counts are PUSH / PULL / DOUBLE-SWIPE.
      </div>
    </div>
  )
}
