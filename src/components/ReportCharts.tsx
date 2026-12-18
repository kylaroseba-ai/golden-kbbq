// REPORTS-2: chart pieces for the redesigned report screens. Same look as the dashboard (DashCharts): one axis per
// chart, thin marks with rounded data ends, hairline grid, hover/tap tooltips, legends for 2+ series, text in text inks.
// Colours: the dashboard's validated categorical set; ORANGE (short / missing / price up) vs BLUE (extra) for ± charts.
import { useState, type ReactNode } from 'react'
import { BLUE, GOLD, MAGENTA, VIOLET } from './DashCharts'

export const ORANGE = '#d97f40'
export const SERIES = [GOLD, BLUE, MAGENTA, VIOLET]
const GRID = '#2a2620', MUTED = '#a39a88', INK = '#ece6da', SURFACE = '#16140f'

export const kshort = (v: number) => {
  const a = Math.abs(v), s = v < 0 ? '−' : ''
  return a >= 1e6 ? `${s}${(a / 1e6).toFixed(1)}M` : a >= 1000 ? `${s}${(a / 1000).toFixed(a >= 100000 ? 0 : 1).replace(/\.0$/, '')}k` : `${s}${Math.round(a)}`
}
const niceMax = (m: number) => { if (m <= 0) return 1; const p = 10 ** Math.floor(Math.log10(m)); const f = m / p; return ([1, 1.2, 1.6, 2, 3, 4, 5, 6, 8, 10].find((s) => f <= s) ?? 10) * p }

/** A rounded-top column path from the baseline (4px data end). */
const col = (x: number, w: number, base: number, top: number) => {
  const h = base - top, r = Math.min(4, Math.abs(h), w / 2)
  if (h <= 0) return ''
  return `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${base} Z`
}
const colDown = (x: number, w: number, base: number, bottom: number) => {
  const h = bottom - base, r = Math.min(4, Math.abs(h), w / 2)
  if (h <= 0) return ''
  return `M${x},${base} V${bottom - r} Q${x},${bottom} ${x + r},${bottom} H${x + w - r} Q${x + w},${bottom} ${x + w},${bottom - r} V${base} Z`
}

export function Panel({ title, sub, right, children, className = '' }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border border-charcoal-700 bg-charcoal-900 p-5 min-w-0 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <div className="min-w-0"><h3 className="font-bold">{title}</h3>{sub && <div className="text-xs text-silver mt-0.5">{sub}</div>}</div>
        {right}
      </div>
      {children}
    </div>
  )
}

export function Legend({ items }: { items: { name: string; color: string; dashed?: boolean }[] }) {
  return <div className="flex flex-wrap gap-3 text-xs text-silver">{items.map((i) => (
    <span key={i.name} className="inline-flex items-center gap-1.5">{i.dashed
      ? <i className="inline-block w-4 border-t-2 border-dashed" style={{ borderColor: i.color }} />
      : <i className="inline-block size-2.5 rounded-sm" style={{ background: i.color }} />}{i.name}</span>))}</div>
}

export function Tip({ x, children }: { x: number; children: ReactNode }) {
  return <div className="absolute top-0 z-10 pointer-events-none rounded-lg bg-charcoal-800 border border-charcoal-700 px-2.5 py-1.5 text-xs whitespace-nowrap"
    style={{ left: `${Math.min(88, Math.max(12, x))}%`, transform: 'translateX(-50%)' }}>{children}</div>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-charcoal-700 p-4 text-sm text-silver text-center">{children}</div>
}

