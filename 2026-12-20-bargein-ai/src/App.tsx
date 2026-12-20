import { useEffect, useMemo, useState } from 'react'
import { Controls } from './components/Controls'
import { Oscilloscope } from './components/Oscilloscope'
import { SpeakingPanel } from './components/SpeakingPanel'
import { StateBadge } from './components/StateBadge'
import { TelemetryPanel } from './components/TelemetryPanel'
import { TranscriptLog } from './components/TranscriptLog'
import { DebateSession, type SessionView } from './debate/session'

export default function App() {
  const session = useMemo(() => new DebateSession(), [])
  const [view, setView] = useState<SessionView>(() => session.getView())

  useEffect(() => {
    session.subscribe(setView)
    return () => {
      void session.stop()
    }
  }, [session])

  return (
    <div className="flex h-full flex-col bg-zinc-950 text-zinc-100">
      <header className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-semibold tracking-tight text-zinc-50">BargeIn AI</h1>
            <span className="rounded border border-cyan-500/40 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-cyan-300">
              Full-Duplex VAD
            </span>
          </div>
          <p className="text-xs text-zinc-400">
            Real-time barge-in debate bot · acoustic VAD oscilloscope · measured turn-taking latency
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="font-mono text-[11px] text-zinc-500">
            {view.mode === 'demo' ? 'DEMO GRAPH' : view.mode === 'mic' ? 'MIC GRAPH' : 'STANDBY'}
            {view.sttSupported ? ' · STT READY' : ' · STT OPTIONAL'}
          </div>
          <StateBadge state={view.state} />
        </div>
      </header>

      {view.error ? (
        <div className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-sm text-rose-200">{view.error}</div>
      ) : null}

      <main className="grid min-h-0 flex-1 grid-cols-[1.15fr_0.85fr] gap-3 p-3">
        <section className="flex min-h-0 flex-col gap-3">
          <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-400">
                Acoustic VAD Oscilloscope
              </div>
              <div className="font-mono text-[11px] text-zinc-500">AnalyserNode · ~60 Hz · 300–3400 Hz gate</div>
            </div>
            <Oscilloscope
              waveform={view.waveform}
              dbfs={view.telemetry.dbfs}
              thresholdDb={view.thresholdDb}
              vadSpeech={view.telemetry.vadSpeech}
              state={view.state}
            />
          </div>
          <SpeakingPanel speaking={view.speaking} />
          <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3">
            <Controls
              mode={view.mode}
              topicId={view.topicId}
              params={view.params}
              onTopic={(id) => session.setTopic(id)}
              onParams={(patch) => session.setParams(patch)}
              onStartDemo={() => void session.startDemo()}
              onStartMic={() => void session.startMic()}
              onStop={() => void session.stop()}
              onSimulateBargeIn={() => session.simulateBargeIn()}
              onInjectNoise={() => session.injectCafeNoise()}
            />
          </div>
        </section>

        <section className="flex min-h-0 flex-col gap-3">
          <TelemetryPanel telemetry={view.telemetry} />
          <TranscriptLog events={view.transcript} />
        </section>
      </main>
    </div>
  )
}
