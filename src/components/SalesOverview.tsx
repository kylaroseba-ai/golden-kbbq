// DASH-2: sales at a glance — receipts, net sales, average sale (vs the period before), a net-sales bar chart
// (per hour today, per day for 7 / 30 days), top items and payment methods. One series in the brand gold;
// thin bars with a rounded top, hairline grid, the highest bar labelled, a tooltip on hover/tap, and a table.
import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { useRpc } from '../lib/hooks'
import { peso } from '../lib/format'
import { Card, CardTitle, ErrorBox, Tabs } from './ui'

const M: Record<string, string> = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', card: 'Card', bank: 'Bank transfer' }
const short = (v: number) => (v >= 1000 ? `₱${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `₱${Math.round(v)}`)
const hourLabel = (h: number) => `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`
const dayLabel = (d: string) => new Date(`${d}T12:00:00+08:00`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })

function Change({ now, prev }: { now: number; prev: number }) {
  if (!prev) return <span className="text-silver">—</span>
  const pct = ((now - prev) / prev) * 100
  return <span className={pct >= 0 ? 'text-ok' : 'text-bad'}>{pct >= 0 ? '▲' : '▼'} {Math.abs(pct).toFixed(0)}%</span>
}

export function SalesOverview() {
  const auth = useAuth()
  const [range, setRange] = useState<'today' | 'week' | 'month'>('today')
  const r = useRpc<any>('get_sales_overview', { p_branch: auth.branchId, p_range: range }, { refetchInterval: 60_000 })
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const d = r.data
  const prevLabel = range === 'today' ? 'vs yesterday' : range === 'week' ? 'vs the 7 days before' : 'vs the 30 days before'
  const series: any[] = d?.series ?? []
  const max = Math.max(1, ...series.map((x) => Number(x.net)))
  const top = series.reduce((a, x, i) => (Number(x.net) > Number(series[a]?.net ?? -1) ? i : a), 0)
  const label = (x: any) => (range === 'today' ? hourLabel(Number(x.key)) : dayLabel(x.key))
  // plot geometry (viewBox units)
  const W = 720, H = 220, L = 44, R = 8, T = 16, B = 26
  const band = (W - L - R) / Math.max(1, series.length), bw = Math.min(24, band - 2)
  const y = (v: number) => T + (H - T - B) * (1 - v / max)
  const ticks = [0, max / 2, max]
  const now = d?.now ?? { bills: 0, net: 0 }, prev = d?.prev ?? { bills: 0, net: 0 }
  const avg = now.bills ? now.net / now.bills : 0, pavg = prev.bills ? prev.net / prev.bills : 0
  const payTotal = Object.values(d?.payments ?? {}).reduce((a: number, v: any) => a + Number(v), 0)

  return (
    <Card className="mb-6">
      <CardTitle right={<Tabs value={range} onChange={setRange} items={[['today', 'Today'], ['week', '7 days'], ['month', '30 days']]} />}>Sales</CardTitle>
      <ErrorBox error={r.error} />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
        {[['Net sales', peso(now.net), <Change now={Number(now.net)} prev={Number(prev.net)} />],
          ['Receipts', String(now.bills), <Change now={Number(now.bills)} prev={Number(prev.bills)} />],
          ['Average sale', peso(avg), <Change now={avg} prev={pavg} />]].map(([k, v, c]: any) => (
          <div key={k} className="rounded-xl bg-charcoal-800 border border-charcoal-700 p-3">
            <div className="label">{k}</div><div className="font-display text-2xl font-bold tabular-nums">{v}</div>
            <div className="text-xs">{c} <span className="text-silver">{prevLabel}</span></div>
          </div>))}
      </div>

      <div className="flex items-center justify-between mb-1">
        <div className="text-sm text-silver">Net sales {range === 'today' ? 'per hour, today' : 'per day'}</div>
        <button className="text-xs text-silver underline" onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show as table'}</button>
      </div>
      {table ? (
        <table className="w-full text-sm mb-4"><thead><tr className="label text-left"><th className="py-1">{range === 'today' ? 'Hour' : 'Day'}</th><th className="text-right">Receipts</th><th className="text-right">Net sales</th></tr></thead>
          <tbody>{series.map((x) => <tr key={x.key} className="border-t border-charcoal-800"><td className="py-1">{label(x)}</td><td className="text-right tabular-nums">{x.bills}</td><td className="text-right tabular-nums">{peso(x.net)}</td></tr>)}</tbody></table>
      ) : (
        <div className="relative mb-4" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={`Net sales ${range === 'today' ? 'per hour today' : 'per day'}; highest ${series[top] ? `${label(series[top])} ${peso(series[top].net)}` : 'none'}`}>
            {ticks.map((v, i) => <g key={i}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#2a2620" strokeWidth={1} />
              <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="#a39a88">{short(v)}</text></g>)}
            {series.map((x, i) => {
              const v = Number(x.net), cx = L + band * i + band / 2, top_ = y(v), h = H - B - top_
              return (
                <g key={x.key}>
                  {v > 0 && <path d={`M${cx - bw / 2},${H - B} V${top_ + Math.min(4, h)} Q${cx - bw / 2},${top_} ${cx - bw / 2 + Math.min(4, h)},${top_} H${cx + bw / 2 - Math.min(4, h)} Q${cx + bw / 2},${top_} ${cx + bw / 2},${top_ + Math.min(4, h)} V${H - B} Z`}
                    fill="#d4b062" opacity={hover == null || hover === i ? 1 : 0.55} />}
                  {i === top && v > 0 && <text x={cx} y={top_ - 4} textAnchor="middle" fontSize={11} fill="#ece6da">{short(v)}</text>}
                  {(series.length <= 14 || i % Math.ceil(series.length / 10) === 0) && <text x={cx} y={H - 8} textAnchor="middle" fontSize={11} fill="#a39a88">{label(x)}</text>}
                  {/* hit target: the whole column */}
                  <rect x={L + band * i} y={T} width={band} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
                </g>)
            })}
            <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke="#3a352c" strokeWidth={1} />
          </svg>
          {hover != null && series[hover] && (
            <div className="absolute pointer-events-none rounded-lg bg-charcoal-800 border border-charcoal-700 px-3 py-2 text-xs shadow-lg"
              style={{ left: `${((L + band * hover + band / 2) / W) * 100}%`, top: 0, transform: 'translateX(-50%)' }}>
              <div className="font-semibold">{label(series[hover])}</div>
              <div className="tabular-nums">{peso(series[hover].net)} · {series[hover].bills} receipt{Number(series[hover].bills) === 1 ? '' : 's'}</div>
            </div>)}
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-4">
        <div>
          <div className="label mb-2">Top items</div>
          {(d?.top_items ?? []).length === 0 && <p className="text-sm text-silver">No sales yet.</p>}
          {(d?.top_items ?? []).map((x: any) => (
            <div key={x.name} className="flex justify-between text-sm py-1 border-b border-charcoal-800"><span className="truncate pr-2">{Number(x.qty)}× {x.name}</span><span className="tabular-nums">{peso(x.net)}</span></div>))}
        </div>
        <div>
          <div className="label mb-2">Payments</div>
          {payTotal === 0 && <p className="text-sm text-silver">No payments yet.</p>}
          {Object.entries(d?.payments ?? {}).sort((a: any, b: any) => b[1] - a[1]).map(([m, v]: any) => (
            <div key={m} className="flex justify-between text-sm py-1 border-b border-charcoal-800"><span>{M[m] ?? m}</span>
              <span className="tabular-nums">{peso(v)} <span className="text-silver">· {Math.round((Number(v) / payTotal) * 100)}%</span></span></div>))}
        </div>
      </div>
    </Card>
  )
}
