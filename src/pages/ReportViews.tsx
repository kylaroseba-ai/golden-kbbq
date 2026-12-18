// REPORTS-2: redesigned report screens (Kyla's designs, Dec 18): Sales summary, Average ingredient cost, Weekly usage
// tracker, Waste summary, Variance report, Refill analytics. Payroll hours and Attendance keep the plain layout.
// Each view takes the report's own data (d), the extra numbers from report_extras (x), and for Sales the previous period.
import { useState, type ReactNode } from 'react'
import { BLUE, GOLD, MAGENTA, PaymentsByMethod, Tile, VIOLET } from '../components/DashCharts'
import { Columns, Diverging, DotPlot, Empty, HBars, Heatmap, Legend, Lines, ORANGE, Panel, SERIES, SignedColumns, Sparkline, Stacked, Table, kshort } from '../components/ReportCharts'
import { manilaDate, peso } from '../lib/format'
import { deviceNow } from '../lib/hooks'

const N = (v: unknown) => Number(v ?? 0) || 0
const P = (v: number) => peso(v)
const Pk = (v: number) => `₱${kshort(v)}`
const Psign = (v: number) => `${v < 0 ? '−' : v > 0 ? '+' : ''}₱${Math.abs(Math.round(v)).toLocaleString('en-PH')}`
const pct = (a: number, b: number) => (b ? ((a - b) / Math.abs(b)) * 100 : null)
const day = (iso: string) => new Date(`${iso}T12:00:00+08:00`)
const fmtDay = (iso: string, o: Intl.DateTimeFormatOptions) => day(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', ...o })
const md = (iso: string) => fmtDay(iso, { month: 'short', day: 'numeric' })
const addDays = (iso: string, n: number) => { const t = day(iso); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) }
const daysBetween = (a: string, b: string) => Math.round((day(b).getTime() - day(a).getTime()) / 86400000) + 1
const range = (from: string, to: string) => Array.from({ length: Math.max(0, Math.min(62, daysBetween(from, to))) }, (_, i) => addDays(from, i))
/** sum a value per key, biggest first */
const sumBy = <T,>(rows: T[], key: (r: T) => string, val: (r: T) => number): [string, number][] => {
  const m = new Map<string, number>()
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + val(r))
  return [...m.entries()].sort((a, b) => b[1] - a[1])
}
const label = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
const kg = (v: number, unit: string) => (unit === 'g' ? `${(v / 1000).toLocaleString('en-PH', { maximumFractionDigits: 1 })} kg` : `${Math.round(v).toLocaleString('en-PH')} ${unit === 'pc' ? '' : unit}`.trim())
const Delta = ({ now, prev, money }: { now: number; prev: number; money?: boolean }) => {
  const p = pct(now, prev)
  if (p == null) return <span className="text-silver">no earlier data</span>
  return <span><span className={p >= 0 ? 'text-ok' : 'text-bad'}>{p >= 0 ? '▲' : '▼'} {Math.abs(Math.round(p))}%</span> <span className="text-silver">vs {money ? P(prev) : prev.toLocaleString('en-PH')} prev.</span></span>
}
const Small = ({ label: l, value }: { label: string; value: ReactNode }) => (
  <div className="px-4 py-3 border-charcoal-700 [&:not(:last-child)]:border-r"><div className="label">{l}</div><div className="font-bold tabular-nums mt-0.5">{value}</div></div>
)
const Pill = ({ children, tone }: { children: ReactNode; tone: 'up' | 'down' | 'none' | 'info' }) => (
  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${tone === 'up' ? 'bg-warn-bg text-warn' : tone === 'down' ? 'bg-ok-bg text-ok' : tone === 'info' ? 'bg-[#13233a] text-[#7fb3f0]' : 'bg-charcoal-800 text-silver'}`}>{children}</span>
)

// ───────── Sales summary ─────────
export function SalesView({ d, prev, x, from, to, prevFrom, setRange }: { d: any; prev: any; x: any; from: string; to: string; prevFrom: string; setRange: (days: number) => void }) {
  const [asTable, setAsTable] = useState(false)
  const [itemsBy, setItemsBy] = useState<'qty' | 'net'>('qty')
  const sum = (o: any, k: string) => (o?.days ?? []).reduce((a: number, r: any) => a + N(r[k]), 0)
  const net = sum(d, 'net'), pax = sum(d, 'pax'), tables = sum(d, 'sessions'), pnet = sum(prev, 'net'), ppax = sum(prev, 'pax')
  const avg = pax ? net / pax : 0, pavg = ppax ? pnet / ppax : 0
  const to_ = d?.by_channel?.take_out
  const len = daysBetween(from, to)
  const cur = range(from, to), old = range(prevFrom, addDays(prevFrom, len - 1))
  const byDay = (o: any) => new Map<string, any>((o?.days ?? []).map((r: any) => [String(r.business_date).slice(0, 10), r]))
  const cm = byDay(d), pm = byDay(prev)
  const curV = cur.map((k) => N(cm.get(k)?.net)), oldV = old.map((k) => N(pm.get(k)?.net))
  const cats = cur.map((k) => (len <= 8 ? `${fmtDay(k, { weekday: 'short' })} ${fmtDay(k, { day: 'numeric' })}` : fmtDay(k, { day: 'numeric' })))
  const payTotal = Object.values(d?.payments ?? {}).reduce((a: number, v) => a + N(v), 0)
  const payRows = Object.entries(d?.payments ?? {}).map(([method, v]) => ({ method, amount: N(v), receipts: N(x?.payment_counts?.[method]) }))
  const types = Object.entries(d?.pax_by_type ?? {}).map(([k, v]) => ({ k, v: N(v) })).sort((a, b) => b.v - a.v)
  const items = [...(d?.items ?? [])].sort((a, b) => N(b[itemsBy]) - N(a[itemsBy])).slice(0, 6)
  const discounts: any[] = x?.discounts ?? []
  const preset = len === 1 ? 'today' : len === 7 ? '7' : len === 30 ? '30' : ''
  // REPORTS-2b: "closed?" only on finished days after the first day with sales, and only where there's room (≤ 8 days)
  const today = manilaDate(deviceNow())
  const firstSale = cur.find((_, i) => curV[i] > 0)
  const closedHint = (i: number) => (len <= 8 && firstSale && cur[i] > firstSale && cur[i] < today && curV[i] === 0 ? 'closed?' : null)
  const hasPrev = (prev?.days ?? []).length > 0
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
        <Tile label="Net sales" value={P(net)} sub={<Delta now={net} prev={pnet} money />} />
        <Tile label="Guests" value={pax.toLocaleString('en-PH')} sub={<Delta now={pax} prev={ppax} />} />
        <Tile label="Average per guest" value={P(avg)} sub={<Delta now={avg} prev={pavg} money />} />
        <Tile label="Tables served" value={tables} sub={tables ? `${(pax / tables).toFixed(1)} guests per table` : '—'} />
        <Tile label="Take-out" value={to_ ? `${N(to_.bills)} · ${Pk(N(to_.net))}` : '0'} sub={to_ && net ? `${Math.round((N(to_.net) / net) * 100)}% of net sales` : 'No take-out orders'} />
      </div>
      <div className="rounded-2xl border border-charcoal-700 bg-charcoal-900 grid grid-cols-2 md:grid-cols-5">
        <Small label="Gross sales" value={P(sum(d, 'gross'))} /><Small label="Discounts" value={P(sum(d, 'discounts'))} /><Small label="VAT" value={P(sum(d, 'vat'))} />
        <Small label="Voided receipts" value={N(d?.voids)} /><Small label="Refill rounds · plates" value={`${N(d?.refills?.rounds)} · ${N(d?.refills?.plates)}`} />
      </div>
      <Panel title="Net sales per day" sub="This period vs the one before. Hover a bar for the amount." right={
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex rounded-xl border border-charcoal-700 overflow-hidden text-sm">{[['today', 'Today', 1], ['7', '7 days', 7], ['30', '30 days', 30]].map(([k, l, n]) => (
            <button key={k as string} onClick={() => setRange(n as number)} className={`px-3 h-9 ${preset === k ? 'bg-gold-700/40 text-gold-200 font-semibold' : 'text-silver'}`}>{l}</button>))}</div>
          <Legend items={[{ name: `${md(from)}–${md(to)}`, color: GOLD }, ...(hasPrev ? [{ name: `${md(prevFrom)}–${md(addDays(prevFrom, len - 1))}`, color: BLUE }] : [])]} />
          {!hasPrev && <span className="text-xs text-silver">No sales data for {md(prevFrom)}–{md(addDays(prevFrom, len - 1))}</span>}
          <button className="text-xs text-gold-300 underline" onClick={() => setAsTable(!asTable)}>{asTable ? 'Show as chart' : 'Show as table'}</button>
        </div>}>
        {asTable ? <Table head={['Day', 'This period', 'Before']} align={['l', 'r', 'r']} rows={cur.map((k, i) => [fmtDay(k, { weekday: 'short', month: 'short', day: 'numeric' }), P(curV[i]), P(oldV[i] ?? 0)])} />
          : <Columns cats={cats} series={[{ name: 'This period', color: GOLD, values: curV }, ...(hasPrev ? [{ name: 'Before', color: BLUE, values: oldV }] : [])]} fmt={(v) => `₱${kshort(v)}`}
            note={closedHint}
            tip={(i) => <><b>{fmtDay(cur[i], { weekday: 'short', month: 'short', day: 'numeric' })}</b> · {curV[i] ? P(curV[i]) : cur[i] >= today ? 'day not finished' : 'No sales'}{hasPrev && <span className="text-silver"> · before {P(oldV[i] ?? 0)}</span>}</>} />}
      </Panel>
      <div className="grid lg:grid-cols-[1.4fr_1fr] gap-4">
        <Panel title="Busiest hours" sub="Average guests seated per hour, last 4 weeks. Use it for staffing and meat prep." right={
          <div className="flex items-center gap-1.5 text-[11px] text-silver">Fewer{[0.25, 0.45, 0.65, 0.85, 1].map((o) => <i key={o} className="inline-block w-4 h-2.5 rounded-sm" style={{ background: `rgba(212,176,98,${o})` }} />)}More</div>}>
          {(x?.heatmap ?? []).length ? <Heatmap cells={x.heatmap} hours={[11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]} /> : <Empty>No closed tables in the last 4 weeks.</Empty>}
        </Panel>
        {payTotal > 0 ? <PaymentsByMethod rows={payRows} /> : <Panel title="Payments by method"><Empty>No payments in this period.</Empty></Panel>}
      </div>
      <div className="grid lg:grid-cols-[1fr_1.4fr] gap-4">
        <Panel title="Guests by type" sub={`${pax} guests · discounts apply to the guests marked below`}>
          {types.length ? <HBars labelWidth="w-32" rows={types.map((t) => ({ label: t.k, value: t.v, text: `${t.v} · ${pax ? Math.round((t.v / pax) * 100) : 0}%` }))} /> : <Empty>No guests.</Empty>}
          <div className="border-t border-charcoal-800 mt-4 pt-3 text-sm space-y-1">
            <div className="flex justify-between"><span className="text-silver">Discounts given</span><b>{P(sum(d, 'discounts'))}</b></div>
            {discounts.map((r) => <div key={r.name} className="flex justify-between"><span>{r.name}</span><span className="tabular-nums">{P(N(r.amount))}</span></div>)}
          </div>
        </Panel>
        <Panel title="Items sold" sub={`Top items by ${itemsBy === 'qty' ? 'quantity' : 'net sales'} · quantity and net sales on the right`} right={
          <select className="rounded-xl bg-charcoal-800 border border-charcoal-700 h-9 px-2 text-sm" value={itemsBy} onChange={(e) => setItemsBy(e.target.value as 'qty' | 'net')}>
            <option value="qty">By quantity</option><option value="net">By net sales</option></select>}>
          {items.length ? <HBars labelWidth="w-44" rows={items.map((i) => ({ label: i.name, value: N(i[itemsBy]), text: <>{N(i.qty)} · <span className="text-silver">{P(N(i.net))}</span></> }))} /> : <Empty>No items sold.</Empty>}
        </Panel>
      </div>
      <Panel title="Sales by day">
        <Table head={['Date', 'Tables', 'Guests', 'Gross (₱)', 'Discounts (₱)', 'Net (₱)', 'VAT (₱)']} align={['l', 'r', 'r', 'r', 'r', 'r', 'r']}
          rows={(d?.days ?? []).map((r: any) => [fmtDay(String(r.business_date).slice(0, 10), { weekday: 'short', month: 'short', day: 'numeric' }), N(r.sessions), N(r.pax), P(N(r.gross)), P(N(r.discounts)), P(N(r.net)), P(N(r.vat))])}
          total={['TOTAL', tables, pax, P(sum(d, 'gross')), P(sum(d, 'discounts')), P(net), P(sum(d, 'vat'))]} />
      </Panel>
    </div>
  )
}

// ───────── Average ingredient cost ─────────
export function AvgCostView({ d, x }: { d: any[]; x: any }) {
  const rows = d ?? []
  const spent = rows.reduce((a, r) => a + N(r.spent), 0)
  const names = [...new Set(rows.map((r) => r.name))]
  const suppliers = [...new Set(rows.map((r) => r.supplier).filter((s) => s && s !== '—'))]
  const perItem = names.map((n) => {
    const rs = rows.filter((r) => r.name === n)
    const tr = rs.flatMap((r) => r.trend ?? []).sort((a: any, b: any) => String(a.date).localeCompare(String(b.date)))
    const first = N(tr[0]?.price), last = N(tr[tr.length - 1]?.price)
    return { name: n, spent: rs.reduce((a, r) => a + N(r.spent), 0), first, last, change: first ? ((last - first) / first) * 100 : 0, unit: rs[0]?.count_unit ?? '' }
  })
  const ups = perItem.filter((p) => p.change > 3).sort((a, b) => b.change - a.change)
  const bySpend = [...perItem].sort((a, b) => b.spent - a.spent)
  const top = bySpend.slice(0, 7), rest = bySpend.slice(7)
  const core = (bySpend.filter((p) => /\(frozen\)/i.test(p.name)).length >= 2 ? bySpend.filter((p) => /\(frozen\)/i.test(p.name)) : bySpend).slice(0, 3)
  const weekly: any[] = x?.weekly ?? []
  const weeks = [...new Set(weekly.map((w) => String(w.week).slice(0, 10)))].sort()
  const multi = names.map((n) => ({ n, rs: rows.filter((r) => r.name === n && r.supplier !== '—') })).filter((g) => g.rs.length >= 2)
    .sort((a, b) => b.rs.reduce((s, r) => s + N(r.spent), 0) - a.rs.reduce((s, r) => s + N(r.spent), 0)).slice(0, 3)
  if (!rows.length) return <Empty>No deliveries received in this period.</Empty>
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label="Total spent" value={P(spent)} sub={`From ${N(x?.deliveries)} deliveries`} />
        <Tile label="Items bought" value={names.length} sub={x?.items_on_list ? `of ${x.items_on_list} items on the list` : ''} />
        <Tile label="Suppliers" value={suppliers.length} sub={suppliers.slice(0, 3).join(', ')} />
        <Tile label="Prices that went up" value={<span className={ups.length ? 'text-warn' : ''}>{ups.length}</span>} sub="More than 3% vs start of period" />
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Price trend · core items" sub="Weighted average ₱ per counting unit, by week" right={<Legend items={core.map((c, i) => ({ name: c.name.replace(' (frozen)', ''), color: SERIES[i] }))} />}>
          {weeks.length >= 1 ? <Lines W={460} H={220} cats={weeks.map(md)} fmt={(v) => `₱${Math.round(v)}`}
            series={core.map((c, i) => ({ name: c.name.replace(' (frozen)', ''), color: SERIES[i], values: weeks.map((w) => { const r = weekly.find((q) => q.name === c.name && String(q.week).slice(0, 10) === w); return r ? N(r.price) : null }) }))} />
            : <Empty>Not enough deliveries for a trend.</Empty>}
        </Panel>
        <Panel title="Where the money went" sub={`Total spent by item · top ${top.length}`}>
          <HBars labelWidth="w-44" rows={[...top.map((p) => ({ label: p.name, value: p.spent, text: P(p.spent) })),
            ...(rest.length ? [{ label: `${rest.length} other items`, value: rest.reduce((a, p) => a + p.spent, 0), text: P(rest.reduce((a, p) => a + p.spent, 0)), muted: true }] : [])]} />
        </Panel>
        <Panel title="Prices that went up" sub="First price in the period → latest price">
          {ups.length ? <HBars labelWidth="w-40" color={ORANGE} rows={ups.slice(0, 6).map((p) => ({ label: p.name, value: p.change, text: <span className="text-warn">▲ {p.change.toFixed(1)}%</span>, title: `${P(p.first)} → ${P(p.last)} per ${p.unit}` }))} />
            : <Empty>No price went up more than 3%.</Empty>}
        </Panel>
        <Panel title="Same item, different suppliers" sub="Weighted ₱ per counting unit · the cheaper supplier is marked">
          {multi.length ? <DotPlot fmt={(v) => `₱${Math.round(v)}`} groups={multi.map((g) => ({ label: g.n, dots: g.rs.map((r) => ({ name: r.supplier, value: N(r.weighted_avg_per_count_unit) })) }))} />
            : <Empty>Each item came from one supplier in this period.</Empty>}
        </Panel>
      </div>
      <Panel title="Average cost by item and supplier">
        <Table limit={8} head={['Item', 'Supplier', 'Bought', 'Simple avg', 'Weighted avg', 'Latest', 'Change']} align={['l', 'l', 'r', 'r', 'r', 'r', 'r']}
          rows={rows.map((r) => { const tr = [...(r.trend ?? [])].sort((a: any, b: any) => String(a.date).localeCompare(String(b.date))); const f = N(tr[0]?.price), l = N(tr[tr.length - 1]?.price), c = f ? ((l - f) / f) * 100 : 0
            return [r.name, r.supplier, `${(N(r.qty) / N(r.count_unit_factor || 1)).toLocaleString('en-PH', { maximumFractionDigits: 1 })} ${r.count_unit}`, P(N(r.simple_avg_per_count_unit)), <b key="w">{P(N(r.weighted_avg_per_count_unit))}</b>, P(l),
              Math.abs(c) < 0.05 ? <span className="text-silver">—</span> : <Pill tone={c > 3 ? 'up' : 'down'}>{c > 0 ? '▲' : '▼'} {Math.abs(c).toFixed(1)}%</Pill>] })} />
      </Panel>
    </div>
  )
}

// ───────── Weekly usage tracker ─────────
export function UsageView({ d }: { d: any[] }) {
  const rows = d ?? []
  const weeks = [...new Set(rows.map((r) => String(r.week).slice(0, 10)))].sort()
  const names = [...new Set(rows.map((r) => r.name))]
  const items = names.map((n) => {
    const rs = rows.filter((r) => r.name === n), unit = rs[0]?.base_unit ?? ''
    const used = weeks.map((w) => N(rs.find((r) => String(r.week).slice(0, 10) === w)?.actual))
    const total = used.reduce((a, b) => a + b, 0), pos = rs.reduce((a, r) => a + N(r.theoretical), 0), gap = rs.reduce((a, r) => a + N(r.gap), 0)
    const value = rs.reduce((a, r) => a + N(r.gap_value), 0)
    return { n, unit, used, total, pos, gap, value, gapPct: pos ? (-gap / pos) * 100 : 0 }
  }).filter((i) => i.total !== 0 || i.pos !== 0)
  const gapValue = -items.reduce((a, i) => a + i.value, 0)
  const over5 = items.filter((i) => Math.abs(i.gapPct) > 5)
  const grams = [...items].filter((i) => i.unit === 'g').sort((a, b) => b.total - a.total)
  const core = (grams.filter((i) => /\(frozen\)/i.test(i.n)).length >= 2 ? grams.filter((i) => /\(frozen\)/i.test(i.n)) : grams).slice(0, 3)
  const worst = [...items].filter((i) => i.pos).sort((a, b) => Math.abs(b.gapPct) - Math.abs(a.gapPct)).slice(0, 7)
  if (!rows.length) return <Empty>No stock movements in this period.</Empty>
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label="Items tracked" value={items.length} sub="With stock movements in the period" />
        <Tile label="Weeks" value={weeks.length} sub={weeks.length ? `${md(weeks[0])} – ${md(addDays(weeks[weeks.length - 1], 6))}` : ''} />
        <Tile label="Count gap value" value={<span className={gapValue < 0 ? 'text-warn' : ''}>{Psign(gapValue)}</span>} sub={gapValue < 0 ? 'Counted less than the POS says was used' : 'Counted more than the POS says was used'} />
        <Tile label="Items with gap over 5%" value={<span className={over5.length ? 'text-warn' : ''}>{over5.length}</span>} sub="Check portions, waste logging or theft" />
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Usage by week · core items" sub="Kilos used per week" right={<Legend items={core.map((c, i) => ({ name: c.n.replace(' (frozen)', ''), color: SERIES[i] }))} />}>
          {core.length ? <Columns W={460} cats={weeks.map(md)} fmt={(v) => `${kshort(v / 1000)} kg`} series={core.map((c, i) => ({ name: c.n, color: SERIES[i], values: c.used }))}
            tip={(i) => <><b>Week of {md(weeks[i])}</b>{core.map((c) => <span key={c.n}> · {c.n.replace(' (frozen)', '')} {kg(c.used[i], 'g')}</span>)}</>} /> : <Empty>No items weighed in grams.</Empty>}
        </Panel>
        <Panel title="Count gap by item" sub="Counted usage vs what the POS says was used. Shaded zone = within ±5%.">
          {worst.length ? <Diverging band={5} left="Missing stock" right="Extra stock" fmt={(v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}%`} rows={worst.map((w) => ({ label: w.n.replace(' (frozen)', ''), value: w.gapPct }))} /> : <Empty>No POS usage to compare.</Empty>}
        </Panel>
      </div>
      <Panel title="Usage by week">
        <Table limit={8} head={['Item', ...weeks.map(md), 'Trend', 'Total used', 'POS expected', 'Gap']} align={['l', ...weeks.map(() => 'r' as const), 'l', 'r', 'r', 'r']}
          rows={[...items].sort((a, b) => b.total - a.total).map((i) => [i.n, ...i.used.map((u) => kg(u, i.unit)), <Sparkline key="s" values={i.used} />, kg(i.total, i.unit), kg(i.pos, i.unit),
            i.pos ? <Pill tone={Math.abs(i.gapPct) <= 2 ? 'down' : i.gapPct < 0 ? 'up' : 'info'}>{i.gapPct > 0 ? '+' : i.gapPct < 0 ? '−' : ''}{Math.abs(i.gapPct).toFixed(1)}%</Pill> : <span className="text-silver">—</span>])} />
      </Panel>
    </div>
  )
}

