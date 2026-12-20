import { formatMs } from '../engine/telemetry'
import type { StageView } from '../hooks/useLoopBreaker'
import type { Finding, RoastResult, VerifyResult } from '../types'

interface PipelineTraceProps {
  stages: StageView[]
  findings: Finding[]
  roast: RoastResult | null
  verify: VerifyResult | null
}

export function PipelineTrace({ stages, findings, roast, verify }: PipelineTraceProps) {
  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div className="rounded-lg border border-[#1E293B] bg-[#101624] p-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">
            4-agent execution pipeline
          </h2>
          <span className="font-mono text-[10px] text-slate-500">live performance.now()</span>
        </div>
        <div className="space-y-2">
          {stages.map((stage, index) => (
            <div
              key={stage.id}
              className={`relative overflow-hidden rounded-md border px-3 py-1.5 ${
                stage.status === 'running'
                  ? 'stage-scan border-emerald-400/40 bg-emerald-500/5'
                  : stage.status === 'halted' || stage.status === 'failed'
                    ? 'border-rose-400/40 bg-rose-500/5'
                    : stage.status === 'done'
                      ? 'border-[#1E293B] bg-[#0B0F19]'
                      : 'border-[#1E293B] bg-[#0B0F19]/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-slate-500">{index + 1}</span>
                  <span className="text-sm text-slate-100">{stage.label}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-300">
                  {stage.latencyMs === null ? stage.detail : `${formatMs(stage.latencyMs)} ms`}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {stage.status === 'running' ? 'Measuring…' : stage.detail}
                {stage.id === 'scanner' && findings.length > 0 ? ` · ${findings.length} findings` : ''}
                {stage.id === 'verifier' && verify ? ` · ${verify.status}` : ''}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-[#1E293B] bg-[#101624] p-3">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">
          Scanner findings
        </h2>
        {findings.length === 0 ? (
          <p className="text-xs text-slate-500">No findings yet. Run the pipeline to scan the buffer.</p>
        ) : (
          <ul className="space-y-2">
            {findings.map((finding) => (
              <li key={finding.id} className="rounded border border-[#1E293B] bg-[#0B0F19] px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-100">{finding.title}</span>
                  <SeverityBadge severity={finding.severity} />
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-500">
                  L{finding.line} · {finding.snippet}
                </div>
                <p className="mt-1 text-[11px] leading-4 text-slate-400">{finding.message}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {roast ? (
        <div className="rounded-lg border border-amber-400/20 bg-[#14110a] p-3">
          <div className="text-[10px] uppercase tracking-[0.16em] text-amber-300/80">Roast Agent</div>
          <p className="mt-1 text-sm font-semibold text-amber-100">{roast.headline}</p>
          <p className="mt-1 text-xs leading-5 text-amber-100/70">{roast.body}</p>
          <ul className="mt-2 space-y-1">
            {roast.bullets.map((bullet) => (
              <li key={bullet} className="text-[11px] leading-4 text-amber-50/80">
                {bullet}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function SeverityBadge({ severity }: { severity: Finding['severity'] }) {
  const tone =
    severity === 'critical'
      ? 'text-rose-300 border-rose-400/30'
      : severity === 'high'
        ? 'text-amber-300 border-amber-400/30'
        : 'text-slate-300 border-slate-500/30'
  return (
    <span className={`rounded-full border px-1.5 py-0.5 font-mono text-[10px] uppercase ${tone}`}>
      {severity}
    </span>
  )
}
