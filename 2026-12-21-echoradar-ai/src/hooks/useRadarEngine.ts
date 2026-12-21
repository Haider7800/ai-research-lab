import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { RadarEngine } from '../audio/engine'
import type { DopplerFrame, EngineSnapshot } from '../lib/types'

const engine = new RadarEngine()
const lastGestureId = { current: 0 }

export function useRadarEngine(): {
  snapshot: EngineSnapshot
  engine: RadarEngine
  frameRef: MutableRefObject<DopplerFrame | null>
} {
  const [snapshot, setSnapshot] = useState<EngineSnapshot>(() => engine.snapshot())
  const frameRef = useRef<DopplerFrame | null>(snapshot.frame)
  const lastUi = useRef(0)

  useEffect(() => {
    return engine.subscribe((next) => {
      frameRef.current = next.frame
      const now = performance.now()
      const gestureChanged = (next.lastGesture?.id ?? 0) !== lastGestureId.current
      if (gestureChanged) lastGestureId.current = next.lastGesture?.id ?? 0
      if (gestureChanged || now - lastUi.current > 50 || !next.running) {
        lastUi.current = now
        setSnapshot(next)
      }
    })
  }, [])

  return { snapshot, engine, frameRef }
}
