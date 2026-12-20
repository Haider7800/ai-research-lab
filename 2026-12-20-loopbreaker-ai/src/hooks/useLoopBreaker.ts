import { useCallback, useMemo, useRef, useState } from 'react'
import { DEFAULT_PRESET, PRESETS } from '../data/presets'
import { detectLanguage } from '../engine/language'
import { runPipeline } from '../engine/pipeline'
import { average, percentile } from '../engine/telemetry'
import type {
  AgentId,
  BreakerSnapshot,
  CircuitState,
  Finding,
  Language,
  PatchResult,
  PipelineResult,
  Preset,
  RoastIntensity,
  RoastResult,
  StageStatus,
  VerifyResult,
} from '../types'

export interface StageView {
  id: AgentId
  label: string
  status: StageStatus
  latencyMs: number | null
  detail: string
  iteration?: number
}

const STAGE_LABELS: Record<AgentId, string> = {
  scanner: 'Scanner Agent',
  roast: 'Roast Agent',
  patch: 'Patch Agent',
  verifier: 'Verifier Agent',
}

function idleStages(): StageView[] {
  return (Object.keys(STAGE_LABELS) as AgentId[]).map((id) => ({
    id,
    label: STAGE_LABELS[id],
    status: 'idle',
    latencyMs: null,
    detail: 'Waiting',
  }))
}

const IDLE_BREAKER: BreakerSnapshot = {
  state: 'CLOSED',
  consecutiveFailures: 0,
  hashes: [],
  history: [],
  tripTimeMs: null,
  iterationsHalted: 0,
  reason: null,
  tokensSaved: 0,
  oscillation: false,
}

