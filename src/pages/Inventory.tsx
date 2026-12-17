import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { isManager, useAuth } from '../lib/auth'
import { deviceNow, useRpc, useWakeLock } from '../lib/hooks'
import { cacheGet, cacheSet, mutate, uuid } from '../lib/outbox'
import { amount, dateTime, manilaDate, peso, qty } from '../lib/format'
import { BackLink, Button, Card, CardTitle, Empty, ErrorBox, Field, LevelBar, Modal, PageHeader, StatusChip, inputCls, useToast } from '../components/ui'
import { displayStatus } from './Manage'
import { readXlsx, type Sheet } from '../lib/xlsx'
import { countTabs, isAreaSheet, readAreaSheet, readCountSheet } from '../lib/countImport'

const useBoot = () => {
  const auth = useAuth()
  return useRpc<any>('get_bootstrap', { p_branch: auth.branchId }, { cache: true, staleTime: 60_000 })
}

// ───── 5.4 Live stock + 5.6 expiry / FIFO (F6 grams first, F7 summary cards, F9 per-item log) ─────
const Amount = ({ base, item, className = '' }: { base: number | string; item: any; className?: string }) => {
  const a = amount(base, item)
  return <span className={className}>{a.main}{a.sub ? <span className="block text-xs text-silver font-normal">{a.sub}</span> : null}</span>
}

export function StockPage() {
  const auth = useAuth()
  const toast = useToast()
  const nav = useNavigate()
  const boot = useBoot()
  const stock = useRpc<any[]>('get_live_stock', { p_branch: auth.branchId }, { cache: true, refetchInterval: 30_000 })
  const expiry = useRpc<any[]>('get_near_expiry', { p_branch: auth.branchId }, { cache: true })
  const [cat, setCat] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'' | 'low' | 'out' | 'near' | 'expiring'>('')
  const [detail, setDetail] = useState<any>(null)
  const all = (stock.data ?? []).map((r) => ({ ...r, st: displayStatus(r), exp: r.expired || r.near_expiry }))
  const count = (f: string) => all.filter((r) => f === 'expiring' ? r.exp : r.st === f).length
  const rows = all.filter((r) => (!cat || r.category_id === cat) && r.name.toLowerCase().includes(search.toLowerCase())
    && (!filter || (filter === 'expiring' ? r.exp : r.st === filter)))
  const cards: [typeof filter, string, string][] = [['low', 'Low stock', 'bad'], ['out', 'Out of stock', 'bad'], ['near', 'Getting low', 'warn'], ['expiring', 'Expiring soon', 'warn']]
  return (
    <div>
      <PageHeader eyebrow="Inventory" title="Live stock">
        <input className={`${inputCls} !w-48`} placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className={`${inputCls} !w-52`} value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">All categories</option>
          {(boot.data?.categories ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <Link to="/stock-log" className="min-h-12 inline-flex items-center px-4 rounded-xl bg-charcoal-800 border border-charcoal-700 text-sm">Stock log</Link>
        {(auth.role === 'owner' || auth.role === 'admin' || auth.roles.includes('admin')) &&
          <Button variant="gold" onClick={() => nav('/admin?tab=items&new=1')}>+ New item</Button>}
      </PageHeader>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        {cards.map(([f, label, tone]) => (
          <button key={f} onClick={() => setFilter(filter === f ? '' : f)}
            className={`rounded-2xl border p-4 text-left transition ${filter === f ? 'border-gold-400 bg-gold-400/10' : 'border-charcoal-700 bg-charcoal-900 hover:border-charcoal-600'}`}>
            <div className="label mb-1">{label}</div>
            <div className={`font-display text-3xl font-bold ${count(f) ? (tone === 'bad' ? 'text-bad' : 'text-warn') : ''}`}>{count(f)}</div>
            <div className="text-xs text-silver">{filter === f ? 'Showing these · tap to show all' : 'Tap to show'}</div>
          </button>))}
      </div>
      {filter === 'expiring' && (expiry.data ?? []).length > 0 && (
        <Card className="mb-4">
          <CardTitle right={<span className="text-xs text-silver">Tracked by batch · use oldest first</span>}>Expiring soon</CardTitle>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {expiry.data!.map((b) => (
              <div key={b.batch_id} className="flex items-center justify-between gap-2 rounded-xl bg-charcoal-800 border border-charcoal-700 px-3.5 py-2.5">
                <div><div className="font-semibold">{b.name}</div>
                  <div className="text-xs text-silver">{amount(b.qty_remaining, b).main} · {b.expired ? 'expired' : b.days_left === 0 ? 'expires today' : `${b.days_left} day(s) left`} ({b.expiry_date})</div></div>
                {b.expired ? <Button variant="danger" onClick={() => mutate('waste_expired_batch', { p_client_uuid: uuid(), p_token: auth.token, p_batch_id: b.batch_id })
                  .then(() => { toast('Logged as expired waste', 'ok'); expiry.refetch() }).catch((e) => toast(e.message, 'error'))}>Log waste</Button>
                  : <StatusChip status="expiring" />}
              </div>
            ))}
          </div>
        </Card>
      )}
      <ErrorBox error={stock.error} />
      <Card className="!p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left border-b border-charcoal-700">
              <th className="label font-semibold px-5 py-3">Item</th><th className="label font-semibold py-3 w-1/4 hidden sm:table-cell">Level vs par</th>
              <th className="label font-semibold py-3 px-3 text-right">On hand</th><th className="label font-semibold py-3 px-3">Status</th>
              <th className="label font-semibold py-3 px-3 hidden md:table-cell">Alert / Par</th><th className="label font-semibold py-3 pr-5 hidden lg:table-cell">Last movement</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={6} className="px-5 py-6 text-silver">No items match.</td></tr>}
              {rows.map((r) => (
                <tr key={r.item_id} className="border-t border-charcoal-800 hover:bg-charcoal-800/60 cursor-pointer" onClick={() => setDetail(r)}>
                  <td className="px-5 py-3 font-medium">{r.name}{r.grams_per_plate ? <span className="block text-xs text-silver font-normal">≈{Math.max(0, Math.floor(Number(r.qty) / Number(r.grams_per_plate)))} plates</span> : ''}</td>
                  <td className="py-3 pr-4 hidden sm:table-cell"><LevelBar value={Number(r.qty)} max={Number(r.par_level)} status={r.st} /></td>
                  <td className={`py-3 px-3 text-right whitespace-nowrap font-semibold ${Number(r.qty) < 0 ? 'text-bad' : ''}`}><Amount base={r.qty} item={r} /></td>
                  <td className="py-3 px-3"><div className="flex flex-wrap gap-1"><StatusChip status={r.st} />{r.expired ? <StatusChip status="expired" /> : r.near_expiry ? <StatusChip status="expiring" /> : null}</div></td>
                  <td className="py-3 px-3 hidden md:table-cell text-silver whitespace-nowrap">{Number(r.reorder_level) > 0 ? amount(r.reorder_level, r).main : 'No alert'} / {Number(r.par_level) > 0 ? amount(r.par_level, r).main : '—'}</td>
                  <td className="py-3 pr-5 hidden lg:table-cell text-silver whitespace-nowrap">{dateTime(r.last_movement_at)}</td>
                </tr>))}
            </tbody>
          </table>
        </div>
      </Card>
      <p className="text-xs text-silver mt-3">Getting low = within 25% above the alert level. Stock is kept in grams; kilograms are shown under each amount.</p>
      {detail && <ItemDialog item={detail} onClose={() => setDetail(null)} />}
    </div>
  )
}

function ItemDialog({ item, onClose }: { item: any; onClose: () => void }) {
  const auth = useAuth()
  const [tab, setTab] = useState<'log' | 'batches'>('log')
  const b = useRpc<any[]>('get_batches', { p_branch: auth.branchId, p_item_id: item.item_id }, { enabled: tab === 'batches' })
  const to = manilaDate(), from = manilaDate(new Date(Date.now() - 13 * 86400_000))
  const log = useRpc<any[]>('list_stock_movements', { p_branch: auth.branchId, p_from: from, p_to: to, p_item_id: item.item_id, p_type: null, p_limit: 200 }, { enabled: tab === 'log' })
  return (
    <Modal open onClose={onClose} title={item.name}>
      <div className="flex items-baseline justify-between mb-3">
        <div className="font-display text-2xl font-bold"><Amount base={item.qty} item={item} /></div>
        {item.avg_unit_cost != null && <span className="text-silver text-sm">Avg cost {peso(Number(item.avg_unit_cost) * Number(item.count_unit_factor))}/{item.count_unit}</span>}
      </div>
      <div className="flex gap-2 mb-3">
        {([['log', 'Stock log · 14 days'], ['batches', 'Batches (oldest first)']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`min-h-10 px-3 rounded-lg text-sm ${tab === k ? 'bg-gold-400 text-charcoal-950 font-semibold' : 'bg-charcoal-800'}`}>{l}</button>))}
      </div>
      {tab === 'batches' ? (
        <>
          {(b.data ?? []).length === 0 && <Empty>No batches with stock.</Empty>}
          {(b.data ?? []).map((x) => (
            <div key={x.id} className="flex justify-between border-b border-charcoal-700 py-2 text-sm">
              <span>{dateTime(x.received_at)} · {x.source_type}</span>
              <span>{amount(x.qty_remaining, item).main} left{x.expiry_date ? ` · exp ${x.expiry_date}` : ''}</span>
            </div>
          ))}
        </>
      ) : <MovementRows rows={log.data ?? []} loading={log.isLoading} showItem={false} />}
      <Link to={`/stock-log?item=${item.item_id}`} className="block text-sm text-gold-300 underline mt-3">Open the full stock log</Link>
    </Modal>
  )
}