/** Horizontal bars with the value on the right (one series, one colour unless a row says otherwise). */
export function HBars({ rows, max, color = GOLD, labelWidth = 'w-36' }: {
  rows: { label: ReactNode; value: number; text: ReactNode; color?: string; muted?: boolean; title?: string }[]; max?: number; color?: string; labelWidth?: string
}) {
  const m = max ?? Math.max(1e-9, ...rows.map((r) => Math.abs(r.value)))
  return (
    <div className="space-y-2">{rows.map((r, i) => (
      <div key={i} className="flex items-center gap-3 text-sm" title={r.title}>
        <span className={`${labelWidth} shrink-0 truncate`}>{r.label}</span>
        <div className="flex-1 h-3 rounded-full bg-charcoal-800 overflow-hidden">
          <div className="h-full rounded-full" style={{ width: `${Math.max(2, (Math.abs(r.value) / m) * 100)}%`, background: r.muted ? '#4a4338' : r.color ?? color }} />
        </div>
        <span className="shrink-0 text-right tabular-nums font-semibold min-w-[4.5rem]">{r.text}</span>
      </div>))}
    </div>
  )
}

/** Columns for one or more series side by side (grouped), one axis. */
export function Columns({ cats, series, fmt = kshort, tip, H = 220, topLabels = true, note, W = 640, colorAt }: {
  cats: string[]; series: { name: string; color: string; values: number[] }[]; fmt?: (v: number) => string
  tip?: (i: number) => ReactNode; H?: number; topLabels?: boolean; note?: (i: number) => string | null; W?: number
  /** one-series charts: a different colour for one category (e.g. the 9+ plates bucket) */
  colorAt?: (i: number) => string | undefined
}) {
  const [hover, setHover] = useState<number | null>(null)
  const L = 44, R = 8, T = 22, B = 26
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)))
  const y = (v: number) => T + (H - T - B) * (1 - v / max)
  const band = (W - L - R) / Math.max(1, cats.length), n = series.length
  const bw = Math.min(n > 1 ? 26 : 44, (band - 10) / n)
  const gx = (i: number, k: number) => L + band * i + band / 2 - (n * bw + (n - 1) * 2) / 2 + k * (bw + 2)
  const every = Math.ceil(cats.length / 14)
  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={series.map((s) => s.name).join(', ')}>
        {[0, max / 2, max].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={GRID} /><text x={L - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill={MUTED}>{fmt(v)}</text></g>)}
        {cats.map((c, i) => <g key={c + i}>
          {series.map((s, k) => <path key={s.name} d={col(gx(i, k), bw, y(0), y(s.values[i] ?? 0))} fill={colorAt?.(i) ?? s.color} opacity={hover == null || hover === i ? 1 : 0.55} />)}
          {topLabels && series[0] && (series[0].values[i] ?? 0) > 0 && (series[0].values[i] === Math.max(...series[0].values) || cats.length <= 8) &&
            <text x={gx(i, 0) + bw / 2} y={y(series[0].values[i]) - 6} textAnchor="middle" fontSize="11" fontWeight="700" fill={INK}>{fmt(series[0].values[i])}</text>}
          {note?.(i) && <text x={L + band * i + band / 2} y={y(Math.max(0, ...series.map((q) => q.values[i] ?? 0))) - 8} textAnchor="middle" fontSize="10" fill={MUTED}>{note(i)}</text>}
          {i % every === 0 && <text x={L + band * i + band / 2} y={H - 8} textAnchor="middle" fontSize="10" fill={MUTED}>{c}</text>}
          <rect x={L + band * i} y={T} width={band} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
        </g>)}
      </svg>
      {hover != null && tip && <Tip x={((L + band * hover + band / 2) / W) * 100}>{tip(hover)}</Tip>}
    </div>
  )
}

