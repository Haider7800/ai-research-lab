import { useEffect, useMemo, useState } from 'react'
import { Controls } from './components/Controls'
import { GestureLog } from './components/GestureLog'
import { MissionDeck } from './components/MissionDeck'
import { RadarScope } from './components/RadarScope'
import { SpectrumCanvas } from './components/SpectrumCanvas'
import { TelemetryHud } from './components/TelemetryHud'
import { VelocityGauge } from './components/VelocityGauge'
import { WaterfallCanvas } from './components/WaterfallCanvas'
import { useRadarEngine } from './hooks/useRadarEngine'
import { MISSION_SLIDES } from './lib/slides'
import type { GestureKind } from './lib/types'

export default function App() {
  const { snapshot, engine, frameRef } = useRadarEngine()
  const [carrierHz, setCarrierHz] = useState(18500)
  const [gain, setGain] = useState(0.035)

  useEffect(() => {
    engine.setCarrier(carrierHz)
  }, [carrierHz, engine])

  useEffect(() => {
    engine.setGain(gain)
  }, [gain, engine])

  const deck = useMemo(() => deckFromLog(snapshot.log), [snapshot.log])

  const status =
    snapshot.mode === 'live' ? 'LIVE SONAR' : snapshot.mode === 'demo' ? 'DEMO MODE' : 'STANDBY'
  const badge = snapshot.lastGesture?.kind ?? (snapshot.frame?.motion ? 'TRACKING' : 'IDLE')

  return (
    <div className="mx-auto grid min-h-dvh max-w-[1440px] grid-rows-[auto_auto_minmax(0,1fr)_auto_auto] gap-2 p-2 lg:h-dvh lg:overflow-hidden">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.28em] text-[#22d3ee]">
            Continuous-wave ultrasonic sonar
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#e8eef7]">EchoRadar AI</h1>
          <p className="max-w-2xl text-[13px] leading-snug text-[#8aa0b8]">
            Contactless hand tracking from a speaker and microphone. An 18.5 kHz carrier, a 4096-point
            FFT, and Doppler sidebands become PUSH, PULL, and DOUBLE-SWIPE.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusPill label={status} active={snapshot.running} />
          <GestureBadge kind={badge} confidence={snapshot.telemetry.confidence} />
        </div>
      </header>

      <Controls
        mode={snapshot.mode}
        running={snapshot.running}
        muted={snapshot.muted}
        autoCycle={snapshot.autoCycle}
        carrierHz={carrierHz}
        gain={gain}
        onLive={() => {
          void engine.startLive()
        }}
        onDemo={() => engine.startDemo()}
        onMute={() => engine.setMuted(!snapshot.muted)}
        onStop={() => engine.stop()}
        onCarrier={setCarrierHz}
        onGain={setGain}
        onSimulate={(kind) => engine.simulate(kind)}
        onAutoCycle={() => engine.setAutoCycle(!snapshot.autoCycle)}
      />

      {snapshot.error ? (
        <div className="rounded-lg border border-[rgba(251,113,133,0.35)] bg-[rgba(251,113,133,0.08)] px-3 py-2 text-sm text-[#fb7185]">
          {snapshot.error}
        </div>
      ) : null}

      <div className="grid min-h-0 gap-2 lg:grid-cols-[250px_minmax(0,1fr)_250px]">
        <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto] gap-2">
          <div className="panel flex min-h-[180px] flex-col rounded-xl p-2">
            <div className="px-1 pb-1 text-[11px] uppercase tracking-[0.2em] text-[#8aa0b8]">
              Sonar radar scope
            </div>
            <div className="min-h-0 flex-1">
              <RadarScope frameRef={frameRef} lastGesture={snapshot.lastGesture} />
            </div>
          </div>
          <MissionDeck index={deck.index} locked={deck.locked} lastGesture={snapshot.lastGesture} />
        </div>

        <div className="grid min-h-0 grid-rows-[minmax(0,1.05fr)_minmax(0,0.95fr)] gap-2">
          <div className="panel flex min-h-[150px] flex-col rounded-xl p-2">
            <div className="flex items-center justify-between px-1 pb-1">
              <div className="text-[11px] uppercase tracking-[0.2em] text-[#8aa0b8]">
                Doppler spectrum · f0 ± 340 Hz
              </div>
              <div className="mono text-[10px] text-[#8aa0b8]">4096-pt radix-2 FFT</div>
            </div>
            <div className="min-h-0 flex-1">
              <SpectrumCanvas frameRef={frameRef} />
            </div>
          </div>
          <div className="panel flex min-h-[130px] flex-col rounded-xl p-2">
            <div className="px-1 pb-1 text-[11px] uppercase tracking-[0.2em] text-[#8aa0b8]">
              Spectrogram waterfall
            </div>
            <div className="min-h-0 flex-1 overflow-hidden rounded-md">
              <WaterfallCanvas frameRef={frameRef} />
            </div>
          </div>
        </div>

        <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] gap-2">
          <div className="panel rounded-xl px-2 py-1">
            <VelocityGauge frameRef={frameRef} velocityCmS={snapshot.telemetry.velocityCmS} />
          </div>
          <div className="min-h-0 overflow-auto">
            <TelemetryHud telemetry={snapshot.telemetry} />
          </div>
        </div>
      </div>

      <div className="grid min-h-[148px] gap-2 lg:h-[148px] lg:grid-cols-[minmax(0,1fr)_250px]">
        <GestureLog log={snapshot.log} />
        <div className="panel rounded-xl p-2 text-[11px] leading-snug text-[#8aa0b8]">
          <div className="text-[10px] uppercase tracking-[0.2em]">Physics</div>
          <div className="mono mt-1 text-[#e8eef7]">v = c · Δf / (2 f0)</div>
          <p className="mt-1">c = 343 m/s. +Δf is PUSH. −Δf is PULL. Demo uses this same FFT.</p>
          <p className="mt-1 text-[10px]">Keep gain low. Mute or Stop if needed.</p>
        </div>
      </div>

      <footer className="text-center text-[11px] tracking-[0.16em] text-[#8aa0b8]">
        EchoRadar AI · Built by Hafiz-builds-ai
      </footer>
    </div>
  )
}

