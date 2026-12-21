import type { StageTrace } from '../engine/types.ts'

interface PipelineTraceProps {
  stages: StageTrace[]
}

export function PipelineTrace({ stages }: PipelineTraceProps) {
  return (
    <section className="panel center-panel">
      <div className="panel-head">
        <h2>5-Stage Agent Pipeline</h2>
        <span>Live performance.now() trace</span>
      </div>
      <ol className="stages">
        {stages.map((stage) => (
          <li key={stage.id} className={`stage ${stage.status}`}>
            <div className="stage-top">
              <div className="stage-id">{stage.id}</div>
              <div>
                <h3>{stage.name}</h3>
                <p>{stage.summary}</p>
              </div>
              <div className="stage-meta">
                <span className={`badge ${stage.status}`}>{stage.status}</span>
                <code>{stage.durationMs.toFixed(3)} ms</code>
              </div>
            </div>
            {stage.id !== 5 && stage.actions.length > 0 ? (
              <ul className="actions">
                {stage.actions.map((action, index) => (
                  <li key={`${stage.id}-${action.code}-${index}`}>{action.message}</li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  )
}