// ───────── Waste summary ─────────
const REASON_COLORS = [GOLD, BLUE, MAGENTA, VIOLET]
export function WasteView({ d, x, from, to }: { d: any; x: any; from: string; to: string }) {
  const logged: any[] = d?.logged ?? [], trim: any[] = d?.prep_trim ?? []
  const value = logged.reduce((a, r) => a + N(r.value), 0)
  const staff = new Set(logged.map((r) => r.by).filter(Boolean)).size
  const share = N(x?.net_sales) ? (value / N(x.net_sales)) * 100 : null
  const trimKg = trim.reduce((a, r) => a + N(r.trim), 0) / 1000
  const byReason = sumBy(logged, (r) => r.reason, (r) => N(r.value))
  const main = byReason.slice(0, 4).map(([k]) => k)
  const colorOf = (k: string) => (main.includes(k) ? REASON_COLORS[main.indexOf(k)] : '#7a705f')
  const days = range(from, to)
  const parts = [...main, ...(byReason.length > 4 ? ['other'] : [])].map((k) => ({
    name: k === 'other' ? 'Other' : label(k), color: k === 'other' ? '#7a705f' : colorOf(k),
    values: days.map((dd) => logged.filter((r) => String(r.business_date).slice(0, 10) === dd && (k === 'other' ? !main.includes(r.reason) : r.reason === k)).reduce((a, r) => a + N(r.value), 0)),
  }))
  const byItem = sumBy(logged, (r) => r.name, (r) => N(r.value)).slice(0, 5)
  const yields = (x?.yield ?? []).map((y: any) => ({ name: String(y.name).replace(' (frozen)', ''), pct: N(y.input) ? (N(y.output) / N(y.input)) * 100 : 0 }))
  const TARGET = 90
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label="Waste entries" value={logged.length} sub={`From ${staff} staff`} />
        <Tile label="Waste value" value={<span className={share != null && share >= 2 ? 'text-warn' : ''}>{P(value)}</span>} sub={share != null ? `${share.toFixed(1)}% of net sales · goal under 2%` : 'No sales in this period'} />
        <Tile label="Prep runs with trim" value={trim.length} sub={`of ${N(x?.prep_runs)} prep runs`} />
        <Tile label="Prep trim" value={`${trimKg.toLocaleString('en-PH', { maximumFractionDigits: 1 })} kg`} sub="Cut off during prep before serving" />
      </div>
      {logged.length === 0 ? (
        <Panel title={`No waste logged ${md(from)} – ${md(to)}`}><p className="text-sm text-silver">Ask the kitchen whether waste is being written down — a restaurant serving unlimited meat almost always has some.</p></Panel>
      ) : <>
        <Panel title="Waste value by day" sub="Split by reason. Hover a day for the amounts." right={<Legend items={parts.map((p) => ({ name: p.name, color: p.color }))} />}>
          <Stacked cats={days.map((dd) => (days.length <= 8 ? `${fmtDay(dd, { weekday: 'short' })} ${fmtDay(dd, { day: 'numeric' })}` : fmtDay(dd, { day: 'numeric' })))} parts={parts} fmt={(v) => `₱${kshort(v)}`}
            tip={(i) => <><b>{fmtDay(days[i], { weekday: 'short', month: 'short', day: 'numeric' })}</b>{parts.filter((p) => p.values[i] > 0).map((p) => <span key={p.name}> · {p.name} {P(p.values[i])}</span>)}</>} />
        </Panel>
        <div className="grid lg:grid-cols-3 gap-4">
          <Panel title="By reason" sub={`${P(value)} total`}>
            <HBars labelWidth="w-28" rows={byReason.map(([k, v]) => ({ label: label(k), value: v, text: P(v), color: colorOf(k) }))} />
          </Panel>
          <Panel title="Top wasted items" sub="By value"><HBars labelWidth="w-28" rows={byItem.map(([k, v]) => ({ label: k, value: v, text: P(v) }))} /></Panel>
          <Panel title="Prep yield by cut" sub={`Usable meat after trimming. White mark = ${TARGET}% target.`}>
            {yields.length ? <div className="space-y-2">{yields.map((y: any) => (
              <div key={y.name} className="flex items-center gap-3 text-sm">
                <span className="w-28 shrink-0 truncate">{y.name}</span>
                <div className="flex-1 relative h-3 rounded-full bg-charcoal-800"><div className="h-full rounded-full" style={{ width: `${Math.min(100, y.pct)}%`, background: y.pct >= TARGET ? '#4caf7a' : ORANGE }} />
                  <div className="absolute -top-1 h-5 w-0.5 bg-[#ece6da]" style={{ left: `${TARGET}%` }} /></div>
                <span className={`w-14 text-right tabular-nums font-semibold ${y.pct >= TARGET ? 'text-ok' : 'text-warn'}`}>{Math.round(y.pct)}% {y.pct >= TARGET ? '✓' : '▼'}</span>
              </div>))}</div> : <Empty>No prep from frozen meat in this period.</Empty>}
          </Panel>
        </div>
        <Panel title="Waste log">
          <Table limit={6} head={['When', 'Item', 'Reason', 'Qty', 'Value', 'By']} align={['l', 'l', 'l', 'r', 'r', 'l']}
            rows={logged.map((r) => [md(String(r.business_date).slice(0, 10)), r.name, label(r.reason), kg(N(r.qty), r.base_unit), P(N(r.value)), r.by ?? '—'])} />
        </Panel>
      </>}
    </div>
  )
}

