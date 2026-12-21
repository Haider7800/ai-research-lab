import { performance } from 'node:perf_hooks'
import { mean, percentile, runPipeline } from '../src/engine/pipeline.ts'
import { SCENARIOS } from '../src/engine/scenarios.ts'

const WARMUP = 50
const ITERATIONS = 500

function fmt(ms: number): string {
  return `${ms.toFixed(4)} ms`
}

function verifyScenarios(): boolean {
  console.log('SchemaHeal AI — scenario verification')
  console.log('────────────────────────────────────')
  let passed = 0
  for (const scenario of SCENARIOS) {
    const result = runPipeline(scenario.raw)
    const truncatedOk =
      scenario.id !== 'truncated' ||
      (typeof result.repaired === 'object' &&
        result.repaired !== null &&
        !Array.isArray(result.repaired) &&
        Array.isArray(result.repaired.affected_endpoints) &&
        result.repaired.affected_endpoints.includes('/refund'))
    const ok = result.verdict === scenario.expected && truncatedOk
    if (ok) passed += 1
    const mark = ok ? 'OK  ' : 'FAIL'
    console.log(
      `${mark}  [${scenario.index}/6] ${scenario.title.padEnd(48)} expected=${scenario.expected.padEnd(8)} got=${result.verdict.padEnd(8)} repairs=${result.repairsApplied}  ${fmt(result.totalMs)}`,
    )
    if (!ok) {
      console.log(`      escalateReason=${result.escalateReason ?? 'n/a'}`)
      console.log(`      repaired=${result.repairedText || '(none)'}`)
      for (const stage of result.stages) {
        console.log(`      stage ${stage.id} ${stage.status} ${stage.summary}`)
      }
    }
  }
  console.log(`\nAccuracy: ${passed}/6`)
  return passed === SCENARIOS.length
}

function collect(samples: number[]): { avg: number; p50: number; p95: number } {
  return { avg: mean(samples), p50: percentile(samples, 50), p95: percentile(samples, 95) }
}

function runBenchmark(): void {
  const corpus = SCENARIOS.map((scenario) => scenario.raw)
  for (let i = 0; i < WARMUP; i += 1) {
    for (const raw of corpus) runPipeline(raw)
  }

  const total: number[] = []
  const perStage: number[][] = [[], [], [], [], []]

  const benchStart = performance.now()
  for (let i = 0; i < ITERATIONS; i += 1) {
    const raw = corpus[i % corpus.length]
    const result = runPipeline(raw)
    total.push(result.totalMs)
    result.stages.forEach((stage, index) => {
      perStage[index].push(stage.durationMs)
    })
  }
  const benchEnd = performance.now()

  console.log('\nSchemaHeal AI — 500-iteration warm benchmark')
  console.log('────────────────────────────────────────────')
  const stageNames = [
    'Stage 1 Sanitize',
    'Stage 2 Balance',
    'Stage 3 Coerce',
    'Stage 4 Semantic',
    'Stage 5 Validate',
  ]
  stageNames.forEach((name, index) => {
    const stats = collect(perStage[index])
    console.log(`${name.padEnd(20)} avg=${fmt(stats.avg)}  p50=${fmt(stats.p50)}  p95=${fmt(stats.p95)}`)
  })
  const totalStats = collect(total)
  console.log(
    `${'Total pipeline'.padEnd(20)} avg=${fmt(totalStats.avg)}  p50=${fmt(totalStats.p50)}  p95=${fmt(totalStats.p95)}`,
  )
  console.log(`Wall clock for ${ITERATIONS} runs: ${fmt(benchEnd - benchStart)}`)
}

const ok = verifyScenarios()
runBenchmark()
if (!ok) {
  process.exitCode = 1
}
