import { TOPICS } from '../debate/content'
import type { CafeNoiseLevel, EngineMode, TopicId, VadParams } from '../types'

interface ControlsProps {
  mode: EngineMode
  topicId: TopicId
  params: VadParams
  onTopic: (id: TopicId) => void
  onParams: (patch: Partial<VadParams>) => void
  onStartDemo: () => void
  onStartMic: () => void
  onStop: () => void
  onSimulateBargeIn: () => void
  onInjectNoise: () => void
}

const CAFE_OPTIONS: Array<{ id: CafeNoiseLevel; label: string }> = [
  { id: 'quiet', label: 'Quiet' },
  { id: 'office', label: 'Office' },
  { id: 'noisy', label: 'Noisy Cafe' },
]

export function Controls({
  mode,
  topicId,
  params,
  onTopic,
  onParams,
  onStartDemo,
  onStartMic,
  onStop,
  onSimulateBargeIn,
  onInjectNoise,
}: ControlsProps) {
  const live = mode !== 'idle'

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="start-demo"
          onClick={onStartDemo}
          className="rounded-md bg-cyan-400 px-3 py-2 text-sm font-semibold text-zinc-950 hover:bg-cyan-300"
        >
          Start 1-Click Demo Mode
        </button>
        <button
          type="button"
          data-testid="start-mic"
          onClick={onStartMic}
          className="rounded-md border border-emerald-400/50 bg-emerald-500/10 px-3 py-2 text-sm font-semibold text-emerald-300 hover:bg-emerald-500/20"
        >
          Live Microphone Mode
        </button>
        <button
          type="button"
          data-testid="stop-session"
          onClick={onStop}
          className="rounded-md border border-zinc-700 px-3 py-2 text-sm font-semibold text-zinc-300 hover:bg-zinc-800"
        >
          Stop
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="simulate-barge-in"
          disabled={!live}
          onClick={onSimulateBargeIn}
          className="rounded-md border border-rose-400/50 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 enabled:hover:bg-rose-500/20 disabled:opacity-40"
        >
          Simulate Barge-In Now
        </button>
        <button
          type="button"
          data-testid="inject-noise"
          disabled={!live}
          onClick={onInjectNoise}
          className="rounded-md border border-amber-400/50 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300 enabled:hover:bg-amber-500/20 disabled:opacity-40"
        >
          Inject Cafe Noise Burst
        </button>
      </div>

      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-400">Debate Topic</div>
        <div className="flex flex-wrap gap-1.5">
          {TOPICS.map((topic) => (
            <button
              key={topic.id}
              type="button"
              onClick={() => onTopic(topic.id)}
              className={`rounded-md border px-2 py-1 text-xs ${
                topic.id === topicId
                  ? 'border-cyan-400/70 bg-cyan-500/15 text-cyan-200'
                  : 'border-zinc-700 text-zinc-400 hover:border-zinc-500'
              }`}
            >
              {topic.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        <Slider
          label="VAD Threshold"
          value={params.thresholdDb}
          min={-45}
          max={-10}
          step={1}
          display={`${params.thresholdDb} dBFS`}
          onChange={(thresholdDb) => onParams({ thresholdDb })}
        />
        <Slider
          label="Barge-In Confirm Window"
          value={params.confirmWindowMs}
          min={40}
          max={300}
          step={10}
          display={`${params.confirmWindowMs} ms`}
          onChange={(confirmWindowMs) => onParams({ confirmWindowMs })}
        />
        <Slider
          label="Endpointing Hangover"
          value={params.hangoverMs}
          min={200}
          max={1200}
          step={10}
          display={`${params.hangoverMs} ms`}
          onChange={(hangoverMs) => onParams({ hangoverMs })}
        />
        <div>
          <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-400">
            <span>Simulated Cafe Noise</span>
            <span className="font-mono text-zinc-200">{CAFE_OPTIONS.find((item) => item.id === params.cafeNoise)?.label}</span>
          </div>
          <div className="flex gap-1">
            {CAFE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => onParams({ cafeNoise: option.id })}
                className={`flex-1 rounded-md border px-1.5 py-1 text-[11px] ${
                  params.cafeNoise === option.id
                    ? 'border-amber-400/70 bg-amber-500/15 text-amber-200'
                    : 'border-zinc-700 text-zinc-400'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  display: string
  onChange: (value: number) => void
}) {
  return (
    <label className="block">
      <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-400">
        <span>{label}</span>
        <span className="font-mono text-zinc-200">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full accent-cyan-400"
      />
    </label>
  )
}
