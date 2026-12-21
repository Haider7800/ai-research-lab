import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Header } from './components/Header.tsx'
import { LeftPanel } from './components/LeftPanel.tsx'
import { PipelineTrace } from './components/PipelineTrace.tsx'
import { RightPanel } from './components/RightPanel.tsx'
import { TelemetryStrip } from './components/TelemetryStrip.tsx'
import { injectChaos } from './engine/chaos.ts'
import { mean, percentile, runPipeline } from './engine/pipeline.ts'
import { SCENARIOS } from './engine/scenarios.ts'
import type { PipelineResult, ScenarioDefinition } from './engine/types.ts'
import './index.css'

const HISTORY_LIMIT = 80
const DEMO_INTERVAL_MS = 1600

function evaluateAccuracy(): { hits: number; total: number } {
  let hits = 0
  for (const scenario of SCENARIOS) {
    if (runPipeline(scenario.raw).verdict === scenario.expected) hits += 1
  }
  return { hits, total: SCENARIOS.length }
}

export default function App() {
  const [scenarioId, setScenarioId] = useState(SCENARIOS[0].id)
  const [raw, setRaw] = useState(SCENARIOS[0].raw)
  const boot = useMemo(() => runPipeline(SCENARIOS[0].raw), [])
  const [result, setResult] = useState<PipelineResult | null>(boot)
  const [history, setHistory] = useState<number[]>([boot.totalMs])
  const [retriesAvoided, setRetriesAvoided] = useState(0)
  const [demoRunning, setDemoRunning] = useState(false)
  const [accuracy, setAccuracy] = useState(() => evaluateAccuracy())
  const demoIndex = useRef(0)
  const demoTimer = useRef<number | null>(null)

  const applyResult = useCallback((nextRaw: string, countRetry: boolean) => {
    const next = runPipeline(nextRaw)
    setResult(next)
    setHistory((prev) => [...prev.slice(-(HISTORY_LIMIT - 1)), next.totalMs])
    if (countRetry && next.verdict === 'HEALED') {
      setRetriesAvoided((value) => value + 1)
    }
    return next
  }, [])

  const runCurrent = useCallback(() => {
    applyResult(raw, true)
    setAccuracy(evaluateAccuracy())
  }, [applyResult, raw])

  const selectScenario = useCallback(
    (scenario: ScenarioDefinition) => {
      setScenarioId(scenario.id)
      setRaw(scenario.raw)
      applyResult(scenario.raw, true)
    },
    [applyResult],
  )

  const handleChaos = useCallback(() => {
    const chaotic = injectChaos(raw)
    setRaw(chaotic)
    applyResult(chaotic, true)
  }, [applyResult, raw])

  const stopDemo = useCallback(() => {
    setDemoRunning(false)
    if (demoTimer.current !== null) {
      window.clearTimeout(demoTimer.current)
      demoTimer.current = null
    }
  }, [])

  const startDemo = useCallback(() => {
    stopDemo()
    setDemoRunning(true)
    demoIndex.current = 0

    const tick = () => {
      const scenario = SCENARIOS[demoIndex.current]
      setScenarioId(scenario.id)
      setRaw(scenario.raw)
      applyResult(scenario.raw, true)
      demoIndex.current += 1
      if (demoIndex.current >= SCENARIOS.length) {
        setAccuracy(evaluateAccuracy())
        setDemoRunning(false)
        demoTimer.current = null
        return
      }
      demoTimer.current = window.setTimeout(tick, DEMO_INTERVAL_MS)
    }

    tick()
  }, [applyResult, stopDemo])

  useEffect(() => {
    return () => {
      if (demoTimer.current !== null) window.clearTimeout(demoTimer.current)
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault()
        runCurrent()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [runCurrent])

  const rollingAvg = useMemo(() => mean(history), [history])
  const p95 = useMemo(() => percentile(history, 95), [history])

  return (
    <div className="app">
      <Header
        verdict={result?.verdict ?? null}
        demoRunning={demoRunning}
        onDemo={() => (demoRunning ? stopDemo() : startDemo())}
        onChaos={handleChaos}
      />
      <TelemetryStrip
        verdict={result?.verdict ?? null}
        totalMs={result?.totalMs ?? 0}
        rollingAvg={rollingAvg}
        p95={p95}
        repairsApplied={result?.repairsApplied ?? 0}
        accuracyLabel={`${accuracy.hits}/${accuracy.total}`}
        retriesAvoided={retriesAvoided}
      />
      <main className="workspace">
        <LeftPanel
          scenarioId={scenarioId}
          raw={raw}
          onSelect={selectScenario}
          onRawChange={setRaw}
          onChaos={handleChaos}
          onRun={runCurrent}
        />
        <PipelineTrace stages={result?.stages ?? []} />
        <RightPanel result={result} />
      </main>
    </div>
  )
}
