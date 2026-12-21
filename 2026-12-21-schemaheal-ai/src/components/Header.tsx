import type { Verdict } from '../engine/types.ts'

interface HeaderProps {
  verdict: Verdict | null
  demoRunning: boolean
  onDemo: () => void
  onChaos: () => void
}

export function Header({ verdict, demoRunning, onDemo, onChaos }: HeaderProps) {
  const status = demoRunning ? 'DEMO CYCLE' : verdict ?? 'STANDBY'
  const statusClass = demoRunning ? 'amber' : verdict === 'PASS' ? 'emerald' : verdict === 'HEALED' ? 'cyan' : verdict === 'ESCALATE' ? 'rose' : 'slate'

  return (
    <header className="header">
      <div className="brand">
        <div className="logo" aria-hidden="true">
          <svg viewBox="0 0 32 32" width="28" height="28">
            <path d="M16 3 27 8.5v8.2c0 6.6-4.5 11.4-11 12.8C9.5 28.1 5 23.3 5 16.7V8.5L16 3Z" fill="none" stroke="#22d3ee" strokeWidth="1.8" />
            <path d="M11.2 16.4 14.3 19.6 21 12.4" fill="none" stroke="#34d399" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <div>
          <h1>SchemaHeal AI</h1>
          <p>Real-Time Self-Healing JSON &amp; Tool-Call Agent — Built by Hafiz-builds-ai</p>
        </div>
      </div>
      <div className="header-actions">
        <span className={`status-badge ${statusClass}`}>{status}</span>
        <button type="button" className="btn demo" onClick={onDemo}>
          {demoRunning ? 'Stop Demo Mode' : '1-Click Demo Mode'}
        </button>
        <button type="button" className="btn chaos" onClick={onChaos}>
          Inject Chaos
        </button>
      </div>
    </header>
  )
}
