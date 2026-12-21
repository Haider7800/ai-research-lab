import { chromium } from 'playwright'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const baseUrl = process.env.GLAREGATE_URL ?? 'http://127.0.0.1:5173'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const screenshotPath = path.join(root, 'glaregate-demo.png')

const scenarios = [
  { id: 'crisp', expect: 'PASS' },
  { id: 'blur', expect: 'REJECT' },
  { id: 'glare', expect: 'REJECT' },
  { id: 'tilt', expect: 'REJECT' },
  { id: 'dark', expect: 'REJECT' },
]

const browser = await chromium.launch({
  headless: true,
  channel: 'chrome',
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
})
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
await page.goto(baseUrl, { waitUntil: 'networkidle' })
await page.waitForSelector('[data-testid="verdict"]')

async function readNumber(id) {
  const text = await page.locator(`[data-testid="${id}"]`).innerText()
  return Number.parseFloat(text.replace(/[^\d.+-]/g, ''))
}

async function readText(id) {
  return (await page.locator(`[data-testid="${id}"]`).innerText()).trim()
}

async function sampleScenario(id) {
  await page.locator(`[data-testid="scenario-${id}"]`).click()
  await page.locator('[data-testid="reset-session"]').click()
  await page.waitForFunction(
    () => Number(document.querySelector('[data-testid="frames"]')?.textContent ?? 0) < 8,
    null,
    { timeout: 5000 },
  )
  await page.waitForFunction(
    () => Number(document.querySelector('[data-testid="frames"]')?.textContent ?? 0) > 48,
    null,
    { timeout: 15000 },
  )
  await page.waitForTimeout(250)
  const samples = []
  for (let i = 0; i < 8; i++) {
    samples.push({
      verdict: await readText('verdict'),
      tip: await readText('tip'),
      fps: await readNumber('fps'),
      live: await readNumber('lat-live'),
      avg: await readNumber('lat-avg'),
      p95: await readNumber('lat-p95'),
      sharpness: await readNumber('sharpness'),
      glare: await readNumber('glare'),
      skew: await readNumber('skew'),
      mean: await readNumber('mean-luma'),
      dark: await readNumber('dark-clip'),
      bright: await readNumber('bright-clip'),
      dr: await readNumber('dynamic-range'),
      framing: await readText('framing'),
      lap: await readNumber('stage-laplacian'),
      glareMs: await readNumber('stage-glare'),
      sobel: await readNumber('stage-sobel'),
      exposure: await readNumber('stage-exposure'),
      frames: await readNumber('frames'),
      passed: await readNumber('passed'),
      rejected: await readNumber('rejected'),
      blocked: await readNumber('blocked'),
    })
    await page.waitForTimeout(120)
  }
  return samples
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

function summarize(samples) {
  const verdicts = {}
  for (const sample of samples) verdicts[sample.verdict] = (verdicts[sample.verdict] ?? 0) + 1
  const mode = Object.entries(verdicts).sort((a, b) => b[1] - a[1])[0][0]
  const numeric = (key) => median(samples.map((sample) => sample[key]))
  return {
    verdict: mode,
    verdicts,
    tip: samples[samples.length - 1].tip,
    framing: samples[samples.length - 1].framing,
    fps: numeric('fps'),
    latencyLive: numeric('live'),
    latencyAvg: numeric('avg'),
    latencyP95: numeric('p95'),
    sharpness: numeric('sharpness'),
    glarePct: numeric('glare'),
    skewDeg: numeric('skew'),
    meanLuma: numeric('mean'),
    darkClipPct: numeric('dark'),
    brightClipPct: numeric('bright'),
    dynamicRange: numeric('dr'),
    laplacianMs: numeric('lap'),
    glareMs: numeric('glareMs'),
    sobelMs: numeric('sobel'),
    exposureMs: numeric('exposure'),
    frames: samples[samples.length - 1].frames,
    passed: samples[samples.length - 1].passed,
    rejected: samples[samples.length - 1].rejected,
    blocked: samples[samples.length - 1].blocked,
  }
}

const report = { scenarios: {}, counters: null }
for (const scenario of scenarios) {
  const samples = await sampleScenario(scenario.id)
  report.scenarios[scenario.id] = {
    expected: scenario.expect,
    ...summarize(samples),
  }
  if (scenario.id === 'glare') {
    await page.evaluate(() => {
      const aside = document.querySelector('aside')
      if (aside) aside.scrollTop = 0
      window.scrollTo(0, 0)
    })
    await page.screenshot({ path: screenshotPath, type: 'png' })
  }
}

report.screenshot = screenshotPath.pathname
report.accuracy = Object.values(report.scenarios).filter((row) => row.verdict === row.expected).length
report.counters = {
  frames: await readNumber('frames'),
  passed: await readNumber('passed'),
  rejected: await readNumber('rejected'),
  blocked: await readNumber('blocked'),
}

await writeFile(path.join(root, 'metrics.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
await browser.close()
