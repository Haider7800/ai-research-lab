import type { DebateState } from '../types'

const STYLES: Record<DebateState, string> = {
  IDLE: 'border-zinc-600 bg-zinc-800 text-zinc-200',
  BOT_SPEAKING: 'border-cyan-400/60 bg-cyan-500/15 text-cyan-300',
  BARGE_IN_CUT: 'border-rose-400/70 bg-rose-500/20 text-rose-300',
  USER_SPEAKING: 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300',
  ENDPOINTING: 'border-amber-400/60 bg-amber-500/15 text-amber-300',
}

const LABELS: Record<DebateState, string> = {
  IDLE: 'IDLE',
  BOT_SPEAKING: 'BOT SPEAKING',
  BARGE_IN_CUT: 'BARGE-IN CUT',
  USER_SPEAKING: 'USER SPEAKING',
  ENDPOINTING: 'ENDPOINTING',
}

export function StateBadge({ state }: { state: DebateState }) {
  return (
    <span
      data-testid="state-badge"
      className={`inline-flex items-center rounded-md border px-2.5 py-1 font-mono text-xs font-semibold tracking-wide ${STYLES[state]}`}
    >
      {LABELS[state]}
    </span>
  )
}
