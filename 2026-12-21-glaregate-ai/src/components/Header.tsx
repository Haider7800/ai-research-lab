import type { Mode } from '../types.ts'

interface HeaderProps {
  mode: Mode
  voice: boolean
  onMode: (mode: Mode) => void
  onVoice: (voice: boolean) => void
}

const MODES: { id: Mode; label: string }[] = [
  { id: 'demo', label: 'Demo' },
  { id: 'webcam', label: 'Webcam' },
  { id: 'upload', label: 'Upload' },
]

export function Header({ mode, voice, onMode, onVoice }: HeaderProps) {
  return (
    <header className="flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-slate-800/80 px-4">
      <div className="flex min-w-0 items-center gap-3">
        <div className="grid h-8 w-8 place-items-center rounded-lg border border-emerald-400/40 bg-emerald-400/10">
          <span className="h-3 w-3 rounded-full border-2 border-emerald-300" />
        </div>
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <h1 className="text-[15px] font-semibold tracking-wide text-slate-100">GlareGate</h1>
            <span className="num text-[11px] text-cyan-300">AI</span>
          </div>
          <p className="truncate text-[11px] text-slate-400">Blur, glare, skew and exposure gate · 100% in-browser</p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <div className="flex rounded-lg border border-slate-700 bg-slate-950/70 p-0.5" role="tablist" aria-label="Input mode">
          {MODES.map((item) => {
            const active = mode === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`mode-${item.id}`}
                onClick={() => onMode(item.id)}
                className={`rounded-md px-3 py-1.5 text-[12px] font-medium ${
                  active ? 'bg-slate-100 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            )
          })}
        </div>
        <button
          type="button"
          data-testid="voice-toggle"
          aria-pressed={voice}
          onClick={() => onVoice(!voice)}
          className={`rounded-lg border px-2.5 py-1.5 text-[12px] ${
            voice
              ? 'border-cyan-400/50 bg-cyan-400/10 text-cyan-200'
              : 'border-slate-700 text-slate-300'
          }`}
        >
          Voice roast {voice ? 'on' : 'off'}
        </button>
      </div>
    </header>
  )
}
