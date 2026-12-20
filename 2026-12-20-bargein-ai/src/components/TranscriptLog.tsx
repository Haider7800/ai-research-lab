import { useEffect, useRef } from 'react'
import type { TranscriptEvent } from '../types'

const KIND_COLOR: Record<TranscriptEvent['kind'], string> = {
  sys: 'text-zinc-400',
  bot: 'text-cyan-300',
  user: 'text-emerald-300',
  noise: 'text-amber-300',
  barge: 'text-rose-300',
  endpoint: 'text-amber-200',
}

export function TranscriptLog({ events }: { events: TranscriptEvent[] }) {
  const endRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [events.length])

  return (
    <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-zinc-800 bg-zinc-900/70 p-3">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-400">
        Debate & Interruption Transcript
      </div>
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1 font-mono text-[11px] leading-5" data-testid="transcript-log">
        {events.length === 0 ? (
          <div className="text-zinc-500">Events will land here with millisecond timestamps.</div>
        ) : (
          events.map((event) => (
            <div key={event.id} className="grid grid-cols-[64px_1fr] gap-2">
              <span className="text-zinc-500">{event.tMs.toFixed(0).padStart(5, '0')}ms</span>
              <span className={KIND_COLOR[event.kind]}>{event.text}</span>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>
    </div>
  )
}
