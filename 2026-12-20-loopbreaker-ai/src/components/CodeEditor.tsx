import type { Finding, Language } from '../types'

interface CodeEditorProps {
  filename: string
  language: Language
  code: string
  findings: Finding[]
  disabled?: boolean
  onChange: (value: string) => void
  onLanguageChange: (language: Language) => void
}

export function CodeEditor({
  filename,
  language,
  code,
  findings,
  disabled,
  onChange,
  onLanguageChange,
}: CodeEditorProps) {
  const lines = code.replace(/\n$/, '').split('\n')
  const flagged = new Set(findings.map((finding) => finding.line))

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[#1E293B] bg-[#0B0F19]">
      <div className="flex items-center justify-between border-b border-[#1E293B] px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-rose-400/80" />
          <span className="h-2 w-2 rounded-full bg-amber-400/80" />
          <span className="h-2 w-2 rounded-full bg-emerald-400/80" />
          <span className="ml-2 font-mono text-xs text-slate-300">{filename}</span>
        </div>
        <select
          value={language}
          disabled={disabled}
          onChange={(event) => onLanguageChange(event.target.value as Language)}
          className="rounded border border-[#1E293B] bg-[#101624] px-2 py-1 font-mono text-[11px] text-slate-300"
        >
          <option value="python">Python</option>
          <option value="javascript">JavaScript</option>
          <option value="typescript">TypeScript</option>
        </select>
      </div>
      <div className="relative min-h-0 flex-1 overflow-auto">
        <div className="flex min-h-full font-mono text-[12px] leading-5">
          <div className="sticky left-0 select-none border-r border-[#1E293B] bg-[#0D1320] px-2 py-3 text-right text-slate-600">
            {lines.map((_, index) => {
              const lineNo = index + 1
              return (
                <div key={lineNo} className={flagged.has(lineNo) ? 'text-rose-400' : undefined}>
                  {lineNo}
                </div>
              )
            })}
          </div>
          <textarea
            aria-label="Source code"
            spellCheck={false}
            disabled={disabled}
            value={code}
            onChange={(event) => onChange(event.target.value)}
            className="min-h-full w-full resize-none bg-transparent px-3 py-3 text-slate-200 outline-none"
            style={{ minHeight: `${Math.max(lines.length, 18) * 20 + 24}px` }}
          />
        </div>
      </div>
    </div>
  )
}