/** Stacked columns (parts of one total per category), 2px surface gap between segments. */
export function Stacked({ cats, parts, fmt = kshort, tip, H = 200, W = 640 }: {
  cats: string[]; parts: { name: string; color: string; values: number[] }[]; fmt?: (v: number) => string; tip?: (i: number) => ReactNode; H?: number; W?: number
}) {
  const [hover, setHover] = useState<number | null>(null)
  const L = 44, R = 8, T = 12, B = 26
  const totals = cats.map((_, i) => parts.reduce((a, p) => a + (p.values[i] ?? 0), 0))
  const max = niceMax(Math.max(0, ...totals))
  const y = (v: number) => T + (H - T - B) * (1 - v / max)
  const band = (W - L - R) / Math.max(1, cats.length), bw = Math.min(56, band - 12)
  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Stacked by part">
        {[0, max / 2, max].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={GRID} /><text x={L - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill={MUTED}>{fmt(v)}</text></g>)}
        {cats.map((c, i) => { let acc = 0; const x = L + band * i + band / 2 - bw / 2; const segs = parts.filter((p) => (p.values[i] ?? 0) > 0)
          return <g key={c + i} opacity={hover == null || hover === i ? 1 : 0.55}>
            {segs.map((p, k) => { const v = p.values[i]; const y0 = y(acc), y1 = y(acc + v); acc += v; const last = k === segs.length - 1
              return last ? <path key={p.name} d={col(x, bw, y0 - (k ? 2 : 0), y1)} fill={p.color} />
                : <rect key={p.name} x={x} y={y1} width={bw} height={Math.max(0, y0 - y1 - (k ? 2 : 0))} fill={p.color} /> })}
            <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize="10" fill={MUTED}>{c}</text>
            <rect x={L + band * i} y={T} width={band} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
          </g> })}
      </svg>
      {hover != null && tip && <Tip x={((L + band * hover + band / 2) / W) * 100}>{tip(hover)}</Tip>}
    </div>
  )
}

/** Lines over time (one axis); optional dashed goal line; values labelled at the line ends. */
export function Lines({ cats, series, fmt = kshort, goal, H = 200, minY, W = 640 }: {
  cats: string[]; series: { name: string; color: string; values: (number | null)[] }[]; fmt?: (v: number) => string; goal?: number; H?: number; minY?: number; W?: number
}) {
  const [hover, setHover] = useState<number | null>(null)
  const L = 48, R = 48, T = 14, B = 26
  const vals = series.flatMap((s) => s.values.filter((v): v is number => v != null)).concat(goal != null ? [goal] : [])
  const lo = minY ?? Math.max(0, Math.min(...vals) * 0.85), hi = Math.max(lo + 1e-9, Math.max(...vals) * 1.08)
  const y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo))
  const x = (i: number) => L + (cats.length <= 1 ? (W - L - R) / 2 : ((W - L - R) * i) / (cats.length - 1))
  const every = Math.ceil(cats.length / 10)
  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={series.map((s) => s.name).join(', ')}>
        {[lo, (lo + hi) / 2, hi].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={GRID} /><text x={L - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill={MUTED}>{fmt(v)}</text></g>)}
        {goal != null && <line x1={L} x2={W - R} y1={y(goal)} y2={y(goal)} stroke={MUTED} strokeDasharray="5 4" />}
        {series.map((s) => { const pts = s.values.map((v, i) => (v == null ? null : [x(i), y(v)] as const)).filter(Boolean) as (readonly [number, number])[]
          const lastI = s.values.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0).pop()
          return <g key={s.name}>
            {pts.length > 1 && <path d={pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ')} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
            {pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="4" fill={s.color} stroke={SURFACE} strokeWidth="2" />)}
            {lastI != null && <text x={x(lastI) + 8} y={y(s.values[lastI]!) + 4} fontSize="11" fontWeight="700" fill={INK}>{fmt(s.values[lastI]!)}</text>}
          </g> })}
        {cats.map((c, i) => i % every === 0 && <text key={c + i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill={MUTED}>{c}</text>)}
        {cats.map((c, i) => <rect key={'h' + i} x={x(i) - (W - L - R) / Math.max(2, cats.length) / 2} y={T} width={(W - L - R) / Math.max(1, cats.length - 1 || 1)} height={H - T - B} fill="transparent"
          onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />)}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke={MUTED} strokeWidth="1" />}
      </svg>
      {hover != null && <Tip x={(x(hover) / W) * 100}><b>{cats[hover]}</b>{series.map((s) => s.values[hover] != null && <span key={s.name}> · {s.name} {fmt(s.values[hover]!)}</span>)}</Tip>}
    </div>
  )
}