function deckFromLog(log: { kind: GestureKind }[]): { index: number; locked: boolean } {
  let index = 0
  let locked = false
  for (let i = log.length - 1; i >= 0; i--) {
    const kind = log[i].kind
    if (kind === 'PUSH') {
      index = Math.min(MISSION_SLIDES.length - 1, index + 1)
      locked = false
    } else if (kind === 'PULL') {
      index = Math.max(0, index - 1)
      locked = false
    } else {
      locked = true
    }
  }
  return { index, locked }
}

function StatusPill({ label, active }: { label: string; active: boolean }) {
  return (
    <div
      data-testid="run-status"
      className="mono rounded-full px-3 py-1 text-[11px] tracking-[0.16em]"
      style={{
        color: active ? '#34d399' : '#8aa0b8',
        border: `1px solid ${active ? 'rgba(52,211,153,0.4)' : 'rgba(138,160,184,0.25)'}`,
      }}
    >
      {label}
    </div>
  )
}

function GestureBadge({
  kind,
  confidence,
}: {
  kind: GestureKind | 'TRACKING' | 'IDLE'
  confidence: number
}) {
  const color =
    kind === 'PUSH' ? '#fb7185' : kind === 'PULL' ? '#fbbf24' : kind === 'DOUBLE-SWIPE' ? '#34d399' : '#22d3ee'
  return (
    <div
      data-testid="gesture-badge"
      className="rounded-lg px-3 py-1.5 text-right"
      style={{ border: `1px solid ${color}55`, background: `${color}14` }}
    >
      <div className="text-[10px] uppercase tracking-[0.18em] text-[#8aa0b8]">Gesture</div>
      <div className="mono text-sm font-semibold" style={{ color }}>
        {kind}
        {kind !== 'IDLE' && kind !== 'TRACKING' ? ` · ${confidence.toFixed(0)}%` : ''}
      </div>
    </div>
  )
}
