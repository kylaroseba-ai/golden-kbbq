import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { isManager, useAuth } from '../lib/auth'
import { DevicesAdmin, PeopleAdmin } from './SetupPeople'
import { BridgeAdmin } from './Bridge'
import { PushAlerts } from '../components/PushAlerts'
import { AvgCostView, EXTRAS_KEY, REDESIGNED, RefillsView, SalesView, UsageView, VarianceView, WasteView } from './ReportViews'
import { ActivityChart, ActivityFeed, Delta, OccupancyDonut, Tile, WeekSales } from '../components/DashCharts'
import { deviceNow, useRpc } from '../lib/hooks'
import { flushOutbox, localDb, mutate } from '../lib/outbox'
import { dateTime, manilaDate, peso, qty, time } from '../lib/format'
import { buildReport, fileName, fmt, period, saveBlob, toCsv, toPdf, totals } from '../lib/reportExport'
import { Button, Card, CardTitle, Empty, ErrorBox, Field, LevelBar, Modal, PageHeader, Pill, Stat, StatusChip, inputCls, useToast } from '../components/ui'

// ───── 8.1 Owner dashboard ─────
export function Dashboard() {
  const auth = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const d = useRpc<any>('get_dashboard', { p_branch: auth.branchId }, { refetchInterval: 30_000 })
  const stock = useRpc<any[]>('get_live_stock', { p_branch: auth.branchId }, { refetchInterval: 30_000 })
  const expiry = useRpc<any[]>('get_near_expiry', { p_branch: auth.branchId })
  const reorders = useRpc<any[]>('list_reorder_lists', { p_branch: auth.branchId })
  const counts = useRpc<any[]>('list_counts', { p_branch: auth.branchId, p_limit: 10 })
  const live = useRpc<any>('get_live_shifts', { p_branch: auth.branchId }, { refetchInterval: 60_000 })
  const today = manilaDate(deviceNow())
  const resv = useRpc<any[]>('get_reservations', { p_branch: auth.branchId, p_from: today, p_to: today }, { refetchInterval: 30_000 })
  const v2q = useRpc<any>('get_dashboard_v2', { p_branch: auth.branchId }, { refetchInterval: 30_000, enabled: auth.can('manager') })
  const weekq = useRpc<any>('get_sales_overview', { p_branch: auth.branchId, p_range: 'week' }, { refetchInterval: 120_000, enabled: auth.can('manager') })
  const x = d.data
  if (!x) return <ErrorBox error={d.error ?? new Error('Loading…')} />
  const day = x.sales.days[0] ?? { gross: 0, discounts: 0, net: 0 }
  const pax = Object.values(x.sales.pax_by_type).reduce((a: number, n: any) => a + Number(n), 0)
  const hour = Number(new Date(deviceNow().getTime() + 8 * 3600_000).toISOString().slice(11, 13))
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const rv = resv.data ?? []
  const lc = live.data?.counts

  // Needs your attention
  type Item = { tone: 'bad' | 'warn' | 'info'; title: string; body: string; action: string; to: string; itemId?: string }
  // B3: "Reorder" adds the item to the draft reorder list instead of only opening the Reorder page.
  const addToReorder = (itemId: string) => mutate('add_to_reorder', { p_token: auth.token, p_branch: auth.branchId, p_item_id: itemId })
    .then((r) => { toast(r.result.status === 'already' ? `${r.result.name} is already on the reorder list` : `Added to reorder list: ${r.result.name}`, 'ok'); reorders.refetch() })
    .catch((e) => toast(e.message, 'error'))
  const items: Item[] = []
  for (const s of (stock.data ?? []).filter((s) => s.status === 'out' && s.stage !== 'supply').slice(0, 2))
    items.push({ tone: 'bad', title: `${s.name} is out`, body: 'No stock left. Prep more or reorder now.', action: 'View stock', to: '/stock' })
  for (const s of (stock.data ?? []).filter((s) => s.status === 'low' && s.stage !== 'supply').slice(0, 3))
    items.push({ tone: 'bad', title: `${s.name} running low`, body: `${qty(s.qty, s)} left · alert level is ${qty(s.reorder_level, s)}.`, action: s.stage === 'prepared' ? 'Prep' : 'Reorder', to: s.stage === 'prepared' ? '/prep' : '/reorder', itemId: s.stage === 'prepared' ? undefined : s.item_id })
  for (const b of (expiry.data ?? []).slice(0, 2))
    items.push({ tone: 'warn', title: `${b.expired ? 'Expired' : 'Near expiry'}: ${b.name}`, body: `${qty(b.qty_remaining, b)} · ${b.expired ? 'expired' : 'expires'} ${b.expiry_date}. Use first (FIFO).`, action: 'View batch', to: '/stock' })
  for (const c of (counts.data ?? []).filter((c) => c.status === 'submitted').slice(0, 1))
    items.push({ tone: 'warn', title: `${c.count_type[0].toUpperCase()}${c.count_type.slice(1)} count waiting for approval`, body: `${c.flagged} flagged variance(s) · ${peso(c.variance_value)} · ${c.counted_by_name}`, action: 'Review', to: `/counts/${c.id}` })
  for (const r of (reorders.data ?? []).filter((r) => r.status === (auth.role === 'owner' ? 'manager_approved' : 'draft')).slice(0, 1))
    items.push({ tone: 'info', title: 'Reorder list ready for approval', body: `${r.lines} items · ${peso(r.est_total)} estimated`, action: 'Approve', to: '/reorder' })
  const pend = rv.filter((r) => r.status === 'pending')
  if (pend.length) items.push({ tone: 'warn', title: `${pend.length} booking(s) waiting for confirmation`, body: pend.map((r) => `${r.customer_name} · ${r.party_size} pax · ${time(r.reserved_for)}`).join(' · '), action: 'Confirm', to: '/reservations' })
  for (const st of (live.data?.staff ?? []).filter((s: any) => s.status === 'absent' || (s.status === 'late' && !s.late_minutes)).slice(0, 2))
    items.push({ tone: 'warn', title: `${st.full_name} hasn't timed in`, body: `Shift started ${time(st.first_start)}.`, action: 'View shifts', to: '/shifts' })
  const watch = (stock.data ?? []).filter((s) => s.is_watch)

  // DASH-3: today's comparisons are against the last open day (Taft is closed on Sundays)
  const v2 = v2q.data
  const wk = weekq.data
  const nowHour = Number(new Date(deviceNow().getTime() + 8 * 3600_000).toISOString().slice(11, 13))
  const prevName = v2?.prev_day ? new Date(`${v2.prev_day}T12:00:00+08:00`).toLocaleDateString('en-PH', { weekday: 'long' }) : 'last open day'
  const runout: Item[] = (v2?.runout ?? []).slice(0, 2).map((r: any) => ({ tone: 'bad', title: `${r.name} runs out ~${time(r.out_at)}`,
    body: `${qty(r.qty, r)} left at today's pace`, action: 'Prep', to: '/prep' }))
  const alerts = [...runout, ...items]
  const occ = v2?.occupancy
  const unli = Number(v2?.unli_guests_today ?? 0), platesToday = (v2?.hourly ?? []).reduce((a: number, h: any) => a + Number(h.plates), 0)
  return (
    <div>
      <PageHeader eyebrow={`${new Date(deviceNow()).toLocaleDateString('en-PH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Manila' })}`}
        title={`${greet}, ${(auth.userName ?? '').split(' ')[0].replace(/\(.*\)/, '')}`} />
      <p className="text-silver -mt-3 mb-4">Here's what's happening at {auth.branches.find((b) => b.id === auth.branchId)?.name ?? 'the branch'} today.</p>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 mb-4">
        <Tile label="Sales today" value={peso(v2?.sales_today ?? day.net).replace('.00', '')}
          bar={v2 ? { value: Number(v2.sales_today), max: Math.max(Number(v2.sales_prev_full), Number(v2.sales_today), 1), mark: Number(v2.sales_prev_same_time) } : undefined}
          sub={v2 ? <><Delta now={Number(v2.sales_today)} prev={Number(v2.sales_prev_same_time)} unit="%" /> vs {prevName} at this hour</> : null} />
        <Tile label="Guests served" value={v2?.guests_today ?? pax}
          sub={v2 ? <><Delta now={Number(v2.guests_today)} prev={Number(v2.guests_prev_same_time)} /> vs {prevName} · {Number(v2.guests_today) ? peso(Number(v2.sales_today) / Number(v2.guests_today)).replace(/\.\d\d$/, '') : '—'} per guest</> : `${x.pax_seated_now} seated now`} />
        <Tile label="Reservations" value={rv.filter((r) => !['declined', 'cancelled'].includes(r.status)).length}
          sub={<>{rv.filter((r) => r.status === 'confirmed').length} confirmed · <span className="text-warn">{pend.length} pending</span></>} />
        <Tile label="Food cost today" value={x.food_cost.pct != null ? `${x.food_cost.pct}%` : '—'}
          bar={x.food_cost.pct != null ? { value: Number(x.food_cost.pct), max: Math.max(60, Number(x.food_cost.pct)), mark: Number(v2?.food_cost_goal ?? 35), tone: Number(x.food_cost.pct) > Number(v2?.food_cost_goal ?? 35) ? 'warn' : 'gold' } : undefined}
          sub={`${peso(x.food_cost.theoretical)} theoretical · goal ${v2?.food_cost_goal ?? 35}%`} />
        <Tile label="Tables active" value={occ ? `${occ.occupied} / ${occ.total}` : x.tables_active}
          sub={`${platesToday} refill plates today${v2?.avg_seated_minutes ? ` · avg ${v2.avg_seated_minutes} min` : ''}`} />
        <Tile label="Staff on shift" value={lc ? `${lc.working + lc.on_break + (lc.away ?? 0)} / ${lc.scheduled}` : '—'} sub={lc ? `${lc.on_break + (lc.away ?? 0)} on break · ${lc.late} late` : ''} />
      </div>
      <div className="grid lg:grid-cols-3 gap-4 mb-4">
        <OccupancyDonut occ={occ} nearLimit={v2?.near_limit ?? []} />
        <ActivityChart hourly={v2?.hourly ?? []} nowHour={nowHour} perGuest={unli ? platesToday / unli : null} prevPerGuest={v2?.plates_per_guest_prev ?? null} />
        <WeekSales d={wk} />
      </div>
      <div className="grid xl:grid-cols-[1fr_1.1fr] gap-4 mb-4">
        <Card>
          <CardTitle right={<span className="text-xs text-silver">Top {Math.min(5, alerts.length)} of {alerts.length}</span>}>Inventory alerts</CardTitle>
          {alerts.length === 0 && <Empty>All clear. Nothing needs you right now.</Empty>}
          <div className="space-y-2">{alerts.slice(0, 5).map((it, i) => (
            <div key={i} className="flex items-center gap-3 rounded-xl border border-charcoal-700 bg-charcoal-950/40 p-3.5">
              <span className={`size-2.5 rounded-full shrink-0 ${it.tone === 'bad' ? 'bg-bad' : it.tone === 'warn' ? 'bg-warn' : 'bg-info'}`} />
              <div className="flex-1 min-w-0"><div className="font-semibold text-sm">{it.title}</div><div className="text-xs text-silver mt-0.5">{it.body}</div></div>
              {/runs out/.test(it.title) ? <Pill tone="out">Critical</Pill> : /is out/.test(it.title) ? <Pill tone="out">Out</Pill> : /running low/.test(it.title) ? <Pill tone="low">Low</Pill> : /Expired/.test(it.title) ? <Pill tone="expiring">Expired</Pill> : null}
              <Button variant={it.action === 'Approve' ? 'gold' : 'dark'} className="!min-h-9 shrink-0" onClick={() => it.itemId ? addToReorder(it.itemId) : nav(it.to)}>{it.action}</Button>
            </div>))}</div>
          {alerts.length > 5 && <Link to="/stock" className="mt-3 block rounded-xl border border-dashed border-charcoal-600 py-2 text-center text-sm text-gold-300">See all {alerts.length} alerts on Live stock →</Link>}
        </Card>
        <Card>
          <CardTitle right={<span className="text-xs text-silver">Updates with every order and refill</span>}>Live stock · core items</CardTitle>
          <table className="w-full text-sm">
            <thead><tr className="text-left"><th className="label pb-2 font-semibold">Item</th><th className="label pb-2 font-semibold w-2/5">Level vs par</th><th className="label pb-2 font-semibold text-right">On hand</th><th className="label pb-2 font-semibold text-right">Status</th></tr></thead>
            <tbody>{watch.map((w) => { const st = displayStatus(w); return (
              <tr key={w.item_id} className="border-t border-charcoal-800"><td className="py-3 pr-2">{w.name}</td><td className="pr-4"><LevelBar value={Number(w.qty)} max={Number(w.par_level)} status={st} /></td>
                <td className="text-right whitespace-nowrap font-medium">{qty(w.qty, w)}</td><td className="text-right pl-2"><StatusChip status={st} /></td></tr>) })}</tbody>
          </table>
          {watch.length === 0 && <p className="text-sm text-silver">Mark items as "Owner watch list" in Setup → Items to see them here.</p>}
          <Link to="/stock" className="mt-3 block rounded-xl border border-dashed border-charcoal-600 py-2 text-center text-sm text-gold-300">View all {(stock.data ?? []).length} items on Live stock →</Link>
        </Card>
      </div>
      <div className="grid md:grid-cols-3 gap-4">
        <Card>
          <CardTitle right={<Link to="/reservations" className="text-sm text-gold-300 hover:underline">All</Link>}>Today's reservations</CardTitle>
          {rv.length === 0 && <p className="text-sm text-silver">No bookings today.</p>}
          {rv.slice(0, 6).map((r) => (
            <div key={r.id} className="flex items-center gap-3 py-2 border-b border-charcoal-800 last:border-0 text-sm">
              <span className="font-display font-bold w-20">{time(r.reserved_for)}</span>
              <span className="flex-1 min-w-0 truncate">{r.customer_name} · {r.party_size} pax</span><Pill tone={r.status}>{r.status[0].toUpperCase() + r.status.slice(1).replace('_', ' ')}</Pill>
            </div>))}
        </Card>
        <Card>
          <CardTitle right={<Link to="/shifts" className="text-sm text-gold-300 hover:underline">Live shifts</Link>}>Staff right now</CardTitle>
          {(live.data?.staff ?? []).length === 0 && <p className="text-sm text-silver">No one scheduled today.</p>}
          {(live.data?.staff ?? []).map((s: any) => (
            <div key={s.user_id} className="flex items-center gap-3 py-2 border-b border-charcoal-800 last:border-0 text-sm">
              <span className="flex-1 min-w-0 truncate">{s.full_name} · <span className="text-silver capitalize">{s.shifts[0]?.position ?? s.role}</span></span>
              <Pill tone={s.status}>{({ working: 'Working', on_break: 'On break', away: 'May be on break', away_overdue: 'Not back from break', late: s.late_minutes ? `Late · ${s.late_minutes} min` : 'Not in', absent: 'Absent', done: 'Done', scheduled: `From ${time(s.first_start)}`, off: 'Off' } as Record<string, string>)[s.status]}</Pill>
            </div>))}
        </Card>
        <ActivityFeed items={v2?.activity ?? []} />
      </div>
    </div>
  )
}

