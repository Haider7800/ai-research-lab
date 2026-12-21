import type { RunMode, SimGesture } from '../lib/types'
import { MAX_CARRIER_HZ, MIN_CARRIER_HZ } from '../dsp/physics'

export function Controls({
  mode,
  running,
  muted,
  autoCycle,
  carrierHz,
  gain,
  onLive,
  onDemo,
  onMute,
  onStop,
  onCarrier,
  onGain,
  onSimulate,
  onAutoCycle,
}: {
  mode: RunMode
  running: boolean
  muted: boolean
  autoCycle: boolean
  carrierHz: number
  gain: number
  onLive: () => void
  onDemo: () => void
  onMute: () => void
  onStop: () => void
  onCarrier: (hz: number) => void
  onGain: (gain: number) => void
  onSimulate: (kind: SimGesture) => void
  onAutoCycle: () => void
}) {
  return (
    <div className="panel rounded-xl p-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="live-sonar-btn"
          onClick={onLive}
          className="rounded-md bg-[#123044] px-3 py-1.5 text-sm font-medium text-[#22d3ee] ring-1 ring-[rgba(34,211,238,0.35)] hover:bg-[#16384e]"
        >
          Start Live Sonar
        </button>
        <button
          type="button"
          data-testid="demo-mode-btn"
          onClick={onDemo}
          className="rounded-md bg-[#34d399] px-3 py-1.5 text-sm font-semibold text-[#042016] hover:bg-[#6ee7b7]"
        >
          1-Click Demo Mode
        </button>
        <button
          type="button"
          data-testid="mute-btn"
          onClick={onMute}
          disabled={!running || mode !== 'live'}
          className="rounded-md px-3 py-1.5 text-sm text-[#e8eef7] ring-1 ring-[rgba(232,238,247,0.18)] disabled:opacity-40"
        >
          {muted ? 'Unmute Carrier' : 'Mute Carrier'}
        </button>
        <button
          type="button"
          data-testid="stop-btn"
          onClick={onStop}
          className="rounded-md px-3 py-1.5 text-sm text-[#fb7185] ring-1 ring-[rgba(251,113,133,0.35)]"
        >
          Stop
        </button>

        <div className="mx-1 hidden h-6 w-px bg-[rgba(34,211,238,0.18)] sm:block" />

        <button
          type="button"
          data-testid="simulate-push"
          onClick={() => onSimulate('PUSH')}
          className="rounded-md px-3 py-1.5 text-sm text-[#fb7185] ring-1 ring-[rgba(251,113,133,0.4)]"
        >
          Simulate PUSH
        </button>
        <button
          type="button"
          data-testid="simulate-pull"
          onClick={() => onSimulate('PULL')}
          className="rounded-md px-3 py-1.5 text-sm text-[#fbbf24] ring-1 ring-[rgba(251,191,36,0.4)]"
        >
          Simulate PULL
        </button>
        <button
          type="button"
          data-testid="simulate-double"
          onClick={() => onSimulate('DOUBLE-SWIPE')}
          className="rounded-md px-3 py-1.5 text-sm text-[#34d399] ring-1 ring-[rgba(52,211,153,0.4)]"
        >
          Simulate DOUBLE-SWIPE
        </button>
        <button
          type="button"
          data-testid="auto-cycle"
          onClick={onAutoCycle}
          className={`rounded-md px-3 py-1.5 text-sm ring-1 ${
            autoCycle
              ? 'bg-[rgba(34,211,238,0.16)] text-[#22d3ee] ring-[rgba(34,211,238,0.45)]'
              : 'text-[#e8eef7] ring-[rgba(232,238,247,0.18)]'
          }`}
        >
          {autoCycle ? 'Auto-Cycle On' : 'Auto-Cycle Gestures'}
        </button>
      </div>

      <div className="mt-2 grid gap-2 md:grid-cols-2">
        <label className="block text-[11px] uppercase tracking-[0.16em] text-[#8aa0b8]">
          Carrier {carrierHz.toFixed(0)} Hz
          <input
            data-testid="carrier-slider"
            className="mt-1 w-full accent-[#22d3ee]"
            type="range"
            min={MIN_CARRIER_HZ}
            max={MAX_CARRIER_HZ}
            step={50}
            value={carrierHz}
            onChange={(e) => onCarrier(Number(e.target.value))}
          />
        </label>
        <label className="block text-[11px] uppercase tracking-[0.16em] text-[#8aa0b8]">
          Speaker gain {(gain * 100).toFixed(1)}% · keep low
          <input
            data-testid="gain-slider"
            className="mt-1 w-full accent-[#34d399]"
            type="range"
            min={0}
            max={0.08}
            step={0.002}
            value={gain}
            onChange={(e) => onGain(Number(e.target.value))}
          />
        </label>
      </div>
    </div>
  )
}