// ───────── Variance report ─────────
export function VarianceView({ d, x }: { d: any; x: any }) {
  const lines: any[] = d?.lines ?? [], repeat: any[] = d?.repeat_offenders ?? []
  const counts: any[] = x?.counts ?? []
  const net = lines.reduce((a, r) => a + N(r.value), 0)
  const share = N(x?.used_value) ? (Math.abs(net) / N(x.used_value)) * 100 : null
  const missing = lines.filter((l) => l.flagged && !l.reason).length
  const byItem = sumBy(lines, (r) => r.name, (r) => N(r.value))
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 8).map(([label, value]) => ({ label: label.replace(' (frozen)', ''), value }))
  const cdates = counts.map((c) => String(c.date).slice(0, 10))
  const reasonOf = (n: string) => { const rs = lines.filter((l) => l.name === n && l.reason).map((l) => l.reason as string); return rs.sort((a, b) => rs.filter((v) => v === b).length - rs.filter((v) => v === a).length)[0] }
  if (!lines.length && !counts.length) return <Empty>No counts in this period.</Empty>
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label="Lines with a difference" value={lines.length} sub={`of ${N(x?.counted_lines)} counted lines`} />
        <Tile label="Net variance value" value={<span className={net < 0 ? 'text-warn' : ''}>{Psign(net)}</span>} sub={share != null ? `${share.toFixed(1)}% of stock used · goal under 1%` : ''} />
        <Tile label="Repeat items" value={repeat.length} sub="Flagged in 2 or more counts" />
        <Tile label="Reasons missing" value={<span className={missing ? 'text-warn' : ''}>{missing}</span>} sub="Differences with no explanation" />
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Variance by item" sub="Peso value of the difference, all counts in the period">
          {byItem.length ? <Diverging left="Short (missing)" right="Over (extra)" fmt={Psign} rows={byItem} /> : <Empty>No differences.</Empty>}
        </Panel>
        <Panel title="Net variance per count" sub="Is the gap getting smaller? Hover a bar.">
          {counts.length ? <SignedColumns W={460} cats={cdates.map(md)} values={counts.map((c) => N(c.value))} fmt={Psign}
            tip={(i) => <><b>{md(cdates[i])}</b> · {label(counts[i].type)} count · {Psign(N(counts[i].value))}</>} /> : <Empty>No counts in this period.</Empty>}
        </Panel>
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Items flagged two or more times" sub="Filled dot = flagged in that count">
          {repeat.length ? <Table head={['Item', counts.length ? `${md(cdates[0])} – ${md(cdates[cdates.length - 1])}` : 'Counts', 'Total', 'Common reason']} align={['l', 'l', 'r', 'l']}
            rows={repeat.map((r) => [<b key="n">{String(r.name).replace(' (frozen)', '')}</b>,
              <span key="d" className="inline-flex gap-1">{cdates.map((cd, i) => { const hit = lines.some((l) => l.name === r.name && l.flagged && String(l.business_date).slice(0, 10) === cd)
                return <i key={i} className={`inline-block size-3 rounded-full border-2 ${hit ? '' : 'border-charcoal-600'}`} style={hit ? { background: ORANGE, borderColor: ORANGE } : {}} /> })}</span>,
              <span key="v" className={N(r.value) < 0 ? 'text-warn' : ''}>{Psign(N(r.value))}</span>,
              reasonOf(r.name) ? <Pill key="r" tone="up">{reasonOf(r.name)}</Pill> : <Pill key="r" tone="none">No reason given</Pill>])} />
            : <Empty>No item was flagged twice.</Empty>}
        </Panel>
        <Panel title="Count differences">
          <Table limit={6} head={['Count', 'Item', 'Expected', 'Counted', 'Value', 'Reason']} align={['l', 'l', 'r', 'r', 'r', 'l']}
            rows={lines.map((l) => [md(String(l.business_date).slice(0, 10)), String(l.name).replace(' (frozen)', ''), kg(N(l.expected), l.base_unit), kg(N(l.counted), l.base_unit),
              <span key="v" className={N(l.value) < 0 ? 'text-warn' : 'text-[#7fb3f0]'}>{Psign(N(l.value))}</span>, l.reason ? <span key="r" className="text-sm">{l.reason}</span> : <span key="r" className="text-silver">—</span>])} />
        </Panel>
      </div>
    </div>
  )
}

