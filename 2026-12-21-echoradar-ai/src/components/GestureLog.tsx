import type { GestureEvent } from '../lib/types'

export function GestureLog({ log }: { log: GestureEvent[] }) {
  return (
    <div className="panel flex h-full min-h-0 flex-col rounded-xl p-3" data-testid="gesture-log">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-[11px] uppercase tracking-[0.2em] text-[#8aa0b8]">Live gesture event log</div>
        <div className="mono text-[10px] text-[#8aa0b8]">{log.length} events</div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {log.length === 0 ? (
          <div className="text-sm text-[#8aa0b8]">No gestures yet. Start Demo Mode or Live Sonar.</div>
        ) : (
          <table className="w-full text-left text-[12px]">
            <thead className="text-[10px] uppercase tracking-[0.14em] text-[#8aa0b8]">
              <tr>
                <th className="pb-1 font-medium">Time</th>
                <th className="pb-1 font-medium">Gesture</th>
                <th className="pb-1 font-medium">Δf</th>
                <th className="pb-1 font-medium">v</th>
                <th className="pb-1 font-medium">Conf</th>
                <th className="pb-1 font-medium">FFT</th>
              </tr>
            </thead>
            <tbody className="mono">
              {log.map((event) => (
                <tr key={event.id} className="border-t border-[rgba(34,211,238,0.08)]">
                  <td className="py-1 text-[#8aa0b8]">{event.wallTime}</td>
                  <td
                    className="py-1"
                    style={{
                      color:
                        event.kind === 'PUSH' ? '#fb7185' : event.kind === 'PULL' ? '#fbbf24' : '#34d399',
                    }}
                  >
                    {event.kind}
                  </td>
                  <td className="py-1">
                    {event.dopplerHz >= 0 ? '+' : ''}
                    {event.dopplerHz.toFixed(1)} Hz
                  </td>
                  <td className="py-1">{event.velocityCmS.toFixed(1)} cm/s</td>
                  <td className="py-1">{event.confidence.toFixed(0)}%</td>
                  <td className="py-1">{event.latencyMs.toFixed(2)} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
