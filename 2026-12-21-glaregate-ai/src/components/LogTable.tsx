import type { LogRow } from '../types.ts'

export function LogTable({ rows }: { rows: LogRow[] }) {
  return (
    <section className="panel h-full overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1">
        <h2 className="text-[11px] font-medium tracking-wide text-slate-300">Scenario / decision log</h2>
        <span className="num text-[10px] text-slate-500">recent verdicts</span>
      </div>
      <div className="h-[calc(100%-26px)] overflow-auto">
        <table className="w-full text-left">
          <thead className="sticky top-0 bg-[#0c1322] text-[10px] uppercase tracking-[0.12em] text-slate-500">
            <tr>
              <th className="px-3 py-1 font-medium">Time</th>
              <th className="px-2 py-1 font-medium">Source</th>
              <th className="px-2 py-1 font-medium">Verdict</th>
              <th className="px-2 py-1 font-medium">Sharp</th>
              <th className="px-2 py-1 font-medium">Glare</th>
              <th className="px-2 py-1 font-medium">Skew</th>
              <th className="px-3 py-1 font-medium">ms</th>
            </tr>
          </thead>
          <tbody className="num text-[11px] text-slate-300">
            {rows.length === 0 ? (
              <tr>
                <td className="px-3 py-2 text-slate-500" colSpan={7}>
                  Waiting for the first inspected frame.
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} className="border-t border-slate-800/80">
                  <td className="px-3 py-0.5 text-slate-500">{row.time}</td>
                  <td className="max-w-[220px] truncate px-2 py-0.5">{row.source}</td>
                  <td className={`px-2 py-0.5 font-semibold ${tone(row.verdict)}`}>{row.verdict}</td>
                  <td className="px-2 py-0.5">{row.sharpness.toFixed(1)}</td>
                  <td className="px-2 py-0.5">{row.glarePct.toFixed(2)}%</td>
                  <td className="px-2 py-0.5">{row.skewDeg.toFixed(2)}°</td>
                  <td className="px-3 py-0.5">{row.latencyMs.toFixed(2)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function tone(verdict: LogRow['verdict']): string {
  if (verdict === 'PASS') return 'pass'
  if (verdict === 'WARN') return 'warn'
  return 'fail'
}