/** ± bars around zero: negative (short / missing) left in orange, positive (extra) right in blue. Optional shaded band. */
export function Diverging({ rows, fmt, left, right, band }: {
  rows: { label: string; value: number }[]; fmt: (v: number) => string; left: string; right: string; band?: number
}) {
  const m = Math.max(1e-9, ...rows.map((r) => Math.abs(r.value)), band ? band * 2 : 0)
  return (
    <div>
      <div className="flex justify-between text-[11px] text-silver mb-1.5 pl-32 pr-20"><span>← {left}</span><span>{right} →</span></div>
      <div className="space-y-2">{rows.map((r) => (
        <div key={r.label} className="flex items-center gap-3 text-sm">
          <span className="w-32 shrink-0 truncate">{r.label}</span>
          <div className="flex-1 relative h-3">
            {band && <div className="absolute inset-y-[-3px] bg-charcoal-800 rounded" style={{ left: `${50 - (band / m) * 50}%`, right: `${50 - (band / m) * 50}%` }} />}
            <div className="absolute inset-y-[-4px] left-1/2 w-px bg-charcoal-600" />
            <div className={`absolute top-0 h-3 ${r.value < 0 ? 'rounded-l-full' : 'rounded-r-full'}`}
              style={{ background: r.value < 0 ? ORANGE : BLUE, width: `${Math.max(1, (Math.abs(r.value) / m) * 50)}%`, [r.value < 0 ? 'right' : 'left']: '50%' }} />
          </div>
          <span className={`w-20 shrink-0 text-right tabular-nums font-semibold ${r.value < 0 ? 'text-warn' : 'text-[#7fb3f0]'}`}>{fmt(r.value)}</span>
        </div>))}
      </div>
    </div>
  )
}

/** Weekday × hour grid, one sequential hue (gold) from faint to full. */
export function Heatmap({ cells, hours }: { cells: { dow: number; hour: number; guests: number }[]; hours: number[] }) {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const max = Math.max(1e-9, ...cells.map((c) => Number(c.guests)))
  const at = (d: number, h: number) => Number(cells.find((c) => Number(c.dow) === d && Number(c.hour) === h)?.guests ?? 0)
  const lab = (h: number) => `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`
  const shade = (v: number) => (v <= 0 ? '#211e17' : `rgba(212, 176, 98, ${0.18 + 0.82 * (v / max)})`)
  return (
    <div className="overflow-x-auto">
      <div className="grid gap-1 min-w-[420px]" style={{ gridTemplateColumns: `2.5rem repeat(${hours.length}, minmax(0, 1fr))` }}>
        <span />{hours.map((h) => <span key={h} className="text-[10px] text-silver text-center">{h % 2 === 1 ? lab(h) : ''}</span>)}
        {days.map((d, i) => <div key={d} className="contents">
          <span className="text-[11px] text-silver self-center">{d}</span>
          {hours.map((h) => { const v = at(i + 1, h); return <span key={h} title={`${d} ${lab(h)}: ${v} guests on average`} className="h-5 rounded" style={{ background: shade(v) }} /> })}
        </div>)}
      </div>
    </div>
  )
}

/** Price per supplier on one line per item; the cheapest is marked ✓. */
export function DotPlot({ groups, fmt }: { groups: { label: string; dots: { name: string; value: number }[] }[]; fmt: (v: number) => string }) {
  return (
    <div className="space-y-4">{groups.map((g) => {
      const vs = g.dots.map((d) => d.value), lo = Math.min(...vs), hi = Math.max(...vs), pad = (hi - lo) * 0.25 || hi * 0.05 || 1
      const pos = (v: number) => ((v - (lo - pad)) / (hi + pad - (lo - pad))) * 100
      return <div key={g.label}>
        <div className="text-sm font-semibold mb-1">{g.label}</div>
        <div className="relative h-10">
          <div className="absolute left-0 right-0 top-6 border-t border-charcoal-700" />
          {g.dots.map((d, k) => <div key={d.name} className="absolute top-0 -translate-x-1/2 text-center" style={{ left: `${pos(d.value)}%` }}>
            <div className={`text-[11px] whitespace-nowrap ${d.value === lo ? 'text-ok' : 'text-silver'}`}>{d.name} {fmt(d.value)}{d.value === lo ? ' ✓' : ''}</div>
            <span className="inline-block size-3 rounded-full mt-1 border-2" style={{ background: SERIES[k % 4], borderColor: SURFACE }} />
          </div>)}
        </div>
      </div> })}
    </div>
  )
}

