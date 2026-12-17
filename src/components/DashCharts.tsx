// DASH-3: the dashboard's small charts. One axis per chart; brand gold for the main series, the validated blue
// for a second series (legend shown); the occupancy donut's four hues pass the neighbouring-colour check and
// carry a legend with counts. Thin marks, hairline grid, tooltips on hover/tap.
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { peso } from '../lib/format'

export const GOLD = '#b08a3e', BLUE = '#338ced', MAGENTA = '#e24d8b', VIOLET = '#9887ef'
const GRID = '#2a2620', MUTED = '#a39a88', INK = '#ece6da'

export function Tile({ label, value, sub, bar }: { label: string; value: ReactNode; sub?: ReactNode; bar?: { value: number; max: number; mark?: number; tone?: 'gold' | 'warn' } }) {
  const pct = (v: number) => `${Math.max(0, Math.min(100, (v / Math.max(bar?.max || 1, 1e-9)) * 100))}%`
  return (
    <div className="rounded-2xl border border-charcoal-700 bg-charcoal-900 p-4">
      <div className="label">{label}</div>
      <div className="font-display text-3xl font-bold tabular-nums mt-1">{value}</div>
      {bar && <div className="relative h-1.5 rounded-full bg-charcoal-700 mt-2 mb-1" aria-hidden>
        <div className={`h-full rounded-full ${bar.tone === 'warn' ? 'bg-warn' : 'bg-gold-400'}`} style={{ width: pct(bar.value) }} />
        {bar.mark != null && <div className="absolute -top-1 h-3.5 w-0.5 bg-[#ece6da]" style={{ left: pct(bar.mark) }} />}
      </div>}
      {sub && <div className="text-xs text-silver mt-1">{sub}</div>}
    </div>
  )
}

export function Delta({ now, prev, unit = '' }: { now: number; prev: number; unit?: string }) {
  const d = now - prev
  if (!prev && !now) return <span className="text-silver">—</span>
  return <span className={d >= 0 ? 'text-ok' : 'text-bad'}>{d >= 0 ? '▲' : '▼'} {unit === '%' ? `${prev ? Math.abs(Math.round((d / prev) * 100)) : 100}%` : Math.abs(d)}</span>
}

/** Table occupancy donut with a legend of counts. */
export function OccupancyDonut({ occ, nearLimit }: { occ: any; nearLimit: string[] }) {
  const total = Number(occ?.total ?? 0)
  const parts = [
    { k: 'Occupied', v: Number(occ?.occupied ?? 0), c: GOLD },
    { k: 'Available', v: Math.max(0, total - Number(occ?.occupied ?? 0) - Number(occ?.reserved ?? 0) - Number(occ?.cleaning ?? 0)), c: BLUE },
    { k: 'Reserved', v: Number(occ?.reserved ?? 0), c: MAGENTA },
    { k: 'Cleaning', v: Number(occ?.cleaning ?? 0), c: VIOLET },
  ]
  const R = 52, C = 2 * Math.PI * R, gap = total > 1 ? 2 : 0
  let off = 0
  const pct = total ? Math.round((parts[0].v / total) * 100) : 0
  return (
    <div className="rounded-2xl border border-charcoal-700 bg-charcoal-900 p-5">
      <div className="flex justify-between items-center mb-3"><h3 className="font-bold">Table occupancy</h3><Link to="/floor" className="text-sm text-gold-300 underline">Tables &amp; POS</Link></div>
      <div className="flex items-center gap-5">
        <svg viewBox="0 0 140 140" className="w-32 shrink-0" role="img" aria-label={`${pct}% of tables occupied`}>
          <circle cx="70" cy="70" r={R} fill="none" stroke={GRID} strokeWidth="14" />
          {parts.map((p) => { if (!p.v) return null; const len = (p.v / total) * C; const el = (
            <circle key={p.k} cx="70" cy="70" r={R} fill="none" stroke={p.c} strokeWidth="14" strokeDasharray={`${Math.max(0, len - gap)} ${C}`}
              strokeDashoffset={-off} transform="rotate(-90 70 70)"><title>{p.k}: {p.v}</title></circle>); off += len; return el })}
          <text x="70" y="70" textAnchor="middle" fontSize="24" fontWeight="700" fill={INK}>{pct}%</text>
          <text x="70" y="88" textAnchor="middle" fontSize="10" fill={MUTED}>occupied</text>
        </svg>
        <div className="flex-1 space-y-1.5 text-sm">{parts.map((p) => (
          <div key={p.k} className="flex items-center justify-between"><span><i className="inline-block size-2.5 rounded-sm mr-2" style={{ background: p.c }} />{p.k}</span><b className="tabular-nums">{p.v}</b></div>))}</div>
      </div>
      <p className="text-sm mt-4">{nearLimit.length ? <><span className="text-warn font-semibold">{nearLimit.join(' and ')}</span> {nearLimit.length === 1 ? 'is' : 'are'} within 20 min of the 2-hour limit.</> : <span className="text-silver">No table is near the 2-hour limit.</span>}</p>
    </div>
  )
}