function MovementRows({ rows, loading, showItem }: { rows: any[]; loading?: boolean; showItem: boolean }) {
  if (loading) return <p className="text-sm text-silver">Loading…</p>
  if (!rows.length) return <Empty>No stock changes in this period.</Empty>
  return (
    <div className="overflow-x-auto"><table className="w-full text-sm">
      <thead><tr className="text-left text-silver border-b border-charcoal-700">
        <th className="py-2 pr-3">When</th>{showItem && <th className="py-2 pr-3">Item</th>}<th className="py-2 pr-3 text-right">Change</th>
        <th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Reference</th><th className="py-2 pr-3">By</th>{rows.some((r) => r.value != null) && <th className="py-2 text-right">Value</th>}</tr></thead>
      <tbody>{rows.map((r) => { const a = amount(Math.abs(Number(r.qty_delta)), r), plus = Number(r.qty_delta) > 0; return (
        <tr key={r.id} className="border-b border-charcoal-800 align-top">
          <td className="py-2 pr-3 whitespace-nowrap text-silver">{dateTime(r.occurred_at)}</td>
          {showItem && <td className="py-2 pr-3">{r.name}</td>}
          <td className={`py-2 pr-3 text-right whitespace-nowrap font-semibold ${plus ? 'text-ok' : 'text-bad'}`}>{plus ? '+' : '−'}{a.main}{a.sub ? <span className="block text-xs text-silver font-normal">{a.sub}</span> : null}</td>
          <td className="py-2 pr-3 whitespace-nowrap">{r.type_label}</td>
          <td className="py-2 pr-3">{r.reference ?? '—'}</td>
          <td className="py-2 pr-3 whitespace-nowrap text-silver">{r.by ?? '—'}</td>
          {rows.some((x) => x.value != null) && <td className="py-2 text-right whitespace-nowrap">{r.value != null ? peso(r.value) : ''}</td>}
        </tr>) })}</tbody>
    </table></div>
  )
}