export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <span className="text-silver">—</span>
  const W = 64, H = 18, lo = Math.min(...values), hi = Math.max(...values), r = hi - lo || 1
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${(i * W) / (values.length - 1)},${H - 2 - ((v - lo) / r) * (H - 4)}`).join(' ')
  return <svg viewBox={`0 0 ${W} ${H}`} className="w-16 h-[18px]" aria-hidden><path d={d} fill="none" stroke={GOLD} strokeWidth="1.5" strokeLinejoin="round" /></svg>
}

/** Plain table with an optional "Show all". */
export function Table({ head, rows, limit, align, total }: {
  head: ReactNode[]; rows: ReactNode[][]; limit?: number; align?: ('l' | 'r')[]; total?: ReactNode[]
}) {
  const [all, setAll] = useState(false)
  const shown = limit && !all ? rows.slice(0, limit) : rows
  const a = (i: number) => (align?.[i] === 'r' ? 'text-right' : 'text-left')
  return (
    <div>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead className="text-[11px] uppercase tracking-wide text-silver"><tr>{head.map((h, i) => <th key={i} className={`py-2 px-2 font-semibold whitespace-nowrap ${a(i)}`}>{h}</th>)}</tr></thead>
        <tbody>{shown.map((r, k) => <tr key={k} className="border-t border-charcoal-800">{r.map((c, i) => <td key={i} className={`py-2 px-2 whitespace-nowrap ${a(i)}`}>{c}</td>)}</tr>)}</tbody>
        {total && <tfoot><tr className="border-t-2 border-gold-400 font-bold">{total.map((c, i) => <td key={i} className={`py-2 px-2 whitespace-nowrap ${a(i)}`}>{c}</td>)}</tr></tfoot>}
      </table></div>
      {limit != null && rows.length > limit && <button className="mt-2 text-sm text-gold-300 underline" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
    </div>
  )
}

/** Columns that may be negative (below the zero line, orange) or positive (above, blue). */
export function SignedColumns({ cats, values, fmt, H = 200, tip, W = 640 }: { cats: string[]; values: number[]; fmt: (v: number) => string; H?: number; tip?: (i: number) => ReactNode; W?: number }) {
  const [hover, setHover] = useState<number | null>(null)
  const L = 52, R = 8, T = 16, B = 26
  const hi = Math.max(0, ...values), lo = Math.min(0, ...values)
  const top = hi > 0 ? niceMax(hi) : 0, bot = lo < 0 ? -niceMax(-lo) : 0, span = top - bot || 1
  const y = (v: number) => T + (H - T - B) * ((top - v) / span)
  const band = (W - L - R) / Math.max(1, cats.length), bw = Math.min(48, band - 14)
  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Value per category, above or below zero">
        {[top, 0, bot].filter((v, i, a) => a.indexOf(v) === i).map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#4a4338' : GRID} /><text x={L - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill={MUTED}>{fmt(v)}</text></g>)}
        {cats.map((c, i) => { const v = values[i] ?? 0, x = L + band * i + band / 2 - bw / 2
          return <g key={c + i} opacity={hover == null || hover === i ? 1 : 0.55}>
            <path d={v >= 0 ? col(x, bw, y(0), y(v)) : colDown(x, bw, y(0), y(v))} fill={v < 0 ? ORANGE : BLUE} />
            {v !== 0 && <text x={x + bw / 2} y={v < 0 ? y(v) + 14 : y(v) - 6} textAnchor="middle" fontSize="11" fontWeight="700" fill={INK}>{fmt(v)}</text>}
            <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize="10" fill={MUTED}>{c}</text>
            <rect x={L + band * i} y={T} width={band} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
          </g> })}
      </svg>
      {hover != null && tip && <Tip x={((L + band * hover + band / 2) / W) * 100}>{tip(hover)}</Tip>}
    </div>
  )
}