/** Guests seated (bars) and refill plates (line) per hour today — both are counts, one axis. */
export function ActivityChart({ hourly, nowHour, perGuest, prevPerGuest }: { hourly: any[]; nowHour: number; perGuest: number | null; prevPerGuest: number | null }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 360, H = 190, L = 28, R = 8, T = 14, B = 24
  const max = Math.max(4, ...hourly.flatMap((h) => [Number(h.guests), Number(h.plates)]))
  const nice = Math.ceil(max / 5) * 5
  const band = (W - L - R) / hourly.length, bw = Math.min(14, band - 4)
  const y = (v: number) => T + (H - T - B) * (1 - v / nice)
  const x = (i: number) => L + band * i + band / 2
  const upto = hourly.some((h) => Number(h.plates) > 0) ? hourly.filter((h) => Number(h.hour) <= nowHour) : []   // no line on a day with no refills
  const line = upto.map((h, i) => `${i ? 'L' : 'M'}${x(i)},${y(Number(h.plates))}`).join(' ')
  const peak = upto.reduce((a, h, i) => (Number(h.plates) > Number(upto[a]?.plates ?? -1) ? i : a), 0)
  const nowI = hourly.findIndex((h) => Number(h.hour) === nowHour)
  const lab = (h: number) => `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`
  return (
    <div className="rounded-2xl border border-charcoal-700 bg-charcoal-900 p-5">
      <div className="flex justify-between items-center mb-2"><h3 className="font-bold">Guest &amp; refill activity</h3>
        <div className="flex gap-3 text-xs text-silver"><span><i className="inline-block size-2.5 rounded-sm mr-1" style={{ background: GOLD }} />Guests</span><span><i className="inline-block w-3 h-0.5 align-middle mr-1" style={{ background: BLUE }} />Refill plates</span></div></div>
      <div className="relative" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Guests seated and refill plates per hour today">
          {[0, nice / 2, nice].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={GRID} /><text x={L - 5} y={y(v) + 3} textAnchor="end" fontSize="9" fill={MUTED}>{v}</text></g>)}
          {nowI >= 0 && <g><line x1={x(nowI) + band / 2} x2={x(nowI) + band / 2} y1={T} y2={H - B} stroke={MUTED} strokeWidth="1" strokeDasharray="3 3" /><text x={x(nowI) + band / 2 + 3} y={T + 8} fontSize="9" fill={MUTED}>Now</text></g>}
          {hourly.map((h, i) => { const v = Number(h.guests), top = y(v), hh = H - B - top; return v > 0 && (
            <path key={h.hour} d={`M${x(i) - bw / 2},${H - B} V${top + Math.min(3, hh)} Q${x(i) - bw / 2},${top} ${x(i) - bw / 2 + Math.min(3, hh)},${top} H${x(i) + bw / 2 - Math.min(3, hh)} Q${x(i) + bw / 2},${top} ${x(i) + bw / 2},${top + Math.min(3, hh)} V${H - B} Z`} fill={GOLD} />) })}
          {upto.length > 1 && <path d={line} fill="none" stroke={BLUE} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
          {upto.map((h, i) => <circle key={h.hour} cx={x(i)} cy={y(Number(h.plates))} r="4" fill={BLUE} stroke="#16140f" strokeWidth="2" />)}
          {upto[peak] && Number(upto[peak].plates) > 0 && <text x={x(peak)} y={y(Number(upto[peak].plates)) - 8} textAnchor="middle" fontSize="10" fill={INK}>{upto[peak].plates}</text>}
          {hourly.map((h, i) => i % 2 === 1 && <text key={h.hour} x={x(i)} y={H - 8} textAnchor="middle" fontSize="9" fill={MUTED}>{lab(Number(h.hour))}</text>)}
          {hourly.map((h, i) => <rect key={'h' + h.hour} x={L + band * i} y={T} width={band} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />)}
        </svg>
        {hover != null && hourly[hover] && <div className="absolute top-0 pointer-events-none rounded-lg bg-charcoal-800 border border-charcoal-700 px-2.5 py-1.5 text-xs" style={{ left: `${(x(hover) / W) * 100}%`, transform: 'translateX(-50%)' }}>
          <b>{lab(Number(hourly[hover].hour))}</b> · {hourly[hover].guests} guests · {hourly[hover].plates} plates</div>}
      </div>
      <p className="text-sm text-silver mt-2">{perGuest != null ? `${perGuest.toFixed(1)} plates per guest today` : 'No unli guests yet today'}{prevPerGuest != null ? ` · last open day ${Number(prevPerGuest).toFixed(1)}` : ''}</p>
    </div>
  )
}