// ───────── Refill analytics ─────────
export function RefillsView({ d, x }: { d: any; x: any }) {
  const cuts: any[] = d?.by_cut ?? [], hours: any[] = d?.by_hour ?? []
  const plates = cuts.reduce((a, r) => a + N(r.plates), 0)
  const perGuest = d?.plates_per_pax != null ? N(d.plates_per_pax) : null
  const rounds = N(x?.rounds), tables = (x?.per_table ?? []).length
  const GOAL = 2.0
  const hh = Array.from({ length: 12 }, (_, i) => 11 + i)
  const hv = hh.map((h) => N(hours.find((r) => N(r.hour) === h)?.plates))
  const peak = hh[hv.indexOf(Math.max(...hv))]
  const lab = (h: number) => `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`
  const byDay: any[] = x?.by_day ?? []
  const per: any[] = x?.per_table ?? []
  const buckets = [['1–2', 1, 2], ['3–4', 3, 4], ['5–6', 5, 6], ['7–8', 7, 8], ['9+', 9, 1e9]] as const
  const bv = buckets.map(([, lo, hi]) => per.filter((p) => N(p.plates) >= lo && N(p.plates) <= hi).length)
  const big = per.filter((p) => N(p.plates) >= 9)
  if (!plates && !tables) return <Empty>No refills in this period.</Empty>
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label="Refill plates" value={plates} sub={x?.grams ? `≈ ${(N(x.grams) / 1000).toLocaleString('en-PH', { maximumFractionDigits: 1 })} kg of meat` : ''} />
        <Tile label="Plates per unlimited guest" value={<span className={perGuest != null && perGuest > GOAL ? 'text-warn' : ''}>{perGuest != null ? perGuest.toFixed(1) : '—'}</span>} sub={`Goal: ${GOAL.toFixed(1)} or less`} />
        <Tile label="Refill rounds" value={rounds} sub={tables ? `${(rounds / tables).toFixed(1)} rounds per table` : ''} />
        <Tile label="Plates per round" value={rounds ? (plates / rounds).toFixed(1) : '—'} sub="No plate limit per round" />
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Plates by hour" sub={plates ? `All days in the period. Busiest at ${peak % 12 || 12} ${peak < 12 ? 'AM' : 'PM'}.` : ''}>
          <Columns W={460} cats={hh.map(lab)} series={[{ name: 'Plates', color: GOLD, values: hv }]} fmt={(v) => `${Math.round(v)}`} topLabels tip={(i) => <><b>{lab(hh[i])}</b> · {hv[i]} plates</>} />
        </Panel>
        <Panel title="Plates by cut" sub="Which meats guests refill most">
          <HBars labelWidth="w-44" rows={cuts.map((c) => ({ label: c.name, value: N(c.plates), text: `${N(c.plates)} · ${plates ? Math.round((N(c.plates) / plates) * 100) : 0}%` }))} />
        </Panel>
        <Panel title="Plates per unlimited guest, by day" sub="Above the dashed line means guests are eating more than planned" right={<Legend items={[{ name: 'Plates per guest', color: GOLD }, { name: `Goal ${GOAL.toFixed(1)}`, color: '#a39a88', dashed: true }]} />}>
          {byDay.length ? <Lines W={460} cats={byDay.map((r) => md(String(r.date).slice(0, 10)))} goal={GOAL} minY={0} fmt={(v) => v.toFixed(1)}
            series={[{ name: 'Plates per guest', color: GOLD, values: byDay.map((r) => (N(r.guests) ? N(r.plates) / N(r.guests) : null)) }]} /> : <Empty>No unlimited tables closed in this period.</Empty>}
        </Panel>
        <Panel title="Plates per table" sub={`How many tables ate how many plates · ${tables} tables`}>
          <Columns W={460} cats={buckets.map((b) => b[0])} colorAt={(i) => (i === buckets.length - 1 ? ORANGE : undefined)} series={[{ name: 'Tables', color: GOLD, values: bv }]} fmt={(v) => `${Math.round(v)}`} topLabels tip={(i) => <><b>{buckets[i][0]} plates</b> · {bv[i]} tables</>} />
          {big.length > 0 && <p className="text-sm mt-2"><span className="text-warn font-semibold">{big.length} table{big.length === 1 ? '' : 's'} ate 9+ plates:</span> <span className="text-silver">{big.slice(0, 6).map((p) => `${md(String(p.date).slice(0, 10))} T${p.table}`).join(', ')}</span></p>}
        </Panel>
      </div>
    </div>
  )
}

export const REDESIGNED = ['report_sales_summary', 'report_avg_cost', 'report_usage', 'report_waste', 'report_variance', 'report_refills']
export const EXTRAS_KEY: Record<string, string> = { report_sales_summary: 'sales', report_avg_cost: 'avg_cost', report_waste: 'waste', report_variance: 'variance', report_refills: 'refills' }