/** ok / near (within 25% above the alert level) / low / out */
export function displayStatus(s: { status: string; qty?: number | string; reorder_level?: number | string }) {
  // servers and cashiers get the status only, without quantities (F10)
  if (s.status !== 'ok' || s.qty == null) return s.status
  return Number(s.qty) <= Number(s.reorder_level) * 1.25 ? 'near' : 'ok'
}

// ───── 8.2 Reports (CSV + PDF export, R-EXPORT) ─────
const REPORTS = [
  ['report_sales_summary', 'Sales summary'], ['report_avg_cost', 'Average ingredient cost'], ['report_usage', 'Weekly usage tracker'],
  ['report_payroll_hours', 'Payroll hours (pay period)'], ['report_attendance', 'Attendance (for payroll)'], ['report_waste', 'Waste summary'], ['report_variance', 'Variance report'], ['report_refills', 'Refill analytics'],
] as const

export function Reports() {
  const auth = useAuth()
  const toast = useToast()
  const [rep, setRep] = useState<string>('report_sales_summary')
  const [from, setFrom] = useState(manilaDate(new Date(deviceNow().getTime() - 6 * 86400_000)))
  const [to, setTo] = useState(manilaDate(deviceNow()))
  const [busy, setBusy] = useState(false)
  const r = useRpc<any>(rep, { p_branch: auth.branchId, p_from: from, p_to: to })
  // REPORTS-2: redesigned screens get extra numbers, and Sales compares with the period just before
  const isNew = REDESIGNED.includes(rep)
  const xr = useRpc<any>('report_extras', { p_branch: auth.branchId, p_report: EXTRAS_KEY[rep] ?? 'sales', p_from: from, p_to: to }, { enabled: !!EXTRAS_KEY[rep] })
  const shift = (iso: string, n: number) => { const t = new Date(`${iso}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) }
  const len = Math.max(1, Math.round((new Date(`${to}T12:00:00Z`).getTime() - new Date(`${from}T12:00:00Z`).getTime()) / 86400000) + 1)
  const prevTo = shift(from, -1), prevFrom = shift(from, -len)
  const pr = useRpc<any>('report_sales_summary', { p_branch: auth.branchId, p_from: prevFrom, p_to: prevTo }, { enabled: rep === 'report_sales_summary' })
  const setRange = (days: number) => { const today = manilaDate(deviceNow()); setTo(today); setFrom(shift(today, -(days - 1))) }
  const branch = auth.branches.find((b) => b.id === auth.branchId)?.name ?? 'Branch'
  const doc = r.data === undefined ? null : buildReport(rep, r.data, { branch, from, to, preparedBy: auth.userName ?? 'Staff' })
  const csv = () => { if (doc) saveBlob(new Blob([toCsv({ ...doc, preparedAt: new Date() })], { type: 'text/csv;charset=utf-8' }), fileName(doc, 'csv')) }
  const pdf = async () => {
    if (!doc) return
    setBusy(true)
    try { saveBlob(await toPdf({ ...doc, preparedAt: new Date() }), fileName(doc, 'pdf')) }
    catch (e) { toast(`Could not make the PDF: ${(e as Error).message}`, 'error') }
    finally { setBusy(false) }
  }
  return (
    <div>
      <PageHeader title="Reports">
        <select className={`${inputCls} !w-60`} value={rep} onChange={(e) => setRep(e.target.value)}>{REPORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        {rep === 'report_payroll_hours' && (() => {
          // pay periods: 1st–15th and 16th–end of month
          const d = new Date(`${manilaDate(deviceNow())}T00:00:00Z`), y = d.getUTCFullYear(), m = d.getUTCMonth()
          const iso = (x: Date) => x.toISOString().slice(0, 10)
          const cur = d.getUTCDate() <= 15 ? [iso(new Date(Date.UTC(y, m, 1))), iso(new Date(Date.UTC(y, m, 15)))] : [iso(new Date(Date.UTC(y, m, 16))), iso(new Date(Date.UTC(y, m + 1, 0)))]
          const prev = d.getUTCDate() <= 15 ? [iso(new Date(Date.UTC(y, m - 1, 16))), iso(new Date(Date.UTC(y, m, 0)))] : [iso(new Date(Date.UTC(y, m, 1))), iso(new Date(Date.UTC(y, m, 15)))]
          return <><Button variant="ghost" onClick={() => { setFrom(prev[0]); setTo(prev[1]) }}>Last period</Button><Button variant="ghost" onClick={() => { setFrom(cur[0]); setTo(cur[1]) }}>This period</Button></>
        })()}
        <input type="date" className={`${inputCls} !w-40`} value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" className={`${inputCls} !w-40`} value={to} onChange={(e) => setTo(e.target.value)} />
        <Button variant="ghost" disabled={!doc} onClick={csv}>Download CSV</Button>
        <Button disabled={!doc || busy} onClick={pdf}>{busy ? 'Making PDF…' : 'Download PDF'}</Button>
      </PageHeader>
      <ErrorBox error={r.error} />
      {doc && isNew && <>
        <p className="text-silver text-sm mb-3">{doc.subtitle} · {period(from, to)}</p>
        {rep === 'report_sales_summary' && <SalesView d={r.data} prev={pr.data} x={xr.data} from={from} to={to} prevFrom={prevFrom} setRange={setRange} />}
        {rep === 'report_avg_cost' && <AvgCostView d={r.data} x={xr.data} />}
        {rep === 'report_usage' && <UsageView d={r.data} />}
        {rep === 'report_waste' && <WasteView d={r.data} x={xr.data} from={from} to={to} />}
        {rep === 'report_variance' && <VarianceView d={r.data} x={xr.data} />}
        {rep === 'report_refills' && <RefillsView d={r.data} x={xr.data} />}
      </>}
      {doc && !isNew && <>
        <p className="text-silver text-sm mb-3">{doc.subtitle} · {period(from, to)}</p>
        {doc.summary.length > 0 && <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3 mb-4">{doc.summary.map((s) => <Stat key={s.label} label={s.label} value={s.value} />)}</div>}
        {doc.sections.map((s) => { const t = totals(s); const right = (k?: string) => (k && k !== 'text' ? 'text-right' : 'text-left'); return (
          <Card key={s.title} className="mb-4">
            <h3 className="font-bold mb-2">{s.title}</h3>
            {s.rows.length === 0 ? <p className="text-silver text-sm">{s.empty ?? 'No data.'}</p> : (
              <div className="overflow-x-auto"><table className="w-full text-sm">
                <thead className="text-silver"><tr>{s.cols.map((c) => <th key={c.key} className={`p-1.5 whitespace-nowrap ${right(c.kind)}`}>{c.label}</th>)}</tr></thead>
                <tbody>{s.rows.slice(0, 300).map((row, i) => <tr key={i} className={`border-t border-charcoal-800 ${s.highlight?.(row) ? 'bg-amber-500/10' : ''}`}>
                  {s.cols.map((c) => <td key={c.key} className={`p-1.5 whitespace-nowrap ${right(c.kind)}`}>{fmt(row[c.key], c.kind) || '—'}</td>)}</tr>)}</tbody>
                {t && <tfoot><tr className="border-t-2 border-gold-400 font-bold">{s.cols.map((c) => <td key={c.key} className={`p-1.5 whitespace-nowrap ${right(c.kind)}`}>{fmt(t[c.key], c.kind)}</td>)}</tr></tfoot>}
              </table></div>
            )}
          </Card>) })}
        {doc.notes.map((x) => <p key={x} className="text-silver text-xs mb-1">{x}</p>)}
      </>}
    </div>
  )
}

// ───── Alerts / notifications ─────
export function AlertsPage() {
  const auth = useAuth()
  const toast = useToast()
  const nav = useNavigate()
  const n = useRpc<any[]>('get_notifications', { p_token: auth.token, p_branch: auth.branchId, p_limit: 100 })
  const unread = (n.data ?? []).filter((x) => !x.read).map((x) => x.id)
  const markRead = (ids: string[]) => mutate('mark_notifications_read', { p_token: auth.token, p_ids: ids }).then(() => n.refetch())
  // F3: tap an alert to open what it is about (and mark it read)
  const target = (x: any) => x.ref_table === 'reorder_lists' ? `/reorder?list=${x.ref_id}` : x.ref_table === 'items' ? (auth.can('kitchen', 'manager') ? '/stock' : null)
    : x.ref_table === 'reservations' ? '/reservations' : null
  const canReorder = auth.can('kitchen', 'manager') && auth.role !== 'owner'
  return (
    <div>
      <PageHeader title="Alerts">{unread.length > 0 && <Button onClick={() => markRead(unread)}>Mark all read</Button>}</PageHeader>
      <PushAlerts />
      {(n.data ?? []).length === 0 && <Empty>No alerts.</Empty>}
      {(n.data ?? []).map((x) => {
        const to = target(x)
        return (
          <Card key={x.id} className={`mb-2 ${!x.read ? (x.priority === 'high' ? '!border-amber-500' : '!border-gold-600') : 'opacity-70'}`}>
            <button className="w-full text-left" onClick={() => { if (!x.read) markRead([x.id]); if (to) nav(to) }}>
              <div className="flex justify-between gap-2"><strong>{x.title}</strong><span className="text-xs text-silver whitespace-nowrap">{dateTime(x.created_at)}</span></div>
              {x.body && <p className="text-sm text-silver">{x.body}</p>}
            </button>
            <div className="flex flex-wrap gap-2 mt-2">
              {canReorder && (x.kind === 'stock_low' || x.kind === 'stock_out') && x.ref_id && <Button className="!min-h-9" onClick={() => mutate('add_to_reorder', { p_token: auth.token, p_branch: auth.branchId, p_item_id: x.ref_id })
                .then((r) => { toast(r.result.status === 'already' ? `${r.result.name} is already on the reorder list` : `${r.result.name} added to the reorder list`, 'ok'); if (!x.read) markRead([x.id]) })
                .catch((e) => toast(e.message, 'error'))}>Add to reorder list</Button>}
              {to && <Button className="!min-h-9" variant="ghost" onClick={() => { if (!x.read) markRead([x.id]); nav(to) }}>Open</Button>}
              {!x.read && <Button className="!min-h-9" variant="ghost" onClick={() => markRead([x.id])}>Mark read</Button>}
            </div>
          </Card>
        )
      })}
    </div>
  )
}

// ───── Sync / outbox (§10) ─────
export function SyncPage() {
  const auth = useAuth()
  const items = useLiveQuery(() => localDb.outbox.toArray(), [], [])
  return (
    <div>
      <PageHeader title="Sync"><Button variant="gold" onClick={() => flushOutbox()}>Sync now</Button></PageHeader>
      <p className="text-silver mb-3">Actions saved while offline are posted in order when the device reconnects. Rejected ones are flagged to the manager and kept here.</p>
      {items.length === 0 && <Empty>Everything is synced.</Empty>}
      {items.map((i) => (
        <Card key={i.id} className={`mb-2 ${i.status === 'failed' ? '!border-red-600' : ''}`}>
          <div className="flex justify-between"><strong>{i.label}</strong><span className="text-xs text-silver">{dateTime(i.created_at)}</span></div>
          <div className="text-sm">{i.status === 'failed' ? <span className="text-red-300">Rejected: {i.error}</span> : 'Pending sync'}</div>
          {i.status === 'failed' && isManager(auth.role) && <button className="text-sm underline mt-1" onClick={() => localDb.outbox.delete(i.id!)}>Dismiss (reviewed)</button>}
        </Card>
      ))}
    </div>
  )
}

// ───── Admin: items, menu, tables, staff PINs, devices, settings ─────
export function AdminPage() {
  const auth = useAuth()
  // ?tab=items&new=1 comes from Live stock's "+ New item" (F7)
  const [tab, setTab] = useState<'people' | 'devices' | 'bridge' | 'items' | 'menu' | 'tables' | 'settings'>((new URLSearchParams(location.search).get('tab') as any) ?? 'people')
  return (
    <div>
      <PageHeader eyebrow="Back office" title="Setup" />
      <div className="flex flex-wrap gap-2 mb-4">
        {(['people', 'devices', 'bridge', 'items', 'menu', 'tables', 'settings'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`min-h-11 px-4 rounded-xl capitalize ${tab === t ? 'bg-gold-400 text-charcoal-950 font-semibold' : 'bg-charcoal-800'}`}>{t}</button>
        ))}
      </div>
      {!auth.can('manager') ? <p>Managers and the owner only.</p> : tab === 'people' ? <PeopleAdmin /> : tab === 'devices' ? <DevicesAdmin /> : tab === 'bridge' ? <BridgeAdmin />
        : tab === 'items' ? <ItemsAdmin /> : tab === 'menu' ? <MenuAdmin /> : tab === 'tables' ? <TablesAdmin /> : <SettingsAdmin />}
    </div>
  )
}

function useBootAdmin() {
  const auth = useAuth()
  return useRpc<any>('get_bootstrap', { p_branch: auth.branchId })
}

function ItemsAdmin() {
  const auth = useAuth()
  const toast = useToast()
  const boot = useBootAdmin()
  const [edit, setEdit] = useState<any>(new URLSearchParams(location.search).get('new') ? { stage: 'raw', base_unit: 'g', count_unit: 'kg', count_unit_factor: 1000, is_active: true } : null)
  const cats = new Map((boot.data?.categories ?? []).map((c: any) => [c.id, c.name]))
  return (
    <>
      <Button variant="gold" className="mb-3" onClick={() => setEdit({ stage: 'raw', base_unit: 'g', count_unit: 'kg', count_unit_factor: 1000, is_active: true })}>+ Item</Button>
      <div className="overflow-x-auto rounded-2xl border border-charcoal-700"><table className="w-full text-sm">
        <thead className="bg-charcoal-900 text-silver text-left"><tr><th className="p-2">Item</th><th className="p-2">Category</th><th className="p-2">Stage</th><th className="p-2">Unit</th><th className="p-2">Alert / Par</th><th className="p-2">g/plate</th><th className="p-2">Expiry</th><th className="p-2">Active</th></tr></thead>
        <tbody>{(boot.data?.items ?? []).map((i: any) => (
          <tr key={i.id} className="border-t border-charcoal-800 hover:bg-charcoal-900 cursor-pointer" onClick={() => setEdit(i)}>
            <td className="p-2">{i.name}</td><td className="p-2">{String(cats.get(i.category_id) ?? '')}</td><td className="p-2">{i.stage}</td><td className="p-2">{i.count_unit} ({i.count_unit_factor} {i.base_unit})</td>
            <td className="p-2">{qty(i.reorder_level, i)} / {qty(i.par_level, i)}</td><td className="p-2">{i.grams_per_plate ?? ''}</td><td className="p-2">{i.tracks_expiry ? `${i.shelf_life_days ?? '?'}d · warn ${i.near_expiry_days}d` : '—'}</td><td className="p-2">{i.is_active ? '✓' : '✕'}</td>
          </tr>))}</tbody></table></div>
      {edit && <Modal open wide onClose={() => setEdit(null)} title={edit.id ? edit.name : 'New item'}>
        <div className="grid sm:grid-cols-2 gap-x-3">
          <Field label="Name"><input className={inputCls} value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Category"><select className={inputCls} value={edit.category_id ?? ''} onChange={(e) => setEdit({ ...edit, category_id: e.target.value })}>
            <option value="">—</option>{(boot.data?.categories ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Stage"><select className={inputCls} value={edit.stage} onChange={(e) => setEdit({ ...edit, stage: e.target.value })}>{['raw', 'prepared', 'resale', 'supply'].map((s) => <option key={s}>{s}</option>)}</select></Field>
          <Field label="Base unit"><select className={inputCls} value={edit.base_unit} onChange={(e) => setEdit({ ...edit, base_unit: e.target.value })}>{['g', 'ml', 'pc'].map((s) => <option key={s}>{s}</option>)}</select></Field>
          <Field label="Count unit (e.g. kg, pack)"><input className={inputCls} value={edit.count_unit ?? ''} onChange={(e) => setEdit({ ...edit, count_unit: e.target.value })} /></Field>
          <Field label="Base units per count unit"><input className={inputCls} inputMode="decimal" value={edit.count_unit_factor ?? 1} onChange={(e) => setEdit({ ...edit, count_unit_factor: e.target.value })} /></Field>
          <Field label="Reorder / low alert (base units)"><input className={inputCls} inputMode="decimal" value={edit.reorder_level ?? 0} onChange={(e) => setEdit({ ...edit, reorder_level: e.target.value })} /></Field>
          <Field label="Par level (base units)"><input className={inputCls} inputMode="decimal" value={edit.par_level ?? 0} onChange={(e) => setEdit({ ...edit, par_level: e.target.value })} /></Field>
          <Field label="Grams per plate (refill items)"><input className={inputCls} inputMode="decimal" value={edit.grams_per_plate ?? ''} onChange={(e) => setEdit({ ...edit, grams_per_plate: e.target.value || null })} /></Field>
          <Field label="Shelf life (days)"><input className={inputCls} inputMode="numeric" value={edit.shelf_life_days ?? ''} onChange={(e) => setEdit({ ...edit, shelf_life_days: e.target.value || null })} /></Field>
          <Field label="Near-expiry warning (days)"><input className={inputCls} inputMode="numeric" value={edit.near_expiry_days ?? 3} onChange={(e) => setEdit({ ...edit, near_expiry_days: e.target.value })} /></Field>
          <Field label="Default supplier"><select className={inputCls} value={edit.default_supplier_id ?? ''} onChange={(e) => setEdit({ ...edit, default_supplier_id: e.target.value || null })}>
            <option value="">—</option>{(boot.data?.suppliers ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        </div>
        <div className="flex flex-wrap gap-4 mb-4">{[['tracks_expiry', 'Tracks expiry'], ['is_refillable', 'Refill item'], ['is_meat', 'Counts toward meat plate limit'], ['is_watch', 'Owner watch list'], ['is_active', 'Active']].map(([k, l]) => (
          <label key={k} className="flex items-center gap-2"><input type="checkbox" className="size-5" checked={!!edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.checked })} />{l}</label>))}</div>
        <Button variant="gold" className="w-full" onClick={() => mutate('upsert_item', { p_token: auth.token, p_branch: auth.branchId, p_item: edit })
          .then(() => { setEdit(null); boot.refetch(); toast('Saved', 'ok') }).catch((e) => toast(e.message, 'error'))}>Save item</Button>
      </Modal>}
    </>
  )
}

function MenuAdmin() {
  const auth = useAuth()
  const toast = useToast()
  const boot = useBootAdmin()
  const [first, setFirst] = useState<any>(null)
  return (
    <Card>
      <p className="text-sm text-silver mb-3">Prices are per branch and snapshotted on each order line, so changing a price never changes past sales.</p>
      {(boot.data?.menu_items ?? []).map((m: any) => (
        <div key={m.id} className="grid grid-cols-[1fr_110px_110px_110px_auto] gap-2 items-center py-1.5 border-b border-charcoal-800">
          <span>{m.name} <span className="text-xs text-silver">{m.item_type}</span></span>
          <input aria-label="Price" title="Price" className={`${inputCls} !min-h-10`} inputMode="decimal" defaultValue={m.price} onBlur={(e) => Number(e.target.value) !== Number(m.price) &&
            mutate('upsert_menu_item', { p_token: auth.token, p_branch: auth.branchId, p_row: { ...m, price: Number(e.target.value) } }).then(() => { toast('Price updated', 'ok'); boot.refetch() }).catch((x) => toast(x.message, 'error'))} />
          {m.item_type === 'unli_package'
            ? <input aria-label="Solo price" placeholder="Solo price" title="Price when 1 guest eats alone (blank = none)" className={`${inputCls} !min-h-10`} inputMode="decimal" defaultValue={m.solo_price ?? ''}
                onBlur={(e) => (e.target.value === '' ? null : Number(e.target.value)) !== (m.solo_price == null ? null : Number(m.solo_price)) &&
                  mutate('upsert_menu_item', { p_token: auth.token, p_branch: auth.branchId, p_row: { ...m, solo_price: e.target.value } }).then(() => { toast('Solo price updated', 'ok'); boot.refetch() }).catch((x) => toast(x.message, 'error'))} />
            : m.item_type === 'set_meal'
              // LUNCH-1: only items ticked here are limited to the lunch window (ordering and booking)
              ? <label className="text-sm flex items-center gap-1" title="Only orderable and bookable during lunch hours (11 AM–3 PM)"><input type="checkbox" checked={!!m.lunch_only} onChange={(e) =>
                  mutate('upsert_menu_item', { p_token: auth.token, p_branch: auth.branchId, p_row: { ...m, lunch_only: e.target.checked } })
                    .then(() => { toast(e.target.checked ? `${m.name}: lunch only` : `${m.name}: any time`, 'ok'); boot.refetch() }).catch((x) => toast(x.message, 'error'))} /> lunch only</label>
              // MENU-2: no fixed price — the cashier types it when ordering (EXTRA items, damaged-pot fee)
              : <label className="text-sm flex items-center gap-1" title="No fixed price: the cashier types the price when ordering"><input type="checkbox" checked={!!m.open_price} onChange={(e) =>
                  mutate('upsert_menu_item', { p_token: auth.token, p_branch: auth.branchId, p_row: { ...m, open_price: e.target.checked } })
                    .then(() => { toast(e.target.checked ? `${m.name}: price typed at order` : `${m.name}: fixed price`, 'ok'); boot.refetch() }).catch((x) => toast(x.message, 'error'))} /> type price</label>}
          <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={m.is_active} onChange={(e) =>
            mutate('upsert_menu_item', { p_token: auth.token, p_branch: auth.branchId, p_row: { ...m, is_active: e.target.checked } }).then(() => boot.refetch())} /> active</label>
          {m.item_type === 'unli_package' ? <Button className="!min-h-9" onClick={() => setFirst(m)}>First serving</Button> : <span />}
        </div>
      ))}
      {first && <FirstServing pkg={first} items={(boot.data?.items ?? []).filter((i: any) => i.is_active && i.stage !== 'supply')} onClose={() => setFirst(null)} />}
    </Card>
  )
}

// B2: what goes to the table when it opens (deducted from stock and listed on the "New table" ticket).
function FirstServing({ pkg, items, onClose }: { pkg: any; items: any[]; onClose: () => void }) {
  const auth = useAuth()
  const toast = useToast()
  const cur = useRpc<any[]>('get_first_serving', { p_package_id: pkg.id })
  const [rows, setRows] = useState<any[] | null>(null)
  const [pax, setPax] = useState(4)
  // FS-2: a row is either a stock item (deducted) or a ticket-only line (label + station, nothing off stock)
  const list: any[] = rows ?? (cur.data ?? []).map((r) => r.item_id ? { item_id: r.item_id, qty: String(r.qty), basis: r.basis }
    : { item_id: '', ticket: true, label: r.label ?? r.name, station: r.station ?? 'kitchen', qty: String(r.qty), basis: r.basis })
  const set = (i: number, k: string, v: string) => setRows(list.map((r, j) => (j === i ? { ...r, [k]: v } : r)))
  const byId = new Map(items.map((i) => [i.id, i]))
  const valid = list.every((r) => (r.ticket ? (r.label ?? '').trim().length > 1 : r.item_id) && Number(r.qty) > 0)
  return (
    <Modal open onClose={onClose} title={`First serving · ${pkg.name}`}>
      <p className="text-sm text-silver mb-3">Served when the table opens. It is deducted from stock right away and listed on the “New table” ticket. Refills keep deducting per plate.</p>
      {list.map((r, i) => (
        <div key={i} className="grid grid-cols-[1fr_90px_130px_auto] gap-2 mb-2 items-center">
          {r.ticket ? (
            <div className="grid grid-cols-[1fr_110px] gap-2">
              <input className={inputCls} placeholder="Ticket-only line (e.g. Kimchi Soup)" value={r.label} onChange={(e) => set(i, 'label', e.target.value)} />
              <select className={inputCls} value={r.station} onChange={(e) => set(i, 'station', e.target.value)}><option value="kitchen">Kitchen</option><option value="dispatch">Dispatch</option></select>
            </div>
          ) : (
          <select className={inputCls} value={r.item_id} onChange={(e) => set(i, 'item_id', e.target.value)}>
            <option value="">— item —</option>{items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}</select>)}
          <input className={inputCls} inputMode="decimal" placeholder={r.ticket ? 'qty' : byId.get(r.item_id)?.base_unit ?? 'g'} value={r.qty} onChange={(e) => set(i, 'qty', e.target.value)} />
          <select className={inputCls} value={r.basis} onChange={(e) => set(i, 'basis', e.target.value)}>
            <option value="per_person">per person</option><option value="per_table">per table</option></select>
          <button className="text-bad text-sm px-2" onClick={() => setRows(list.filter((_, j) => j !== i))} aria-label="Remove">✕</button>
        </div>))}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setRows([...list, { item_id: '', qty: '', basis: 'per_table' }])}>+ Add item</Button>
        <Button onClick={() => setRows([...list, { item_id: '', ticket: true, label: '', station: 'kitchen', qty: '1', basis: 'per_table' }])}>+ Ticket-only line</Button>
      </div>
      <p className="text-xs text-silver mt-1">Ticket-only lines (e.g. Kimchi Soup) go on the Kitchen or Dispatch ticket but take nothing off stock.</p>
      {list.length > 0 && valid && (
        <div className="mt-4 rounded-xl bg-charcoal-800 p-3 text-sm">
          <div className="flex items-center gap-2 mb-1">Preview for <input className={`${inputCls} !w-16 !min-h-8`} inputMode="numeric" value={pax} onChange={(e) => setPax(Number(e.target.value) || 1)} /> pax:</div>
          {list.map((r, i) => { const it = byId.get(r.item_id); const q = Number(r.qty) * (r.basis === 'per_person' ? pax : 1)
            return <div key={i}>{r.ticket ? `${r.label}: ${q.toLocaleString()} (ticket only, ${r.station})` : `${it?.name}: ${q.toLocaleString()} ${it?.base_unit}`}</div> })}
        </div>)}
      <Button variant="gold" className="w-full mt-4" disabled={!valid || cur.isLoading} onClick={() =>
        mutate('set_first_serving', { p_token: auth.token, p_package_id: pkg.id, p_rules: list.map((r) => r.ticket ? { label: r.label, station: r.station, qty: Number(r.qty), basis: r.basis } : { item_id: r.item_id, qty: Number(r.qty), basis: r.basis }) })
          .then(() => { toast('First serving saved', 'ok'); onClose() }).catch((e) => toast(e.message, 'error'))}>Save first serving</Button>
    </Modal>
  )
}

function TablesAdmin() {
  const auth = useAuth()
  const toast = useToast()
  const boot = useBootAdmin()
  const [label, setLabel] = useState('')
  return (
    <Card>
      <div className="flex gap-2 mb-3"><input className={inputCls} placeholder="New table label" value={label} onChange={(e) => setLabel(e.target.value)} />
        <Button variant="gold" disabled={!label} onClick={() => mutate('upsert_dining_table', { p_token: auth.token, p_branch: auth.branchId, p_row: { label, seats: 4, sort_order: 100 } })
          .then(() => { setLabel(''); boot.refetch() }).catch((e) => toast(e.message, 'error'))}>Add</Button></div>
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">{(boot.data?.tables ?? []).map((t: any) => (
        <div key={t.id} className="rounded-xl bg-charcoal-800 p-2 text-center"><div className="font-bold">{t.label}</div><div className="text-xs text-silver">{t.seats} seats · {t.zone ?? ''}</div>
          <button className="text-xs text-red-300 underline" onClick={() => mutate('upsert_dining_table', { p_token: auth.token, p_branch: auth.branchId, p_row: { ...t, is_active: false } }).then(() => boot.refetch())}>remove</button></div>))}</div>
    </Card>
  )
}

function SettingsAdmin() {
  const auth = useAuth()
  const toast = useToast()
  const boot = useBootAdmin()
  const [text, setText] = useState<string | null>(null)
  const settings = boot.data?.settings
  if (!settings) return null
  return (
    <Card>
      <p className="text-sm text-silver mb-2">Branch settings (§12.5). Changes apply without a new release. Admin only.</p>
      <textarea className={`${inputCls} font-mono text-xs min-h-96`} value={text ?? JSON.stringify(settings, null, 2)} onChange={(e) => setText(e.target.value)} />
      <Button variant="gold" className="mt-3" onClick={() => {
        try { const v = JSON.parse(text ?? '{}'); mutate('set_branch_settings', { p_token: auth.token, p_branch: auth.branchId, p_settings: v }).then(() => { toast('Settings saved', 'ok'); boot.refetch() }).catch((e) => toast(e.message, 'error')) }
        catch { toast('Not valid JSON', 'error') }
      }}>Save settings</Button>
      <div className="mt-4 text-sm"><h4 className="font-semibold">POS terminals</h4>
        {(boot.data?.terminals ?? []).map((t: any) => <div key={t.id}>{t.terminal_code}: invoice printing {t.invoice_printing_enabled ? 'ON' : 'OFF (manual booklet until BIR approval)'}</div>)}</div>
    </Card>
  )
}

export function NotFound() { return <Empty>Page not found. <Link className="underline" to="/">Home</Link></Empty> }
export { time }
