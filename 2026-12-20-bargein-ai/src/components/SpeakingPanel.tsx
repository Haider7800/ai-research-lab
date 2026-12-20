import type { SpeakingProgress } from '../types'

export function SpeakingPanel({ speaking }: { speaking: SpeakingProgress }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-400">Live Bot Utterance</div>
        <div className="font-mono text-[11px] text-cyan-300">{Math.round(speaking.progress * 100)}%</div>
      </div>
      <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-zinc-800">
        <div
          className="h-full rounded-full bg-cyan-400 transition-[width] duration-75"
          style={{ width: `${Math.round(speaking.progress * 100)}%` }}
        />
      </div>
      <p className="min-h-[48px] text-sm leading-6 text-zinc-200">
        {speaking.words.length === 0 ? (
          <span className="text-zinc-500">Bot lines appear here with word-by-word highlight.</span>
        ) : (
          speaking.words.map((word, index) => (
            <span
              key={`${word}-${index}`}
              className={
                speaking.speaking && index === speaking.activeWordIndex
                  ? 'rounded bg-cyan-400/20 px-0.5 text-cyan-200'
                  : index < speaking.activeWordIndex
                    ? 'text-zinc-300'
                    : 'text-zinc-500'
              }
            >
              {word}{' '}
            </span>
          ))
        )}
      </p>
    </div>
  )
}
