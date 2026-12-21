import type { Verdict } from '../engine/types.ts'

interface TelemetryStripProps {
  verdict: Verdict | null
  totalMs: number
  rollingAvg: number
  p95: number
  repairsApplied: number
  accuracyLabel: string
  retriesAvoided: number
}

function ms(value: number): string {
  return `${value.toFixed(3)} ms`
}

export function TelemetryStrip({
  verdict,
  totalMs,
  rollingAvg,
  p95,
  repairsApplied,
  accuracyLabel,
  retriesAvoided,
}: TelemetryStripProps) {
  const verdictClass = verdict === 'PASS' ? 'emerald' : verdict === 'HEALED' ? 'cyan' : verdict === 'ESCALATE' ? 'rose' : 'slate'

  return (
    <section className="telemetry" aria-label="Live telemetry">
      <article>
        <span>Live Verdict</span>
        <strong className={`badge ${verdictClass}`}>{verdict ?? '—'}</strong>
      </article>
      <article>
        <span>Total Repair Latency</span>
        <strong>{ms(totalMs)}</strong>
      </article>
      <article>
        <span>Rolling Avg / P95</span>
        <strong>
          {ms(rollingAvg)} <em>/ {ms(p95)}</em>
        </strong>
      </article>
      <article>
        <span>Repairs Applied</span>
        <strong>{repairsApplied}</strong>
      </article>
      <article>
        <span>Scenario Accuracy</span>
        <strong className="emerald-text">{accuracyLabel}</strong>
      </article>
      <article>
        <span>Estimated LLM Retries Avoided</span>
        <strong className="cyan-text">{retriesAvoided}</strong>
      </article>
    </section>
  )
}
