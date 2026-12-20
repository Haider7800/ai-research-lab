import type { DiffLine } from '../types'

interface DiffViewProps {
  diff: DiffLine[]
  onApply: () => void
  onCopy: () => void
  copied: boolean
  disabled?: boolean
}

export function DiffView({ diff, onApply, onCopy, copied, disabled }: DiffViewProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[#1E293B] bg-[#0B0F19]">
      <div className="flex items-center justify-between border-b border-[#1E293B] px-3 py-2">
        <div className="font-mono text-xs text-slate-300">unified diff · patch agent</div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={disabled || diff.length === 0}
            onClick={onApply}
            className="rounded border border-emerald-400/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 disabled:opacity-40"
          >
            Apply Patch
          </button>
          <button
            type="button"
            disabled={disabled || diff.length === 0}
            onClick={onCopy}
            className="rounded border border-[#1E293B] bg-[#101624] px-2.5 py-1 text-[11px] font-medium text-slate-200 disabled:opacity-40"
          >
            {copied ? 'Copied' : 'Copy Fixed Code'}
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto font-mono text-[12px] leading-5">
        {diff.length === 0 ? (
          <div className="px-3 py-6 text-slate-500">Run the pipeline to generate a real patch.</div>
        ) : (
          diff.map((line, index) => {
            const tone =
              line.kind === 'add'
                ? 'bg-emerald-500/10 text-emerald-200'
                : line.kind === 'remove'
                  ? 'bg-rose-500/10 text-rose-200'
                  : 'text-slate-400'
            const mark = line.kind === 'add' ? '+' : line.kind === 'remove' ? '−' : ' '
            return (
              <div key={`${line.kind}-${index}`} className={`flex ${tone}`}>
                <span className="w-10 shrink-0 select-none px-2 text-right text-slate-600">
                  {line.leftNo ?? ''}
                </span>
                <span className="w-10 shrink-0 select-none px-2 text-right text-slate-600">
                  {line.rightNo ?? ''}
                </span>
                <span className="w-4 shrink-0 text-center">{mark}</span>
                <span className="whitespace-pre px-2">{line.text || ' '}</span>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