/** Last 7 days of net sales with the change against the 7 days before. */
export function WeekSales({ d }: { d: any }) {
  const [hover, setHover] = useState<number | null>(null)
  const s: any[] = d?.series ?? []
  const W = 340, H = 140, B = 20, T = 8
  const max = Math.max(1, ...s.map((x) => Number(x.net)))
  const band = W / Math.max(1, s.length), bw = Math.min(24, band - 6)
  const now = Number(d?.now?.net ?? 0), prev = Number(d?.prev?.net ?? 0)
  const pct = prev ? Math.round(((now - prev) / prev) * 100) : null
  return (
    <div className="rounded-2xl border border-charcoal-700 bg-charcoal-900 p-5">
      <div className="flex justify-between items-center"><h3 className="font-bold">Sales overview</h3><span className="text-xs text-silver">Last 7 days</span></div>
      <div className="font-display text-3xl font-bold mt-2 tabular-nums">{peso(now)}</div>
      <div className="text-xs mb-2">{pct != null ? <span className={pct >= 0 ? 'text-ok' : 'text-bad'}>{pct >= 0 ? '▲' : '▼'} {Math.abs(pct)}%</span> : '—'} <span className="text-silver">vs the 7 days before · {d?.now?.bills ?? 0} receipts</span></div>
      <div className="relative" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Net sales per day, last 7 days">
          <line x1="0" x2={W} y1={H - B} y2={H - B} stroke={GRID} />
          {s.map((x, i) => { const v = Number(x.net), h = (H - B - T) * (v / max), cx = band * i + band / 2, top = H - B - h; return <g key={x.key}>
            {v > 0 && <path d={`M${cx - bw / 2},${H - B} V${top + Math.min(4, h)} Q${cx - bw / 2},${top} ${cx - bw / 2 + Math.min(4, h)},${top} H${cx + bw / 2 - Math.min(4, h)} Q${cx + bw / 2},${top} ${cx + bw / 2},${top + Math.min(4, h)} V${H - B} Z`} fill={GOLD} />}
            <text x={cx} y={H - 5} textAnchor="middle" fontSize="10" fill={MUTED}>{new Date(`${x.key}T12:00:00+08:00`).toLocaleDateString('en-PH', { weekday: 'narrow' })}</text>
            <rect x={band * i} y="0" width={band} height={H - B} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} /></g> })}
        </svg>
        {hover != null && s[hover] && <div className="absolute top-0 pointer-events-none rounded-lg bg-charcoal-800 border border-charcoal-700 px-2.5 py-1.5 text-xs" style={{ left: `${((band * hover + band / 2) / W) * 100}%`, transform: 'translateX(-50%)' }}>
          <b>{new Date(`${s[hover].key}T12:00:00+08:00`).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' })}</b> · {peso(s[hover].net)} · {s[hover].bills} receipts</div>}
      </div>
      <Link to="/reports" className="mt-3 block rounded-xl border border-dashed border-charcoal-600 py-2 text-center text-sm text-gold-300">Open sales summary report →</Link>
    </div>
  )
}

export function ActivityFeed({ items }: { items: any[] }) {
  const dot: Record<string, string> = { order: GOLD, refill: BLUE, billed: '#4caf7a', reservation: MAGENTA, stock: '#e0624e' }
  return (
    <div className="rounded-2xl border border-charcoal-700 bg-charcoal-900 p-5">
      <h3 className="font-bold mb-3">Live restaurant activity</h3>
      {items.length === 0 && <p className="text-sm text-silver">Nothing yet today.</p>}
      {items.map((a, i) => (
        <div key={i} className="flex items-start gap-3 py-1.5 text-sm">
          <span className="text-silver tabular-nums w-16 shrink-0">{new Date(a.at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' })}</span>
          <i className="mt-1.5 size-2.5 rounded-full shrink-0" style={{ background: dot[a.kind] ?? MUTED }} />
          <span className="min-w-0">{a.text}</span>
        </div>))}
    </div>
  )
}

/** PAY-METHOD-1: payments by method — one stacked bar (2px gaps between segments) plus a legend of
 *  method · receipts · amount · share. Colour follows the method, never its rank. */
const METHOD_STYLE: Record<string, { name: string; color: string }> = {
  cash: { name: 'Cash', color: GOLD }, gcash: { name: 'GCash', color: BLUE }, maya: { name: 'Maya', color: MAGENTA },
  card: { name: 'Card', color: VIOLET }, bank: { name: 'Bank transfer', color: MUTED },
}
export function PaymentsByMethod({ rows }: { rows: { method: string; amount: number; receipts: number }[] }) {
  const [hover, setHover] = useState<string | null>(null)
  const list = rows.filter((r) => r.amount > 0).sort((a, b) => b.amount - a.amount)
  const total = list.reduce((a, r) => a + r.amount, 0)
  const pct = (v: number) => (total ? Math.round((v / total) * 100) : 0)
  const st = (m: string) => METHOD_STYLE[m] ?? { name: m, color: MUTED }
  return (
    <div className="rounded-2xl border border-charcoal-700 bg-charcoal-900 p-4">
      <div className="font-bold">Payments by method</div>
      <div className="text-sm text-silver">{peso(total)} collected</div>
      {total > 0 ? <>
        <div className="flex h-5 rounded-full overflow-hidden gap-[2px] mt-3" role="img"
          aria-label={list.map((r) => `${st(r.method).name} ${peso(r.amount)} (${pct(r.amount)}%)`).join(', ')}>
          {list.map((r) => <div key={r.method} title={`${st(r.method).name}: ${peso(r.amount)} · ${r.receipts} receipt${r.receipts === 1 ? '' : 's'} · ${pct(r.amount)}%`}
            onMouseEnter={() => setHover(r.method)} onMouseLeave={() => setHover(null)}
            style={{ width: `${(r.amount / total) * 100}%`, background: st(r.method).color, opacity: hover == null || hover === r.method ? 1 : 0.5 }} />)}
        </div>
        <div className="mt-3 space-y-2">
          {list.map((r) => <div key={r.method} className={`flex items-center gap-2 text-sm ${hover && hover !== r.method ? 'opacity-60' : ''}`}
            onMouseEnter={() => setHover(r.method)} onMouseLeave={() => setHover(null)}>
            <span className="h-3 w-3 rounded-sm shrink-0" style={{ background: st(r.method).color }} aria-hidden />
            <span className="text-silver">{st(r.method).name} · {r.receipts} receipt{r.receipts === 1 ? '' : 's'}</span>
            <span className="ml-auto font-bold tabular-nums">{peso(r.amount)}</span>
            <span className="w-10 text-right text-silver tabular-nums">{pct(r.amount)}%</span>
          </div>)}
        </div>
      </> : <p className="text-sm text-silver mt-3">No payments on this day.</p>}
    </div>
  )
}
