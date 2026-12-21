import { highlightJson } from '../lib/highlight.tsx'
import type { PipelineResult } from '../engine/types.ts'

interface RightPanelProps {
  result: PipelineResult | null
}

export function RightPanel({ result }: RightPanelProps) {
  const repairedPaths = new Set((result?.provenance ?? []).map((tag) => tag.path.split('[')[0]))
  const output =
    result?.repairedText ||
    (result?.verdict === 'ESCALATE' ? '// Escalated — no fabricated payload emitted' : '')

  return (
    <section className="panel right-panel">
      <div className="panel-head">
        <h2>Repaired Validated JSON</h2>
        <span>Provenance + strict schema gate</span>
      </div>
      <pre className="json-out" aria-label="Repaired JSON output">
        {output ? highlightJson(output, repairedPaths) : 'Run a repair to inspect the healed payload.'}
      </pre>
      {result?.provenance.length ? (
        <div className="provenance">
          {result.provenance.map((tag, index) => (
            <span key={`${tag.path}-${index}`} className="prov-tag" title={tag.detail}>
              {tag.path} · {tag.label}
            </span>
          ))}
        </div>
      ) : null}
      {result?.escalateReason ? <p className="escalate-note">{result.escalateReason}</p> : null}
      <div className="checklist">
        <h3>Strict Schema Validation</h3>
        <ul>
          {(result?.validation ?? []).map((check) => (
            <li key={check.id} className={check.ok ? 'ok' : 'bad'} title={check.detail}>
              <b>{check.ok ? 'PASS' : 'FAIL'}</b>
              <strong>{check.label}</strong>
              <span>{check.detail}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