// F9: every stock change, with filters (kitchen, managers, owner, admin).
export function StockLogPage() {
  const auth = useAuth()
  const boot = useBoot()
  const params = new URLSearchParams(location.search)
  const [item, setItem] = useState(params.get('item') ?? '')
  const [type, setType] = useState('')
  const [from, setFrom] = useState(manilaDate(new Date(Date.now() - 6 * 86400_000)))
  const [to, setTo] = useState(manilaDate())
  const log = useRpc<any[]>('list_stock_movements', { p_branch: auth.branchId, p_from: from, p_to: to, p_item_id: item || null, p_type: type || null, p_limit: 1000 })
  const TYPES = [['first_serving', 'First serving'], ['refill', 'Refill'], ['sale', 'Sale'], ['delivery_in', 'Delivery'], ['production_in', 'Prep (made)'],
    ['production_out', 'Prep (used)'], ['waste', 'Waste'], ['count_adjustment', 'Count adjustment'], ['manual_adjustment', 'Manual adjustment'],
    ['void_reversal', 'Void (returned)'], ['opening_balance', 'Opening stock']]
  return (
    <div>
      <PageHeader eyebrow="Inventory" title="Stock log">
        <Link to="/stock" className="min-h-12 inline-flex items-center px-4 rounded-xl bg-charcoal-800 border border-charcoal-700 text-sm">← Live stock</Link>
      </PageHeader>
      <Card className="mb-4">
        <div className="grid sm:grid-cols-4 gap-3">
          <Field label="Item"><select className={inputCls} value={item} onChange={(e) => setItem(e.target.value)}>
            <option value="">All items</option>{(boot.data?.items ?? []).filter((i: any) => i.is_active).map((i: any) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
          <Field label="Type"><select className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All types</option>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="From"><input type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><input type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
      </Card>
      <ErrorBox error={log.error} />
      <Card><MovementRows rows={log.data ?? []} loading={log.isLoading} showItem /></Card>
    </div>
  )
}

// ───── 5.2 Deliveries ─────
// DELIV-2: typed like the paper receipt — quantity in grams (ml) for weighed items, the line's amount in pesos, no expiry
// (worked out from the item's shelf life). Picking a supplier lists its usual items.
type DLine = { item_id: string; qty: string; amount: string }
type DTab = { supplier_id: string; reference_no: string; payment_method: string; receipt_total: string; lines: DLine[] }
const blankLine = (): DLine => ({ item_id: '', qty: '', amount: '' })
const blankTab = (): DTab => ({ supplier_id: '', reference_no: '', payment_method: 'cash', receipt_total: '', lines: [blankLine()] })
/** Weighed items are typed in grams (ml); everything else in its count unit (pcs, packs, sacks). */
export const entryUnit = (i: any) => i && ['kg', 'L'].includes(i.count_unit) ? { f: 1, u: i.base_unit } : { f: Number(i?.count_unit_factor ?? 1), u: i?.count_unit ?? 'unit' }
// local "now" for a datetime-local field
const localNow = () => { const d = deviceNow(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }

// F8: one delivery session, one tab per supplier; everything is checked, then saved together.
export function DeliveryPage() {
  const auth = useAuth()
  const toast = useToast()
  const boot = useBoot()
  const items: any[] = (boot.data?.items ?? []).filter((i: any) => i.is_active)
  const suppliers: any[] = boot.data?.suppliers ?? []
  const [tabs, setTabs] = useState<DTab[]>([blankTab()])
  const [cur, setCur] = useState(0)
  const [received, setReceived] = useState(localNow())
  const [confirming, setConfirming] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const tab = tabs[cur] ?? tabs[0]
  const setTab = (patch: Partial<DTab>) => setTabs(tabs.map((t, j) => j === cur ? { ...t, ...patch } : t))
  const setLine = (i: number, patch: Partial<DLine>) => setTab({ lines: tab.lines.map((x, j) => j === i ? { ...x, ...patch } : x) })
  const used = (t: DTab) => t.lines.filter((l) => l.item_id && Number(l.qty) > 0)
  const tabTotal = (t: DTab) => used(t).reduce((a, l) => a + Number(l.amount || 0), 0)
  const pickSupplier = (id: string) => {
    const usual = items.filter((x) => x.default_supplier_id === id && ['raw', 'supply'].includes(x.stage))
    setTab({ supplier_id: id, lines: used(tab).length || !usual.length ? tab.lines : [...usual.map((x) => ({ item_id: x.id, qty: '', amount: '' })), blankLine()] })
  }
  const filled = tabs.filter((t) => used(t).length > 0)
  const grand = filled.reduce((a, t) => a + tabTotal(t), 0)
  const nLines = filled.reduce((a, t) => a + used(t).length, 0)
  const supName = (id: string) => suppliers.find((x) => x.id === id)?.name ?? 'No supplier'
  // anything a save would refuse, listed before the summary (F8)
  const problems = filled.flatMap((t, k) => t.receipt_total.trim() !== '' && Math.abs(Number(t.receipt_total) - tabTotal(t)) > 0.5
    ? [`${supName(t.supplier_id)} (tab ${k + 1}): the lines add up to ${peso(tabTotal(t))}, but the receipt says ${peso(Number(t.receipt_total))}`] : [])
  const submit = async () => {
    setErr(null)
    try {
      const r = await mutate('receive_deliveries', { p_client_uuid: uuid(), p_token: auth.token, p_branch: auth.branchId, p_deliveries: filled.map((t) => ({
        supplier_id: t.supplier_id || null, reference_no: t.reference_no, payment_method: t.payment_method,
        received_at: new Date(received).toISOString(), occurred_at: deviceNow().toISOString(),
        lines: used(t).map((l) => { const it = items.find((x) => x.id === l.item_id); return { item_id: l.item_id,
          qty: Number(l.qty) * entryUnit(it).f / Number(it?.count_unit_factor ?? 1), line_total: Number(l.amount || 0) } }) })) },
        { queueable: true, label: 'Delivery', branch_id: auth.branchId! })
      toast(r.queued ? 'Delivery saved offline — pending sync' : `Saved ${r.result.count} deliver${r.result.count === 1 ? 'y' : 'ies'} · ${peso(r.result.total)}`, 'ok')
      setTabs([blankTab()]); setCur(0); setReceived(localNow()); setConfirming(false)
    } catch (e) { setErr(e); setConfirming(false) }
  }
  return (
    <div>
      <PageHeader eyebrow="Inventory" title="Receive delivery" />
      <Card>
        <div className="grid sm:grid-cols-3 gap-3 mb-2">
          <Field label="Received (date and time)"><input type="datetime-local" className={inputCls} value={received} max={localNow()} onChange={(e) => setReceived(e.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap gap-2 mb-4 border-b border-charcoal-700 pb-3">
          {tabs.map((t, j) => (
            <button key={j} onClick={() => setCur(j)} className={`min-h-11 px-4 rounded-xl text-sm ${j === cur ? 'bg-gold-400 text-charcoal-950 font-semibold' : 'bg-charcoal-800'}`}>
              {t.supplier_id ? supName(t.supplier_id) : `Supplier ${j + 1}`}{used(t).length ? ` · ${used(t).length}` : ''}</button>))}
          <Button variant="ghost" onClick={() => { setTabs([...tabs, blankTab()]); setCur(tabs.length) }}>+ Supplier</Button>
          {tabs.length > 1 && <Button variant="ghost" onClick={() => { if (confirm('Remove this supplier tab?')) { setTabs(tabs.filter((_, j) => j !== cur)); setCur(0) } }}>Remove this tab</Button>}
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <Field label="Supplier"><select className={inputCls} value={tab.supplier_id} onChange={(e) => pickSupplier(e.target.value)}>
            <option value="">—</option>{suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label="Reference / invoice no."><input className={inputCls} value={tab.reference_no} onChange={(e) => setTab({ reference_no: e.target.value })} /></Field>
          <Field label="Payment"><select className={inputCls} value={tab.payment_method} onChange={(e) => setTab({ payment_method: e.target.value })}>
            {[['cash', 'Cash'], ['gcash', 'GCash'], ['bank', 'Bank transfer'], ['terms', 'Terms (pay later)']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        </div>
        <div className="hidden sm:grid sm:grid-cols-[2fr_1fr_1fr_auto] gap-2 text-xs text-silver mb-1 px-1">
          <span>Item</span><span>Quantity</span><span>Amount (₱, from the receipt)</span><span className="w-10" /></div>
        {tab.lines.map((l, i) => {
          const it = items.find((x) => x.id === l.item_id)
          const { u } = entryUnit(it)
          const per = it && Number(l.qty) > 0 && Number(l.amount) > 0 ? Number(l.amount) / (Number(l.qty) * entryUnit(it).f / Number(it.count_unit_factor)) : null
          return (
            <div key={i} className="grid grid-cols-2 sm:grid-cols-[2fr_1fr_1fr_auto] gap-2 mb-3 items-start">
              <label className="col-span-2 sm:col-span-1"><span className="sm:hidden text-xs text-silver">Item</span>
                <select className={inputCls} value={l.item_id} onChange={(e) => setLine(i, { item_id: e.target.value })}>
                  <option value="">Item…</option>{items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              <label><span className="sm:hidden text-xs text-silver">Quantity ({u})</span>
                <input className={inputCls} inputMode="decimal" placeholder={`Qty (${u})`} value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} />
                {it?.name === 'Eggs' && <span className="block text-xs text-silver mt-1">1 tray = 30 pcs</span>}</label>
              <label><span className="sm:hidden text-xs text-silver">Amount (₱)</span>
                <input className={inputCls} inputMode="decimal" placeholder="₱ amount" value={l.amount} onChange={(e) => setLine(i, { amount: e.target.value })} />
                {per !== null && <span className="block text-xs text-silver mt-1">{peso(per)} per {it.count_unit}</span>}</label>
              <button className="min-h-12 px-3 text-red-300" aria-label="Remove line" onClick={() => setTab({ lines: tab.lines.filter((_, j) => j !== i) })}>✕</button>
            </div>
          )
        })}
        <div className="flex flex-wrap items-center gap-3 mt-3">
          <Button variant="ghost" onClick={() => setTab({ lines: [...tab.lines, blankLine()] })}>+ Line</Button>
          <label className="flex items-center gap-2 text-sm">Receipt total ₱
            <input className={`${inputCls} !w-32`} inputMode="decimal" value={tab.receipt_total} onChange={(e) => setTab({ receipt_total: e.target.value })} />
            {tab.receipt_total.trim() !== '' && (Math.abs(Number(tab.receipt_total) - tabTotal(tab)) <= 0.5 ? <span className="text-emerald-300">✓ matches</span> : <span className="text-red-300">doesn't match</span>)}</label>
          <span className="ml-auto text-sm text-silver">This supplier <strong className="text-[#ece6da]">{peso(tabTotal(tab))}</strong></span>
          <span className="text-lg">All suppliers <strong>{peso(grand)}</strong></span>
          <Button variant="gold" disabled={!nLines} onClick={() => setConfirming(true)}>Save delivery</Button>
        </div>
        <ErrorBox error={err} />
      </Card>
      {confirming && (
        <Modal open onClose={() => setConfirming(false)} title="Save this delivery?">
          <p className="mb-3">{filled.length} supplier{filled.length === 1 ? '' : 's'}, {nLines} line{nLines === 1 ? '' : 's'}, {peso(grand)} · received {dateTime(new Date(received).toISOString())}</p>
          {filled.map((t, k) => (
            <div key={k} className="flex justify-between border-b border-charcoal-700 py-2 text-sm"><span>{supName(t.supplier_id)}{t.reference_no ? ` · ${t.reference_no}` : ''} · {t.payment_method}</span><span>{used(t).length} lines · {peso(tabTotal(t))}</span></div>))}
          {problems.length > 0 && <div className="rounded-xl bg-bad-bg text-bad p-3 my-3 text-sm">{problems.map((x) => <div key={x}>{x}</div>)}</div>}
          <div className="flex gap-2 mt-4">
            <Button className="flex-1" onClick={() => setConfirming(false)}>Back</Button>
            <Button variant="gold" className="flex-1" disabled={problems.length > 0} onClick={submit}>Save all</Button>
          </div>
        </Modal>
      )}
    </div>
  )
}

// ───── 5.3 Production / prep ─────
export function PrepPage() {
  const auth = useAuth()
  const toast = useToast()
  const boot = useBoot()
  const items = new Map<string, any>((boot.data?.items ?? []).map((i: any) => [i.id, i]))
  const recipes: any[] = boot.data?.prep_recipes ?? []
  const [recipe, setRecipe] = useState<any>(null)
  const [output, setOutput] = useState('')
  const outItem = recipe ? items.get(recipe.output_item_id) : null
  const factor = outItem ? entryUnit(outItem).f : 1   // DELIV-2: weighed output typed in grams
  const scale = recipe && output ? (Number(output) * factor) / Number(recipe.standard_output_qty) : 0
  return (
    <div>
      <PageHeader eyebrow="Inventory" title="Prep & production" />
      <div className="grid lg:grid-cols-2 gap-4">
        <Card>
          <h3 className="font-bold mb-3">Recipe</h3>
          <div className="grid sm:grid-cols-2 gap-2">
            {recipes.map((r) => (
              <button key={r.id} onClick={() => { setRecipe(r); setOutput(String(Math.round(Number(r.standard_output_qty) / entryUnit(items.get(r.output_item_id)).f * 100) / 100)) }}
                className={`rounded-xl border p-3 text-left transition ${recipe?.id === r.id ? 'border-gold-400 bg-gold-400/10' : 'border-charcoal-700 bg-charcoal-800 hover:border-charcoal-600'}`}>
                <div className="font-semibold">{items.get(r.output_item_id)?.name}</div><div className="text-xs text-silver">{r.notes}</div>
              </button>
            ))}
          </div>
        </Card>
        {recipe && <Card>
          <h3 className="font-bold mb-3">{outItem?.name}</h3>
          <Field label={['kg', 'L'].includes(outItem?.count_unit) ? `Actual output weight (${entryUnit(outItem).u})` : `Actual output (${outItem?.count_unit}s made)`} hint={['kg', 'L'].includes(outItem?.count_unit) ? 'Weigh marinated meats with sauce.' : 'Count what you made.'}><input className={inputCls} inputMode="decimal" value={output} onChange={(e) => setOutput(e.target.value)} /></Field>
          <p className="text-sm text-silver mb-2">Inputs deducted (scaled to actual output):</p>
          {recipe.inputs.map((x: any) => {
            const it = items.get(x.item_id)
            return <div key={x.item_id} className="flex justify-between py-1 border-b border-charcoal-700"><span>{it?.name}</span><span>{qty(Number(x.qty) * scale, it)}</span></div>
          })}
          <Button variant="gold" className="w-full mt-4" disabled={!Number(output)} onClick={() =>
            mutate('run_production', { p_client_uuid: uuid(), p_token: auth.token, p_branch: auth.branchId, p_recipe_id: recipe.id,
              p_output_qty: Number(output) * factor, p_occurred_at: deviceNow().toISOString() }, { queueable: true, label: 'Prep run', branch_id: auth.branchId! })
              .then((r) => toast(r.queued ? 'Prep saved offline' : `Prep logged · cost ${peso(r.result.unit_cost * Number(outItem?.count_unit_factor ?? 1))}/${outItem?.count_unit}`, 'ok'))
              .catch((e) => toast(e.message, 'error'))}>Log prep run</Button>
        </Card>}
      </div>
    </div>
  )
}

// ───── 5.7 Waste ─────
const REASONS = [['spoilage', 'Spoilage'], ['expired', 'Expired'], ['over_portioning', 'Over-portioning'], ['plate_waste', 'Plate waste'], ['dropped_damaged', 'Dropped / damaged'], ['other', 'Other (add note)']]
export function WastePage() {
  const auth = useAuth()
  const toast = useToast()
  const boot = useBoot()
  const items: any[] = (boot.data?.items ?? []).filter((i: any) => i.is_active)
  const [item, setItem] = useState('')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('spoilage')
  const [note, setNote] = useState('')
  const it = items.find((x) => x.id === item)
  // TRIM-1 (Dec 17): meat cut off a frozen meat is Trimmings (it goes into the meatballs), not waste.
  // The "Trimmings from <meat>" prep recipe moves the grams from the meat into Trimmings (Meatballs), 1:1.
  const trimRecipe = (boot.data?.prep_recipes ?? []).find((r: any) => r.is_active !== false
    && items.find((x) => x.id === r.output_item_id)?.name === 'Trimmings (Meatballs)'
    && r.inputs?.length === 1 && r.inputs[0].item_id === item)
  const [toTrim, setToTrim] = useState(true)
  const trimming = !!trimRecipe && toTrim
  const today = new Date(deviceNow().getTime() + 8 * 3600_000).toISOString().slice(0, 10)
  const [from, setFrom] = useState(new Date(deviceNow().getTime() + 8 * 3600_000 - 6 * 86400_000).toISOString().slice(0, 10))
  const [to, setTo] = useState(today)
  const log = useRpc<any[]>('list_waste', { p_branch: auth.branchId, p_from: from, p_to: to })
  return (
    <div>
      <PageHeader eyebrow="Inventory" title="Waste log" />
      <Card className="max-w-xl">
        <Field label="Item"><select className={inputCls} value={item} onChange={(e) => setItem(e.target.value)}><option value="">—</option>{items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label={`Quantity (${it?.count_unit ?? ''})`}><input className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        {trimRecipe && <Field label="Where does it go?"><div className="grid grid-cols-2 gap-2">
          <button onClick={() => setToTrim(true)} className={`min-h-12 rounded-xl border text-sm ${trimming ? 'border-gold-400 bg-gold-400/10 text-gold-200' : 'border-charcoal-700 bg-charcoal-800'}`}>Trimmings → meatballs</button>
          <button onClick={() => setToTrim(false)} className={`min-h-12 rounded-xl border text-sm ${!trimming ? 'border-gold-400 bg-gold-400/10 text-gold-200' : 'border-charcoal-700 bg-charcoal-800'}`}>Thrown away (waste)</button>
        </div><p className="text-xs text-silver mt-1">{trimming ? 'Not waste: the grams move from this meat into Trimmings (Meatballs).' : 'Real waste: spoiled, dropped or thrown out.'}</p></Field>}
        {!trimming && <><Field label="Reason"><div className="grid grid-cols-2 gap-2">{REASONS.map(([v, l]) => (
          <button key={v} onClick={() => setReason(v)} className={`min-h-12 rounded-xl border text-sm ${reason === v ? 'border-gold-400 bg-gold-400/10 text-gold-200' : 'border-charcoal-700 bg-charcoal-800'}`}>{l}</button>))}</div></Field>
        <Field label="Note"><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></Field></>}
        {trimming ? <Button variant="gold" className="w-full" disabled={!Number(amount)} onClick={() =>
          mutate('run_production', { p_client_uuid: uuid(), p_token: auth.token, p_branch: auth.branchId, p_recipe_id: trimRecipe.id,
            p_output_qty: Number(amount) * Number(it.count_unit_factor), p_occurred_at: deviceNow().toISOString() }, { queueable: true, label: 'Trimmings', branch_id: auth.branchId! })
            .then((r) => { toast(r.queued ? 'Saved offline' : `Moved to Trimmings (Meatballs)`, 'ok'); setAmount('') })
            .catch((e) => toast(e.message, 'error'))}>Move to Trimmings</Button>
        : <Button variant="gold" className="w-full" disabled={!item || !Number(amount)} onClick={() =>
          mutate('log_waste', { p_client_uuid: uuid(), p_token: auth.token, p_branch: auth.branchId, p_item_id: item, p_qty: Number(amount) * Number(it.count_unit_factor),
            p_reason: reason, p_note: note || null, p_occurred_at: deviceNow().toISOString() }, { queueable: true, label: 'Waste', branch_id: auth.branchId! })
            .then((r) => { toast(r.queued ? 'Saved offline' : `Waste logged · ${peso(r.result.value)}`, 'ok'); setAmount(''); setNote(''); log.refetch() })
            .catch((e) => toast(e.message, 'error'))}>Log waste</Button>}
      </Card>
      <WasteList log={log} from={from} to={to} setFrom={setFrom} setTo={setTo} />
    </div>
  )
}

// Every waste entry — from this form, Live Stock (expired batches) or a table — in one list (B5).
function WasteList({ log, from, to, setFrom, setTo }: { log: any; from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void }) {
  const [reasonF, setReasonF] = useState('')
  const [search, setSearch] = useState('')
  const rows: any[] = (log.data ?? []).filter((w: any) => (!reasonF || w.reason === reasonF) && (!search || w.name.toLowerCase().includes(search.toLowerCase())))
  const label = Object.fromEntries(REASONS) as Record<string, string>
  const showValue = rows.some((w) => w.value != null)
  return (
    <Card className="mt-4">
      <CardTitle right={<span className="text-xs text-silver">{rows.length} entr{rows.length === 1 ? 'y' : 'ies'}</span>}>Waste entries</CardTitle>
      <div className="flex flex-wrap gap-2 mb-3">
        <input type="date" className={`${inputCls} !w-40`} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
        <input type="date" className={`${inputCls} !w-40`} value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
        <select className={`${inputCls} !w-48`} value={reasonF} onChange={(e) => setReasonF(e.target.value)}>
          <option value="">All reasons</option>{REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <input className={`${inputCls} !w-48`} placeholder="Search item" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <ErrorBox error={log.error} />
      {rows.length === 0 ? <Empty>No waste logged in this period.</Empty> : (
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="text-left text-silver"><th className="p-2">When</th><th className="p-2">Item</th><th className="p-2 text-right">Qty</th><th className="p-2">Reason</th>
            <th className="p-2">Batch</th><th className="p-2">Logged by</th>{showValue && <th className="p-2 text-right">Value</th>}</tr></thead>
          <tbody>{rows.map((w) => (
            <tr key={w.id} className="border-t border-charcoal-800 align-top">
              <td className="p-2 whitespace-nowrap">{dateTime(w.logged_at)}</td>
              <td className="p-2 font-medium">{w.name}{w.table_label ? <span className="text-silver"> · T{w.table_label}</span> : ''}</td>
              <td className="p-2 text-right whitespace-nowrap">{qty(w.qty, w)}</td>
              <td className="p-2">{label[w.reason] ?? w.reason}{w.note ? <div className="text-xs text-silver">{w.note}</div> : null}</td>
              <td className="p-2 text-xs text-silver">{w.batch_expiry ? `exp. ${w.batch_expiry}` : w.batch_received ? `recv. ${w.batch_received.slice(0, 10)}` : '—'}</td>
              <td className="p-2">{w.logged_by ?? '—'}</td>
              {showValue && <td className="p-2 text-right">{w.value != null ? peso(w.value) : ''}</td>}
            </tr>))}</tbody>
        </table></div>
      )}
    </Card>
  )
}

// ───── 5.8 Counts ─────
export function CountsPage() {
  const auth = useAuth()
  const boot = useBoot()
  const nav = useNavigate()
  const list = useRpc<any[]>('list_counts', { p_branch: auth.branchId })
  return (
    <div>
      <PageHeader eyebrow="Inventory" title="Stock counts">
        {/* COUNT-2: Taft counts at closing only; yesterday's closing is today's opening */}
        {!boot.data?.settings?.counts_closing_only && <Button variant="gold" onClick={() => nav('/counts/new/opening')}>Opening count</Button>}
        <Button variant="gold" onClick={() => nav('/counts/new/closing')}>Closing count</Button>
        <Button onClick={() => nav('/counts/new/spot')}>Spot count</Button>
      </PageHeader>
      <Card>
        {(list.data ?? []).length === 0 && <Empty>No counts yet.</Empty>}
        {(list.data ?? []).map((c) => (
          <Link key={c.id} to={`/counts/${c.id}`} className="flex flex-wrap justify-between gap-2 border-b border-charcoal-700 py-3 hover:bg-charcoal-800 px-2 rounded">
            <span><strong className="capitalize">{c.count_type}</strong> · {c.business_date} · {c.counted_by_name}</span>
            <span>{c.flagged > 0 && <span className="text-amber-300 mr-3">{c.flagged} flagged</span>}{peso(c.variance_value)} · <span className="capitalize">{c.status}</span></span>
          </Link>
        ))}
      </Card>
    </div>
  )
}

const NEW_LABEL: Record<string, string> = { 'Frozen Meats': 'New delivery', Vegetables: 'New delivery', 'Ready-to-Serve Meats': 'New prep / marinated',
  'Side Dishes': 'New produce', Sauces: 'New produce' }

export function CountSheet() {
  const { type } = useParams()
  const auth = useAuth()
  const toast = useToast()
  const nav = useNavigate()
  useWakeLock()
  const boot = useBoot()
  const stock = useRpc<any[]>('get_live_stock', { p_branch: auth.branchId }, { cache: true })
  const list = useRpc<any[]>('list_counts', { p_branch: auth.branchId })
  const lastClosing = (list.data ?? []).find((c) => c.count_type === 'closing')
  const prev = useRpc<any>('get_count', { p_count_id: lastClosing?.id }, { enabled: type === 'opening' && !!lastClosing })
  // COUNT-2: closing-only branches see the count like their Excel sheet: opening, new delivery/prep, closing, usage,
  // weighed items in grams (ml), everything else in its count unit (packs, sacks, cups)
  const sheetMode = !!boot.data?.settings?.counts_closing_only && type !== 'opening'
  const sheet = useRpc<any>('get_count_sheet', { p_branch: auth.branchId }, { enabled: sheetMode })
  const sheetRow = new Map<string, any>((sheet.data?.items ?? []).map((x: any) => [x.item_id, x]))
  const entry = (i: any) => sheetMode && ['kg', 'L'].includes(i.count_unit) ? { f: 1, u: i.base_unit } : { f: Number(i.count_unit_factor), u: i.count_unit }
  const fmt = (v: number) => v.toLocaleString('en-PH', { maximumFractionDigits: 2 })
  const draftKey = `count-draft-${auth.branchId}-${type}${sheetMode ? '-areas' : ''}`
  const [values, setValues] = useState<Record<string, string>>({})
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [err, setErr] = useState<unknown>(null)
  const [allReason, setAllReason] = useState('')
  // COUNT-DBL-1: one request id per count screen (a repeat tap is ignored by the server) and Submit locks while sending
  const [countUuid] = useState(() => uuid())
  const [sending, setSending] = useState(false)
  useEffect(() => { cacheGet<any>(draftKey).then((d) => { if (d) { setValues(d.values ?? {}); setReasons(d.reasons ?? {}) } }) }, [draftKey])
  const cats: any[] = boot.data?.categories ?? []
  const items: any[] = (boot.data?.items ?? []).filter((i: any) => i.is_active)
  const expected = new Map((stock.data ?? []).map((s) => [s.item_id, Number(s.qty)]))
  const prevCounted = new Map<string, number>((prev.data?.lines ?? []).map((l: any) => [l.item_id, Number(l.counted_qty)]))
  const saveDraft = (v = values, r = reasons) => cacheSet(draftKey, { values: v, reasons: r })

  // INV-SHEET4-1: counted by area like Taft's sheet; an item in two areas (dips, ready meats) has a box in each, added up
  const areasOf = (i: any): string[] => (Array.isArray(i.count_areas) && i.count_areas.length ? i.count_areas : ['kitchen'])
  const boxes = (i: any) => areasOf(i).map((a) => values[`${i.id}@${a}`]).filter((v) => v !== undefined && v !== '')
  const total = (i: any) => { const b = boxes(i); return b.length ? b.reduce((t, v) => t + Number(v), 0) : null }
  const submit = async () => {
    if (sending) return
    setErr(null)
    const lines = sheetMode
      ? items.filter((i) => total(i) !== null).map((i) => ({ item_id: i.id, counted: total(i)! * entry(i).f / Number(i.count_unit_factor), reason: reasons[i.id]?.trim() || allReason.trim() || null }))
      : items.filter((i) => values[i.id] !== undefined && values[i.id] !== '')
      .map((i) => ({ item_id: i.id, counted: Number(values[i.id]) * entry(i).f / Number(i.count_unit_factor), reason: reasons[i.id]?.trim() || allReason.trim() || null }))
    setSending(true)
    try {
      const r = await mutate('submit_count', { p_client_uuid: countUuid, p_token: auth.token, p_branch: auth.branchId, p_count_type: type, p_lines: lines,
        p_occurred_at: deviceNow().toISOString() }, { queueable: true, label: `${type} count`, branch_id: auth.branchId! })
      await cacheSet(draftKey, null)
      toast(r.queued ? 'Count saved offline — will submit when online' : 'Count submitted for approval', 'ok')
      nav(r.queued ? '/counts' : `/counts/${r.result.id}`)
    } catch (e) { setErr(e); setSending(false) }
  }

  return (
    <div>
      <BackLink to="/counts" label="Counts" />
      <PageHeader title={`${type?.[0].toUpperCase()}${type?.slice(1)} count`}>
        <span className="text-sm text-silver self-center">Enter in count units. Weigh marinated meats with sauce. Draft saves on this device.</span>
        {sheetMode && <ExcelImport items={items} entry={entry} areasOf={areasOf} onLoad={(v) => { const nv = { ...values, ...v }; setValues(nv); saveDraft(nv) }} />}
      </PageHeader>
      {sheetMode && [...cats].sort((x, y) => Number(x.sort_order) - Number(y.sort_order)).map((c) => {
        const list = items.filter((i) => i.category_id === c.id).sort((x, y) => Number(x.sort_order) - Number(y.sort_order))
        if (!list.length) return null
        // COUNT-LAYOUT-1: the same columns as the Excel sheet. Ready meats: DISPATCH + KITCHEN, CLOSING is their total.
        const split = list.some((i) => areasOf(i).length > 1)
        const newLabel = NEW_LABEL[c.name] ?? 'New arrival / stock'
        const cols = split ? 'grid-cols-[minmax(150px,1.4fr)_85px_95px_100px_100px_90px_90px_80px_minmax(120px,1fr)]'
          : 'grid-cols-[minmax(150px,1.4fr)_85px_95px_110px_90px_80px_minmax(120px,1fr)]'
        return (
          <Card key={c.id} className="mb-3 overflow-x-auto">
            <div className={split ? 'min-w-[960px]' : 'min-w-[760px]'}>
              <div className={`grid ${cols} gap-2 items-end text-xs font-bold uppercase tracking-wide text-silver pb-2 border-b border-charcoal-700`}>
                <span className="text-gold-200 normal-case text-base">{c.name}</span><span className="text-right">Opening</span><span className="text-right">{newLabel}</span>
                {split ? <><span>Dispatch</span><span>Kitchen</span><span className="text-right">Closing</span></> : <span>Closing</span>}
                <span className="text-right">Daily usage</span><span className="text-right">Waste</span><span>Note</span>
              </div>
              {list.map((i) => {
                const { f, u } = entry(i), r = sheetRow.get(i.id), ars = areasOf(i)
                const open = Number(r?.opening ?? 0) / f, added = Number(r?.new ?? 0) / f, waste = Number(r?.waste ?? 0) / f
                const tot = total(i)
                const used = tot !== null ? open + added - tot : null
                const box = (a: string, ph: string) => (
                  <input key={a} className={inputCls} inputMode="decimal" placeholder={ph} value={values[`${i.id}@${a}`] ?? ''}
                    onChange={(e) => { const nv = { ...values, [`${i.id}@${a}`]: e.target.value }; setValues(nv); saveDraft(nv) }} />)
                return (
                  <div key={i.id} className={`grid ${cols} gap-2 items-center py-1.5 border-b border-charcoal-800`}>
                    <span>{i.name} <span className="text-xs text-silver">({u})</span></span>
                    <span className="text-right tabular-nums">{fmt(open)}</span>
                    <span className="text-right tabular-nums">{added ? fmt(added) : '—'}</span>
                    {split ? (ars.length > 1 ? <>{box('dispatch', 'Dispatch')}{box('kitchen', 'Kitchen')}<span className="text-right tabular-nums font-bold">{tot !== null ? fmt(tot) : ''}</span></>
                      : <><span /><span />{box(ars[0], u)}</>) : box(ars[0], u)}
                    <span className={`text-right tabular-nums ${used !== null && used < 0 ? 'text-red-300' : ''}`}>{used !== null ? fmt(used) : ''}</span>
                    <span className="text-right tabular-nums text-silver">{waste ? fmt(waste) : '—'}</span>
                    <input className={inputCls} placeholder="Note (if needed)" value={reasons[i.id] ?? ''}
                      onChange={(e) => { const nr = { ...reasons, [i.id]: e.target.value }; setReasons(nr); saveDraft(values, nr) }} />
                  </div>
                )
              })}
            </div>
          </Card>
        )
      })}
      {!sheetMode && cats.map((c) => {
        const list = items.filter((i) => i.category_id === c.id)
        if (!list.length) return null
        return (
          <Card key={c.id} className="mb-3">
            <h3 className="font-bold mb-2">{c.name}</h3>
            {!sheetMode && list.map((i) => {
              const exp = (expected.get(i.id) ?? 0) / Number(i.count_unit_factor)
              const pre = prevCounted.has(i.id) ? prevCounted.get(i.id)! / Number(i.count_unit_factor) : null
              const v = values[i.id]
              const diff = v !== undefined && v !== '' ? Number(v) - exp : null
              return (
                <div key={i.id} className="grid grid-cols-[1fr_120px] sm:grid-cols-[1fr_140px_160px_1fr] gap-2 items-center py-2 border-b border-charcoal-800">
                  <span>{i.name}</span>
                  <input className={inputCls} inputMode="decimal" placeholder={pre !== null ? String(pre) : i.count_unit} value={v ?? ''}
                    onChange={(e) => { const nv = { ...values, [i.id]: e.target.value }; setValues(nv); saveDraft(nv) }} />
                  <span className="text-xs text-silver hidden sm:block">{type === 'opening' && pre !== null ? `last close ${pre} ${i.count_unit}` : `expected ${exp.toFixed(2)} ${i.count_unit}`}
                    {diff !== null && Math.abs(diff) > 0.0005 && <span className={`block ${diff < 0 ? 'text-red-300' : 'text-emerald-300'}`}>{diff > 0 ? '+' : ''}{diff.toFixed(3)}</span>}</span>
                  <input className={`${inputCls} col-span-2 sm:col-span-1`} placeholder="Reason (if different)" value={reasons[i.id] ?? ''}
                    onChange={(e) => { const nr = { ...reasons, [i.id]: e.target.value }; setReasons(nr); saveDraft(values, nr) }} />
                </div>
              )
            })}
          </Card>
        )
      })}
      {type === 'closing' && <Card className="mb-3">
        <Field label="Reason for all differences (optional)">
          <input className={inputCls} value={allReason} onChange={(e) => setAllReason(e.target.value)} placeholder="e.g. Reset to Excel count Dec 16" /></Field>
        <p className="text-xs text-silver">Used for every item that needs a reason and has no note of its own. A manager sees it when approving.</p>
      </Card>}
      <ErrorBox error={err} />
      <div className="flex gap-2">
        {type === 'opening' && prev.data && <Button onClick={() => { const v: Record<string, string> = {}; prevCounted.forEach((q, id) => { const it = items.find((x) => x.id === id); if (it) v[id] = String(q / Number(it.count_unit_factor)) }); setValues(v); saveDraft(v) }}>Pre-fill from last closing</Button>}
        <Button variant="gold" big disabled={sending} onClick={submit}>{sending ? 'Submitting…' : 'Submit count'}</Button>
      </div>
    </div>
  )
}

export function CountDetail() {
  const { id } = useParams()
  const auth = useAuth()
  const toast = useToast()
  const c = useRpc<any>('get_count', { p_count_id: id })
  const [accept, setAccept] = useState<Set<string>>(new Set())
  const [summary, setSummary] = useState<any>(null)
  const d = c.data
  if (!d) return <ErrorBox error={c.error ?? new Error('Loading…')} />
  return (
    <div>
      <BackLink to="/counts" label="Counts" />
      <PageHeader title={`${d.count_type} count · ${d.business_date}`}>
        <span className="self-center capitalize">{d.status}</span>
        {d.status === 'submitted' && isManager(auth.role) && <Button variant="gold" onClick={() =>
          mutate('approve_count', { p_token: auth.token, p_count_id: d.id, p_approve_items: [...accept] })
            .then((r) => { toast('Approved — ledger adjusted', 'ok'); setSummary(r.result.shift_summary); c.refetch() }).catch((e) => toast(e.message, 'error'))}>
          Approve{d.count_type === 'opening' ? ` (${accept.size} adjustments)` : ''}</Button>}
      </PageHeader>
      <div className="overflow-x-auto rounded-2xl border border-charcoal-700">
        <table className="w-full text-sm">
          <thead className="bg-charcoal-900 text-silver text-left"><tr><th className="p-2">Item</th><th className="p-2">Expected</th><th className="p-2">Counted</th><th className="p-2">Variance</th><th className="p-2">%</th><th className="p-2">₱</th><th className="p-2">Reason</th>{d.count_type === 'opening' && <th className="p-2">Post?</th>}</tr></thead>
          <tbody>{d.lines.map((l: any) => (
            <tr key={l.item_id} className={`border-t border-charcoal-800 ${l.needs_reason ? 'bg-amber-950/30' : ''}`}>
              <td className="p-2">{l.name}</td><td className="p-2">{qty(l.expected_qty, l)}</td><td className="p-2">{qty(l.counted_qty, l)}</td>
              <td className={`p-2 ${Number(l.variance_qty) < 0 ? 'text-red-300' : Number(l.variance_qty) > 0 ? 'text-emerald-300' : ''}`}>{qty(l.variance_qty, l)}</td>
              <td className="p-2">{l.variance_pct ?? '—'}</td><td className="p-2">{peso(l.variance_value)}</td><td className="p-2">{l.reason ?? (l.needs_reason ? '⚠ needed' : '')}</td>
              {d.count_type === 'opening' && <td className="p-2">{Number(l.variance_qty) !== 0 && d.status === 'submitted' &&
                <input type="checkbox" className="size-5" checked={accept.has(l.item_id)} onChange={(e) => { const n = new Set(accept); e.target.checked ? n.add(l.item_id) : n.delete(l.item_id); setAccept(n) }} />}</td>}
            </tr>))}</tbody>
        </table>
      </div>
      {summary && <ShiftSummary s={summary} />}
    </div>
  )
}

export function ShiftSummary({ s }: { s: any }) {
  return (
    <Card className="mt-4">
      <h3 className="font-bold mb-2">Shift summary · {s.business_date}</h3>
      <div className="grid sm:grid-cols-3 gap-3 text-sm">
        <div><div className="text-silver">Net sales</div><div className="text-xl font-bold">{peso((s.sales?.days ?? []).reduce((a: number, d: any) => a + Number(d.net), 0))}</div></div>
        <div><div className="text-silver">Waste items</div><div className="text-xl font-bold">{s.waste.length}</div></div>
        <div><div className="text-silver">Low stock</div><div className="text-xl font-bold">{s.low_stock.length}</div></div>
      </div>
      {s.variances.length > 0 && <p className="mt-2 text-sm">Largest variances: {s.variances.slice(0, 5).map((v: any) => `${v.name} ${peso(v.variance_value)}`).join(', ')}</p>}
    </Card>
  )
}

// ───── 5.9 Suppliers ─────
export function SuppliersPage() {
  const auth = useAuth()
  const toast = useToast()
  const list = useRpc<any[]>('get_suppliers', { p_branch: auth.branchId })
  const [edit, setEdit] = useState<any>(null)
  return (
    <div>
      <PageHeader eyebrow="Inventory" title="Suppliers">{isManager(auth.role) && <Button variant="gold" onClick={() => setEdit({ name: '', phones: [] })}>+ Supplier</Button>}</PageHeader>
      <div className="grid md:grid-cols-2 gap-3">
        {(list.data ?? []).map((s) => (
          <Card key={s.id}>
            <div className="flex justify-between"><h3 className="font-bold">{s.name}</h3>{isManager(auth.role) && <button className="text-sm underline" onClick={() => setEdit(s)}>Edit</button>}</div>
            <p className="text-sm text-silver">{s.contact_person} · {s.payment_terms}</p>
            <div className="flex flex-wrap gap-2 my-2">
              {(s.phones ?? []).map((p: string) => <a key={p} className="rounded-lg bg-charcoal-700 px-3 py-2" href={`tel:${p}`}>📞 {p}</a>)}
              {s.viber && <a className="rounded-lg bg-purple-800 px-3 py-2" href={`viber://chat?number=${encodeURIComponent(s.viber)}`}>Viber</a>}
              {s.messenger && <a className="rounded-lg bg-blue-800 px-3 py-2" href={`https://m.me/${s.messenger}`} target="_blank" rel="noreferrer">Messenger</a>}
            </div>
            {s.items.length > 0 && <table className="w-full text-xs mt-2"><thead className="text-silver"><tr><th className="text-left">Item</th><th>Last</th><th>Simple avg</th><th>Weighted avg</th></tr></thead>
              <tbody>{s.items.map((i: any) => { const f = Number(i.count_unit_factor); return (
                <tr key={i.item_id}><td>{i.name}</td><td className="text-center">{peso(i.last_unit_price * f)}/{i.count_unit}</td>
                  <td className="text-center">{i.simple_avg ? peso(i.simple_avg * f) : '—'}</td><td className="text-center">{i.weighted_avg ? peso(i.weighted_avg * f) : '—'}</td></tr>) })}</tbody></table>}
          </Card>
        ))}
      </div>
      {edit && <Modal open onClose={() => setEdit(null)} title={edit.id ? 'Edit supplier' : 'New supplier'}>
        {['name', 'contact_person', 'viber', 'messenger', 'email', 'address', 'payment_terms', 'notes'].map((k) => (
          <Field key={k} label={k.replace('_', ' ')}><input className={inputCls} value={edit[k] ?? ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} /></Field>))}
        <Field label="Phones (comma separated)"><input className={inputCls} value={(edit.phones ?? []).join(', ')} onChange={(e) => setEdit({ ...edit, phones: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></Field>
        <Button variant="gold" className="w-full" onClick={() => mutate('upsert_supplier', { p_token: auth.token, p_branch: auth.branchId, p_row: edit })
          .then(() => { setEdit(null); list.refetch() }).catch((e) => toast(e.message, 'error'))}>Save</Button>
      </Modal>}
    </div>
  )
}

// ───── 5.10 Reorder with dual approval ─────
export function ReorderPage() {
  const auth = useAuth()
  const toast = useToast()
  const lists = useRpc<any[]>('list_reorder_lists', { p_branch: auth.branchId })
  const [openId, setOpenId] = useState<string | null>(new URLSearchParams(location.search).get('list'))
  const STATUS: Record<string, string> = { draft: 'Draft', submitted: 'Submitted · waiting for manager', manager_approved: 'Manager approved · waiting for JD',
    owner_approved: 'Approved', ordered: 'Ordered', received: 'Received', rejected: 'Rejected' }
  return (
    <div>
      <PageHeader eyebrow="Inventory" title="Reorder requests">
        {auth.can('kitchen', 'manager') && auth.role !== 'owner' && <Button variant="gold" onClick={() => mutate('generate_reorder_list', { p_token: auth.token, p_branch: auth.branchId })
          .then((r) => { setOpenId(r.result.id); lists.refetch(); toast(`${r.result.lines.length} item(s) on the request`, 'ok') }).catch((e) => toast(e.message, 'error'))}>List all low and out items</Button>}
      </PageHeader>
      <p className="text-sm text-silver mb-3">Kitchen adds items and submits → staff physically check each line → manager approves → JD gives final approval (or a manager approves for JD when he is away, with a note) → ordered → received.</p>
      <Card>
        {(lists.data ?? []).length === 0 && <Empty>No reorder requests yet. Tap "List all low and out items", or use "Add to reorder list" on a Low / Out alert.</Empty>}
        {(lists.data ?? []).map((l) => (
          <button key={l.id} className="w-full flex flex-wrap justify-between gap-2 border-b border-charcoal-700 py-3 px-2 hover:bg-charcoal-800 rounded text-left" onClick={() => setOpenId(l.id)}>
            <span>{dateTime(l.created_at)} · {l.lines} items</span><span>{l.est_total != null && Number(l.est_total) > 0 ? `≈ ${peso(l.est_total)} · ` : ''}<strong>{STATUS[l.status] ?? l.status}</strong></span>
          </button>
        ))}
      </Card>
      {openId && <ReorderDetail id={openId} status={STATUS} onClose={() => { setOpenId(null); lists.refetch() }} />}
    </div>
  )
}

function ReorderDetail({ id, status, onClose }: { id: string; status: Record<string, string>; onClose: () => void }) {
  const auth = useAuth()
  const toast = useToast()
  const l = useRpc<any>('get_reorder_list', { p_list_id: id })
  const d = l.data
  const act = (name: string, args: Record<string, unknown>, ok?: string) => mutate(name, { p_token: auth.token, p_list_id: id, ...args })
    .then(() => { l.refetch(); if (ok) toast(ok, 'ok') }).catch((e) => toast(e.message, 'error'))
  const isMgr = auth.can('manager'), isOwner = auth.role === 'owner' || auth.role === 'admin'
  const open = d && (d.status === 'draft' || d.status === 'submitted')
  const editable = d && (d.status === 'draft' || (d.status === 'submitted' && isMgr) || (d.status === 'manager_approved' && isOwner))
  const unchecked = (d?.lines ?? []).filter((x: any) => !x.checked_at).length
  const [counts, setCounts] = useState<Record<string, string>>({})
  const bySupplier = useMemo(() => {
    const m = new Map<string, any[]>()
    for (const x of d?.lines ?? []) m.set(x.supplier_name ?? 'No supplier', [...(m.get(x.supplier_name ?? 'No supplier') ?? []), x])
    return [...m.entries()]
  }, [d])
  if (!d) return null
  const cu = (x: any, v: number | string | null | undefined) => v == null ? '—' : `${(Number(v) / Number(x.count_unit_factor)).toLocaleString('en-PH', { maximumFractionDigits: 2 })} ${x.count_unit}`
  return (
    <Modal open onClose={onClose} title={`Reorder · ${status[d.status] ?? d.status}`} wide>
      {open && unchecked > 0 && <p className="rounded-xl bg-warn-bg text-warn p-3 mb-3 text-sm font-semibold">Have staff double-check before approving: {unchecked} line(s) not physically checked yet.</p>}
      {(d.lines ?? []).length === 0 && <Empty>No items yet.</Empty>}
      {bySupplier.map(([sup, lines]) => (
        <div key={sup} className="mb-4">
          <div className="flex justify-between items-center mb-1"><h3 className="font-bold">{sup}</h3>
            {['owner_approved', 'ordered'].includes(d.status) && <Button variant="ghost" onClick={() => {
              const text = `Hi! Order from Golden Korean BBQ:\n${lines.map((x) => `• ${x.name}: ${(x.final_qty / x.count_unit_factor).toFixed(2)} ${x.count_unit}`).join('\n')}\nThank you!`
              if (navigator.share) navigator.share({ text }).catch(() => {}); else navigator.clipboard.writeText(text).then(() => toast('Message copied', 'ok'))
            }}>Copy / share message</Button>}</div>
          {lines.map((x) => (
            <div key={x.item_id} className="grid sm:grid-cols-[1fr_110px_1.3fr_90px] gap-2 items-center py-2 border-b border-charcoal-800 text-sm">
              <span>{x.name}<span className="block text-xs text-silver">System says {cu(x, x.on_hand)} · suggested {cu(x, x.suggested_qty)}</span></span>
              {editable ? <label className="text-xs text-silver">Order ({x.count_unit})<input className={`${inputCls} !min-h-10`} inputMode="decimal" defaultValue={(x.final_qty / x.count_unit_factor).toFixed(2)}
                onBlur={(e) => Number(e.target.value) !== Number((x.final_qty / x.count_unit_factor).toFixed(2)) && act('update_reorder_line', { p_item_id: x.item_id, p_final_qty_count: Number(e.target.value) })} /></label>
                : <span>Order {cu(x, x.final_qty)}</span>}
              <div>
                {x.checked_at
                  ? <span className="text-ok text-xs">✓ Physically checked: {cu(x, x.checked_qty)} on hand · {x.checked_by_name} · {dateTime(x.checked_at)}</span>
                  : open ? <div className="flex gap-1">
                      <input className={`${inputCls} !min-h-10`} inputMode="decimal" placeholder={`Counted (${x.count_unit})`} value={counts[x.item_id] ?? ''} onChange={(e) => setCounts({ ...counts, [x.item_id]: e.target.value })} />
                      <Button className="!min-h-10" disabled={counts[x.item_id] == null || counts[x.item_id] === ''} onClick={() => act('check_reorder_line', { p_item_id: x.item_id, p_counted_count: Number(counts[x.item_id]) })}>✓ Checked</Button>
                    </div> : <span className="text-xs text-silver">Not checked</span>}
                {x.checked_at && open && <button className="text-xs underline text-silver ml-2" onClick={() => { const v = prompt(`Counted quantity (${x.count_unit})`, String(Number(x.checked_qty) / Number(x.count_unit_factor))); if (v != null && v !== '') act('check_reorder_line', { p_item_id: x.item_id, p_counted_count: Number(v) }) }}>recount</button>}
              </div>
              <span className="text-right">{x.est_cost == null ? '' : !(Number(x.est_unit_price) > 0) ? <span className="text-xs text-silver">No price yet</span> : peso(x.est_cost)}{open && <button className="block ml-auto text-xs text-red-300 underline" onClick={() => { if (confirm(`Remove ${x.name}?`)) act('remove_reorder_line', { p_item_id: x.item_id }) }}>remove</button>}</span>
            </div>
          ))}
        </div>
      ))}
      {(d.lines ?? []).some((x: any) => x.est_cost != null) && (() => {
        // RO-1: the estimate only counts items with a known price; say how many have none yet
        const priced = (d.lines ?? []).filter((x: any) => Number(x.est_unit_price) > 0)
        const missing = (d.lines ?? []).length - priced.length
        return <p className="text-right font-semibold mb-2">≈ {peso(priced.reduce((a: number, x: any) => a + Number(x.est_cost), 0))}
          {missing > 0 && <span className="text-silver font-normal text-sm"> · {missing} item{missing === 1 ? '' : 's'} without a price</span>}</p>
      })()}
      <p className="text-sm text-silver mb-3">
        {d.submitted_name && `Submitted by ${d.submitted_name} · `}{d.manager_name && `Manager: ${d.manager_name} ✓ `}
        {d.owner_name && (d.owner_is_owner ? `· JD: ${d.owner_name} ✓` : `· Approved for JD by ${d.owner_name}: “${d.owner_away_note}”`)}{d.reject_reason && `Rejected: ${d.reject_reason}`}</p>
      <div className="flex flex-wrap gap-2">
        {d.status === 'draft' && auth.can('kitchen', 'manager') && <Button variant="gold" disabled={!(d.lines ?? []).length} onClick={() => act('submit_reorder', {}, 'Sent to the manager and JD')}>Submit to manager</Button>}
        {open && isMgr && <Button variant="gold" disabled={unchecked > 0} title={unchecked ? 'Every line must be physically checked first' : ''} onClick={() => act('approve_reorder', { p_level: 'manager' })}>Approve (manager){unchecked ? ` · ${unchecked} unchecked` : ''}</Button>}
        {d.status === 'manager_approved' && auth.role === 'owner' && <Button variant="gold" onClick={() => act('approve_reorder', { p_level: 'owner' })}>Final approval (JD)</Button>}
        {d.status === 'manager_approved' && isMgr && auth.role !== 'owner' && <Button onClick={() => { const n = prompt('Approve for JD (owner away). Why can’t JD approve? e.g. “JD away until Dec 9”'); if (n?.trim()) act('approve_reorder_for_owner', { p_note: n }) }}>Approve for JD (owner away)</Button>}
        {d.status === 'owner_approved' && isMgr && <Button variant="gold" onClick={() => act('mark_reorder_ordered', {})}>Mark ordered</Button>}
        {['draft', 'submitted', 'manager_approved'].includes(d.status) && isMgr && <Button variant="danger" onClick={() => { const r = prompt('Reason for rejecting?'); if (r) act('reject_reorder', { p_reason: r }) }}>Reject</Button>}
      </div>
    </Modal>
  )
}

// COUNT-IMPORT-1: fill the closing count from the kitchen's Excel inventory sheet (pick the file and the day's tab);
// the kitchen still checks and submits it, and a manager approves it as usual.
function ExcelImport({ items, entry, areasOf, onLoad }: { items: any[]; entry: (i: any) => { f: number; u: string }; areasOf: (i: any) => string[]; onLoad: (v: Record<string, string>) => void }) {
  const toast = useToast()
  const [sheets, setSheets] = useState<Sheet[] | null>(null)
  const [tab, setTab] = useState('')
  const [result, setResult] = useState<{ filled: number; blank: string[]; unmatched: string[]; missing: string[] } | null>(null)
  const pick = async (f: File | undefined) => {
    if (!f) return
    try {
      const all = await readXlsx(await f.arrayBuffer())
      const days = countTabs(all)
      if (!days.length) { toast('No count tabs (like "DEC 15" or the area sheet) in this file.', 'error'); return }
      setSheets(days); setTab(days[0].name); setResult(null)
    } catch (e: any) { toast(e.message ?? 'Could not read the file.', 'error') }
  }
  const load = () => {
    const ws = sheets?.find((x) => x.name === tab)
    if (!ws) return
    // area sheets give a count per area; old day tabs give one total (it goes in the item's first area box)
    const r = isAreaSheet(ws) ? readAreaSheet(ws) : (() => { const o = readCountSheet(ws); return { ...o, counts: new Map([...o.counts].map(([k, n]) => [k, o.areas.get(k) ?? new Map([['', n]])])) } })()
    const byName = new Map(items.map((i) => [i.name, i]))
    const v: Record<string, string> = {}, missing: string[] = []
    for (const [name, byArea] of r.counts) {
      const it = byName.get(name)
      if (!it) { missing.push(name); continue }
      const ars = areasOf(it)
      for (const [a, base] of byArea) {
        const area = ars.includes(a) ? a : ars[0]
        const prev = Number(v[`${it.id}@${area}`] ?? 0)
        v[`${it.id}@${area}`] = String(Math.round((prev + base / entry(it).f) * 1000) / 1000)
      }
    }
    onLoad(v)
    setResult({ filled: Object.keys(v).length, blank: r.blank, unmatched: r.unmatched, missing })
    toast(`Filled ${Object.keys(v).length} items from ${tab}. Check them, then submit.`, 'ok')
  }
  return (
    <div className="w-full rounded-xl border border-charcoal-700 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">Import from Excel</span>
        <input type="file" accept=".xlsx" onChange={(e) => pick(e.target.files?.[0])} className="text-xs" />
        {sheets && <select className={`${inputCls} !w-32 !min-h-10`} value={tab} onChange={(e) => setTab(e.target.value)}>
          {sheets.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}</select>}
        {sheets && <Button onClick={load}>Fill the count</Button>}
      </div>
      <p className="text-xs text-silver mt-1">Reads the area sheet (Kitchen / Dispatch / Cashier) or a day tab: CLOSING plus "(+) Dispatch". Nothing is saved until you submit the count.</p>
      {result && <div className="text-xs mt-2 space-y-1">
        <div className="text-emerald-300">{result.filled} items filled.</div>
        {result.blank.length > 0 && <div className="text-warn">Blank in the sheet (left empty here): {result.blank.join(', ')}</div>}
        {result.unmatched.length > 0 && <div className="text-silver">Rows not in the system: {result.unmatched.join(', ')}</div>}
        {result.missing.length > 0 && <div className="text-silver">Not active in the system: {result.missing.join(', ')}</div>}
      </div>}
    </div>
  )
}
