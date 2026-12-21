import { SCENARIOS } from '../engine/scenarios.ts'
import type { ScenarioDefinition } from '../engine/types.ts'

interface LeftPanelProps {
  scenarioId: string
  raw: string
  onSelect: (scenario: ScenarioDefinition) => void
  onRawChange: (value: string) => void
  onChaos: () => void
  onRun: () => void
}

export function LeftPanel({ scenarioId, raw, onSelect, onRawChange, onChaos, onRun }: LeftPanelProps) {
  return (
    <section className="panel left-panel">
      <div className="panel-head">
        <h2>Raw LLM Output</h2>
        <span>Editable tool-call buffer</span>
      </div>
      <div className="pills" role="tablist" aria-label="Built-in scenarios">
        {SCENARIOS.map((scenario) => (
          <button
            key={scenario.id}
            type="button"
            role="tab"
            aria-selected={scenario.id === scenarioId}
            className={scenario.id === scenarioId ? 'pill active' : 'pill'}
            onClick={() => onSelect(scenario)}
            title={scenario.blurb}
          >
            <b>{scenario.index}</b>
            {scenario.title}
          </button>
        ))}
      </div>
      <textarea
        className="editor"
        spellCheck={false}
        value={raw}
        onChange={(event) => onRawChange(event.target.value)}
        aria-label="Raw LLM tool-call output"
      />
      <div className="panel-actions">
        <button type="button" className="btn chaos" onClick={onChaos}>
          Inject Chaos
        </button>
        <button type="button" className="btn run" onClick={onRun}>
          Run Repair
        </button>
      </div>
    </section>
  )
}
