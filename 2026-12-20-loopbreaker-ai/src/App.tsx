import { CircuitPanel } from './components/CircuitPanel'
import { CodeEditor } from './components/CodeEditor'
import { DiffView } from './components/DiffView'
import { PipelineTrace } from './components/PipelineTrace'
import { TelemetryBar } from './components/TelemetryBar'
import { useLoopBreaker } from './hooks/useLoopBreaker'

export default function App() {
  const app = useLoopBreaker()
  const busy = app.running || app.demoRunning

  return (
    <div className="flex min-h-screen flex-col bg-[#0B0F19] text-slate-200 xl:h-full xl:overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md border border-emerald-400/30 bg-emerald-500/10 font-mono text-sm text-emerald-300">
            LB
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold tracking-tight text-white">LoopBreaker AI</h1>
              <span className="rounded-full border border-[#1E293B] px-2 py-0.5 font-mono text-[10px] text-slate-400">
                zero API keys · in-browser
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              Roast My Code / Fix My Bug · live multi-agent reliability demo
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border border-[#1E293B] bg-[#101624] p-0.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => app.setIntensity('polite')}
              className={`rounded px-2.5 py-1 text-[11px] ${
                app.intensity === 'polite' ? 'bg-slate-100 text-slate-900' : 'text-slate-400'
              }`}
            >
              Polite Senior
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => app.setIntensity('brutal')}
              className={`rounded px-2.5 py-1 text-[11px] ${
                app.intensity === 'brutal' ? 'bg-rose-400 text-slate-950' : 'text-slate-400'
              }`}
            >
              Brutal Staff Eng
            </button>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void app.runDemo()}
            className="rounded-md bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-slate-950 shadow-[0_0_24px_rgba(52,211,153,0.25)] disabled:opacity-50"
          >
            1-Click Demo Mode
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void app.runCurrent()}
            className="rounded-md border border-[#1E293B] bg-[#101624] px-3 py-1.5 text-xs font-medium text-slate-100 disabled:opacity-50"
          >
            Run Pipeline
          </button>
          {busy ? (
            <button
              type="button"
              onClick={app.stop}
              className="rounded-md border border-rose-400/40 px-3 py-1.5 text-xs text-rose-300"
            >
              Stop
            </button>
          ) : null}
        </div>
      </header>

      <TelemetryBar
        totalMs={app.lastTotalMs}
        avgMs={app.avgStageMs}
        p95Ms={app.p95StageMs}
        sampleCount={app.stageSampleCount}
        circuitState={app.circuitState}
        loopsHalted={app.loopsHalted}
        bugsFixed={app.bugsFixed}
      />

      <main className="grid flex-1 grid-cols-1 gap-3 p-3 xl:min-h-0 xl:grid-cols-[230px_minmax(0,1fr)_390px] xl:overflow-hidden">
        <aside className="flex flex-col gap-3 xl:min-h-0">
          <div className="rounded-lg border border-[#1E293B] bg-[#101624] p-3">
            <div className="mb-2 text-[10px] uppercase tracking-[0.16em] text-slate-500">
              Built-in presets
            </div>
            <div className="space-y-1.5">
              {app.presets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={busy}
                  onClick={() => app.loadPreset(preset)}
                  className={`w-full rounded-md border px-2.5 py-2 text-left ${
                    app.presetId === preset.id
                      ? 'border-emerald-400/40 bg-emerald-500/10'
                      : 'border-[#1E293B] bg-[#0B0F19] hover:border-slate-600'
                  }`}
                >
                  <div className="font-mono text-[11px] text-slate-100">{preset.filename}</div>
                  <div className="text-[11px] leading-4 text-slate-500">{preset.blurb}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-[#1E293B] bg-[#101624] p-3">
            <div className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Paste your own</div>
            <p className="mt-1 text-[11px] leading-4 text-slate-500">
              Drop Python, JavaScript, or TypeScript into the editor. Language is detected automatically.
            </p>
            <div className="mt-2 font-mono text-[11px] text-slate-400">{app.statusLine}</div>
          </div>
        </aside>

        <section className="flex min-h-[420px] min-w-0 flex-col gap-2 xl:min-h-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => app.setActivePane('source')}
              className={`rounded px-2.5 py-1 text-[11px] ${
                app.activePane === 'source' ? 'bg-slate-100 text-slate-900' : 'text-slate-400'
              }`}
            >
              Source
            </button>
            <button
              type="button"
              onClick={() => app.setActivePane('diff')}
              className={`rounded px-2.5 py-1 text-[11px] ${
                app.activePane === 'diff' ? 'bg-slate-100 text-slate-900' : 'text-slate-400'
              }`}
            >
              Diff
            </button>
            {app.verify ? (
              <span
                className={`ml-auto rounded-full border px-2 py-0.5 font-mono text-[11px] ${
                  app.verify.status === 'PASS'
                    ? 'border-emerald-400/40 text-emerald-300'
                    : 'border-rose-400/40 text-rose-300'
                }`}
              >
                Verifier {app.verify.status}
              </span>
            ) : null}
          </div>
          {app.activePane === 'source' ? (
            <CodeEditor
              filename={app.filename}
              language={app.language}
              code={app.code}
              findings={app.findings}
              disabled={busy}
              onChange={app.updateCode}
              onLanguageChange={app.setLanguageManual}
            />
          ) : (
            <DiffView
              diff={app.patch?.diff ?? []}
              onApply={app.applyPatch}
              onCopy={() => void app.copyFixed()}
              copied={app.copied}
              disabled={busy}
            />
          )}
        </section>

        <aside className="flex flex-col gap-3 xl:min-h-0 xl:overflow-auto">
          <CircuitPanel
            breaker={app.breaker}
            runaway={app.runaway}
            disabled={busy}
            onToggleRunaway={app.setRunaway}
          />
          <PipelineTrace
            stages={app.stages}
            findings={app.findings}
            roast={app.roast}
            verify={app.verify}
          />
        </aside>
      </main>

      <footer className="border-t border-[#1E293B] px-4 py-1.5 text-center text-[11px] text-slate-500">
        Built by Hafiz-builds-ai • LoopBreaker AI — Real-Time Multi-Agent Reliability Demo
      </footer>
    </div>
  )
}