export function useLoopBreaker() {
  const [presetId, setPresetId] = useState(DEFAULT_PRESET.id)
  const [filename, setFilename] = useState(DEFAULT_PRESET.filename)
  const [language, setLanguage] = useState<Language>(DEFAULT_PRESET.language)
  const [code, setCode] = useState(DEFAULT_PRESET.code)
  const [intensity, setIntensity] = useState<RoastIntensity>('brutal')
  const [runaway, setRunaway] = useState(false)
  const [running, setRunning] = useState(false)
  const [demoRunning, setDemoRunning] = useState(false)
  const [findings, setFindings] = useState<Finding[]>([])
  const [roast, setRoast] = useState<RoastResult | null>(null)
  const [patch, setPatch] = useState<PatchResult | null>(null)
  const [verify, setVerify] = useState<VerifyResult | null>(null)
  const [stages, setStages] = useState<StageView[]>(idleStages)
  const [breaker, setBreaker] = useState<BreakerSnapshot>(IDLE_BREAKER)
  const [lastTotalMs, setLastTotalMs] = useState<number | null>(null)
  const [stageLatencies, setStageLatencies] = useState<number[]>([])
  const [loopsHalted, setLoopsHalted] = useState(0)
  const [bugsFixed, setBugsFixed] = useState(0)
  const [activePane, setActivePane] = useState<'source' | 'diff'>('source')
  const [copied, setCopied] = useState(false)
  const [statusLine, setStatusLine] = useState('Ready — paste code or fire 1-Click Demo Mode.')

  const abortRef = useRef(false)
  const runningRef = useRef(false)

  const avgStageMs = useMemo(() => average(stageLatencies), [stageLatencies])
  const p95StageMs = useMemo(() => percentile(stageLatencies, 95), [stageLatencies])

  const loadPreset = useCallback((preset: Preset) => {
    setPresetId(preset.id)
    setFilename(preset.filename)
    setLanguage(preset.language)
    setCode(preset.code)
    setFindings([])
    setRoast(null)
    setPatch(null)
    setVerify(null)
    setStages(idleStages())
    setBreaker(IDLE_BREAKER)
    setActivePane('source')
    setStatusLine(`Loaded ${preset.filename}`)
  }, [])

  const updateCode = useCallback((next: string) => {
    setCode(next)
    setPresetId('custom')
    setFilename((current) => (current.startsWith('untitled') ? current : 'untitled.paste'))
    setLanguage(detectLanguage(next))
  }, [])

  const setLanguageManual = useCallback((next: Language) => {
    setLanguage(next)
    setPresetId('custom')
  }, [])

  const stop = useCallback(() => {
    abortRef.current = true
    setStatusLine('Stopping pipeline…')
  }, [])

  const execute = useCallback(
    async (source: string, lang: Language, simulateRunaway: boolean, roastIntensity: RoastIntensity) => {
      if (runningRef.current) return null
      runningRef.current = true
      abortRef.current = false
      setRunning(true)
      setFindings([])
      setRoast(null)
      setPatch(null)
      setVerify(null)
      setStages(idleStages())
      setBreaker(IDLE_BREAKER)
      setActivePane('source')
      setStatusLine(simulateRunaway ? 'Simulating runaway Patch → Verifier retries…' : 'Pipeline running…')

      try {
        const result = await runPipeline(
          {
            code: source,
            language: lang,
            intensity: roastIntensity,
            runaway: simulateRunaway,
          },
          {
            shouldAbort: () => abortRef.current,
            onStageStart: (stage, iteration) => {
              setStages((current) =>
                current.map((item) =>
                  item.id === stage
                    ? {
                        ...item,
                        status: 'running',
                        iteration,
                        detail: iteration ? `Retry ${iteration}` : 'Running',
                      }
                    : item,
                ),
              )
            },
            onStageDone: (stage, latencyMs, iteration) => {
              setStageLatencies((current) => [...current, latencyMs])
              setStages((current) =>
                current.map((item) =>
                  item.id === stage
                    ? {
                        ...item,
                        status: 'done',
                        latencyMs,
                        iteration,
                        detail: iteration ? `Retry ${iteration}` : 'Complete',
                      }
                    : item,
                ),
              )
            },
            onFindings: setFindings,
            onRoast: setRoast,
            onPatch: (nextPatch) => {
              setPatch(nextPatch)
              setActivePane('diff')
            },
            onVerify: setVerify,
            onBreaker: setBreaker,
          },
        )

        setLastTotalMs(result.totalLatencyMs)
        if (result.halted) {
          setLoopsHalted((count) => count + 1)
          setStages((current) =>
            current.map((item) =>
              item.id === 'patch' || item.id === 'verifier'
                ? { ...item, status: 'halted', detail: 'Halted by breaker' }
                : item,
            ),
          )
          setStatusLine(
            `Circuit breaker tripped in ${result.breaker.tripTimeMs?.toFixed(2) ?? '—'} ms after oscillating retries.`,
          )
        } else if (result.verify.status === 'PASS') {
          const fixed = result.findings.filter((finding) => finding.severity === 'critical' || finding.severity === 'high').length
          setBugsFixed((count) => count + Math.max(fixed, result.findings.length > 0 ? 1 : 0))
          setStatusLine(`Verifier PASS · pipeline ${result.totalLatencyMs.toFixed(2)} ms`)
        } else {
          setStages((current) =>
            current.map((item) =>
              item.id === 'verifier' ? { ...item, status: 'failed', detail: 'FAIL' } : item,
            ),
          )
          setStatusLine(result.verify.reason)
        }
        return result
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          setStatusLine('Pipeline aborted.')
          return null
        }
        const message = error instanceof Error ? error.message : 'Pipeline failed'
        setStatusLine(message)
        return null
      } finally {
        runningRef.current = false
        setRunning(false)
      }
    },
    [],
  )

  const runCurrent = useCallback(async () => {
    return execute(code, language, runaway, intensity)
  }, [code, execute, intensity, language, runaway])

  const runDemo = useCallback(async () => {
    if (runningRef.current || demoRunning) return
    setDemoRunning(true)
    abortRef.current = false
    setRunaway(false)
    try {
      for (const preset of PRESETS) {
        if (abortRef.current) break
        loadPreset(preset)
        setStatusLine(`Demo · ${preset.filename}`)
        await wait(180)
        const result = await execute(preset.code, preset.language, false, intensity)
        if (!result || abortRef.current) break
        await wait(520)
      }
      if (!abortRef.current) {
        const finale = PRESETS[0]
        loadPreset(finale)
        setRunaway(true)
        setStatusLine('Demo finale · simulating a runaway retry loop')
        await wait(220)
        await execute(finale.code, finale.language, true, intensity)
      }
    } finally {
      setDemoRunning(false)
    }
  }, [demoRunning, execute, intensity, loadPreset])

  const applyPatch = useCallback(() => {
    if (!patch?.patched) return
    const cleaned = patch.patched
      .split('\n')
      .filter((line) => !/loopbreaker-candidate:(alpha|beta)/.test(line))
      .join('\n')
    setCode(cleaned.endsWith('\n') ? cleaned : `${cleaned}\n`)
    setActivePane('source')
    setStatusLine('Patch applied to the editor.')
  }, [patch])

  const copyFixed = useCallback(async () => {
    if (!patch?.patched) return
    const cleaned = patch.patched
      .split('\n')
      .filter((line) => !/loopbreaker-candidate:(alpha|beta)/.test(line))
      .join('\n')
    await navigator.clipboard.writeText(cleaned)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }, [patch])

  return {
    presets: PRESETS,
    presetId,
    filename,
    language,
    code,
    intensity,
    runaway,
    running,
    demoRunning,
    findings,
    roast,
    patch,
    verify,
    stages,
    breaker,
    lastTotalMs,
    avgStageMs,
    p95StageMs,
    stageSampleCount: stageLatencies.length,
    loopsHalted,
    bugsFixed,
    activePane,
    copied,
    statusLine,
    circuitState: breaker.state as CircuitState,
    loadPreset,
    updateCode,
    setLanguageManual,
    setIntensity,
    setRunaway,
    setActivePane,
    runCurrent,
    runDemo,
    stop,
    applyPatch,
    copyFixed,
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

export type LoopBreakerController = ReturnType<typeof useLoopBreaker>
export type { PipelineResult }
