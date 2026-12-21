import { MISSION_SLIDES } from '../lib/slides'
import type { GestureEvent } from '../lib/types'

export function MissionDeck({
  index,
  locked,
  lastGesture,
}: {
  index: number
  locked: boolean
  lastGesture: GestureEvent | null
}) {
  const slide = MISSION_SLIDES[index]

  return (
    <div className="panel flex h-full flex-col rounded-xl p-3" data-testid="mission-deck">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-[11px] uppercase tracking-[0.2em] text-[#8aa0b8]">Mission Deck</div>
        <div className="mono text-[11px] text-[#22d3ee]" data-testid="deck-index">
          {String(index + 1).padStart(2, '0')} / {String(MISSION_SLIDES.length).padStart(2, '0')}
        </div>
      </div>

        <div className="relative min-h-[96px] flex-1 overflow-hidden rounded-lg border border-[rgba(34,211,238,0.16)] bg-[#07111d] p-2.5">
        <div
          className="absolute inset-y-0 left-0 w-1"
          style={{
            background: locked ? '#34d399' : '#22d3ee',
            boxShadow: locked ? '0 0 16px #34d399' : '0 0 16px #22d3ee',
          }}
        />
        <div className="mono text-[11px] text-[#34d399]">{slide.code}</div>
        <div className="mt-1 text-base font-semibold tracking-wide text-[#e8eef7]">{slide.title}</div>
        <p className="mt-1 text-sm leading-snug text-[#8aa0b8]">{slide.detail}</p>
        <div className="mt-2 text-[11px] uppercase tracking-[0.16em]">
          <span className={locked ? 'text-[#34d399]' : 'text-[#8aa0b8]'}>
            {locked ? 'SONAR LOCK' : 'STANDBY'}
          </span>
          {lastGesture ? (
            <div className="mono mt-0.5 normal-case tracking-normal text-[#22d3ee]">
              last {lastGesture.kind} · {lastGesture.velocityCmS.toFixed(1)} cm/s
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-2 grid grid-cols-3 gap-1 text-center text-[10px] uppercase tracking-[0.12em]">
        <div className="whitespace-nowrap rounded border border-[rgba(251,113,133,0.25)] py-1 text-[#fb7185]">PUSH next</div>
        <div className="whitespace-nowrap rounded border border-[rgba(251,191,36,0.25)] py-1 text-[#fbbf24]">PULL back</div>
        <div className="whitespace-nowrap rounded border border-[rgba(52,211,153,0.25)] py-1 text-[#34d399]">2× lock</div>
      </div>
    </div>
  )
}
