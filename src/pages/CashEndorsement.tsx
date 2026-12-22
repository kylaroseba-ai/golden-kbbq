// CASH-1: the Handover slip (one cashier shift's count, endorsement and sign-off); CASH-2: the whole-day Cash Endorsement Form.
// Shown after closing a shift: 80 mm printout, A4 PDF for JD, and the manager's sign-off.
import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { deviceNow, useRpc } from '../lib/hooks'
import { mutate, uuid } from '../lib/outbox'
import { daySummaryPayload, endorsementPayload, shiftReportPayload } from '../lib/printLayout'
import { useBridge } from './Bridge'
import { dateTime } from '../lib/format'
import { fileName, saveBlob, toPdf, type ReportDoc } from '../lib/reportExport'
import { Button, ErrorBox, useManagerPin, useToast } from '../components/ui'

export const DENOMS = [1000, 500, 200, 100, 50, 20, 10, 5, 1, 0.25]
export const denomLabel = (d: number) => (d < 1 ? `${Math.round(d * 100)}¢` : `₱${d.toLocaleString('en-PH')}`)
const money = (v: any) => (v == null ? '—' : '₱' + Number(v).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
export const METHOD: Record<string, string> = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', card: 'Card', bank: 'Bank transfer' }
export const MOVE: Record<string, string> = { cash_in: 'Cash in', cash_out: 'Cash out', expense: 'Expense' }

export function CashEndorsement({ shiftId }: { shiftId: string }) {
  const auth = useAuth()
  const toast = useToast()
  const askPin = useManagerPin()
  const r = useRpc<any>('get_cash_endorsement', { p_shift_id: shiftId })
  const bridge = useBridge()
  const [busy, setBusy] = useState(false)
  const d = r.data
  if (!d) return <ErrorBox error={r.error ?? new Error('Loading…')} />
  const denoms: [number, number][] = DENOMS.map((k) => [k, Number(d.denominations?.[String(k)] ?? 0)] as [number, number]).filter(([, q]) => q > 0)
  const expenses = (d.moves ?? []).filter((m: any) => m.kind === 'expense')
  const others = (d.moves ?? []).filter((m: any) => m.kind !== 'expense')
  const L = ({ k, v, b }: { k: string; v: any; b?: boolean }) => <div className={`flex justify-between gap-2 ${b ? 'font-bold' : ''}`}><span>{k}</span><span>{money(v)}</span></div>
  const Dash = () => <div className="border-t border-dashed border-black my-1" />

  // a manager signed in signs directly; on the cashier tablet the manager enters their PIN
  const sign = async (override?: string | null): Promise<void> => {
    setBusy(true)
    try {
      await mutate('approve_cash_shift', { p_token: auth.token, p_shift_id: shiftId, p_override: override ?? null })
      toast('Shift signed', 'ok'); r.refetch()
    } catch (e: any) {
      if (e.code === 'NEEDS_MANAGER' && !override) { const tok = await askPin('The manager checks the count and signs the shift.'); if (tok) return sign(tok) }
      else toast(e.message, 'error')
    } finally { setBusy(false) }
  }

  const pdf = async () => {
    setBusy(true)
    try {
      const doc = endorsementDoc(d)
      saveBlob(await toPdf(doc), fileName(doc, 'pdf'))
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
  }

  return (
    <div className="mt-4">
      <div className="no-print flex flex-wrap justify-end gap-2 mb-2">
        {!d.approved_at && <Button disabled={busy} onClick={() => sign()}>Manager sign-off</Button>}
        <Button disabled={busy} onClick={pdf}>A4 PDF</Button>
        {/* PRINT-2: the gold button prints on the receipt printer; paper is the small link */}
        {bridge.installed && <Button variant="gold" onClick={() => mutate('enqueue_print', { p_token: auth.token, p_branch: auth.branchId, p_kind: 'endorsement', p_ref_id: shiftId,
          p_payload: endorsementPayload(d, DENOMS) }).then(() => toast('Handover slip sent to the receipt printer', 'ok')).catch((e) => toast(e.message, 'error'))}>Print handover slip</Button>}
        <Button variant={bridge.installed ? 'ghost' : 'gold'} onClick={() => window.print()}>{bridge.installed ? 'Print on A4' : 'Print handover slip'}</Button>
      </div>
      <div className="bg-white text-black rounded-lg p-4 w-fit mx-auto">
        <div className="receipt w-[72mm] font-mono text-[11px] leading-snug">
          <div className="text-center font-bold text-[13px]">HANDOVER SLIP</div>
          <div className="text-center">{d.store}</div>
          <div className="flex justify-between"><span>Date: {d.business_date}</span><span>Shift {d.shift_number}</span></div>
          <div>Cashier: {d.opened_by}</div>
          <div>{dateTime(d.opened_at)} – {d.closed_at ? dateTime(d.closed_at) : 'open'}</div>
          <Dash />
          <L k="Change fund" v={d.change_fund} /><L k="Petty cash fund" v={d.petty_cash_fund} /><L k="Starting cash in drawer" v={d.cash_drawer.starting_cash} />
          <Dash />
          <div className="text-center font-bold">Sales (POS)</div>
          {Object.entries(d.by_method ?? {}).map(([m, v]) => <L key={m} k={METHOD[m] ?? m} v={v} />)}
          <L k="Total sales (POS)" v={d.pos_sales} b />
          <L k="Actual cash + online" v={d.actual_cash_plus_online} />
          <L k={Number(d.over_short) < 0 ? 'Short' : 'Over'} v={Math.abs(Number(d.over_short ?? 0))} b />
          <Dash />
          {/* EXPENSE-2: all expenses (petty cash first, the rest from sales) are "less replenish", like the paper form */}
          <div className="text-center font-bold">Expenses</div>
          {expenses.length === 0 && <div>No expenses</div>}
          {expenses.map((m: any, i: number) => <div key={i}><div className="flex justify-between gap-2"><span>{m.purpose}{m.approved_by ? ` · ok ${m.approved_by}` : ''}</span><span>{money(m.amount)}</span></div>
            <div className="text-[10px] pl-2">{Number(m.from_sales) > 0 ? `${money(Number(m.amount) - Number(m.from_sales))} petty + ${money(m.from_sales)} sales` : 'petty cash'}</div></div>)}
          {expenses.length > 0 && <L k="Total expenses" v={d.expenses_total} />}
          {Number(d.replenish_carry) > 0 && <L k="Petty cash spent last shift" v={d.replenish_carry} />}
          <L k="LESS REPLENISH" v={d.replenish_petty} b />
          <div className="flex justify-between"><span>Petty cash: start {money(d.petty_start)} · left</span><span>{money(d.petty_left)}</span></div>
          <L k="Petty cash after replenish" v={1000} b />
          {others.length > 0 && <><Dash /><div className="text-center font-bold">Cash in / out</div>
            {others.map((m: any, i: number) => <div key={i} className="flex justify-between gap-2"><span>{MOVE[m.kind]}: {m.purpose}</span><span>{money(m.amount)}</span></div>)}</>}
          <Dash />
          <div className="text-center font-bold">Cash count</div>
          {denoms.map(([k, q]) => <div key={k} className="flex justify-between"><span>{denomLabel(k)} × {q}</span><span>{money(k * q)}</span></div>)}
          <L k="Total cash" v={d.counted_cash} b />
          <L k={d.replenished_out ? 'Replenish petty cash (already taken out)' : 'Less: replenish petty cash'} v={d.replenish_take} />
          <L k="Ending cash (to turn over)" v={d.cash_to_turn_over} b />
          {Number(d.carried_in) > 0 && <div>Includes {money(d.carried_in)} from the shift before</div>}
          <Dash />
          <div className="text-center font-bold">Turnover · endorsed to closing shift</div>
          <div>Endorsed to: {d.endorsed_to ?? '—'}</div>
          <L k="Change fund endorsed" v={d.endorsed_change_fund} /><L k="Petty cash endorsed" v={d.endorsed_petty_cash} />
          {d.notes && <div>Note: {d.notes}</div>}
          <Dash />
          <div>Checked by: {d.approved_by ? `${d.approved_by} · ${dateTime(d.approved_at)}` : '________________'}</div>
          <div className="mt-3">Cashier signature: ____________</div>
          <div className="mt-3">Received by: ____________</div>
          <div className="text-center text-[9px] mt-2">Internal record — not an official receipt</div>
        </div>
      </div>
    </div>
  )
}

/** SLIP-2: the shift's petty cash fund (₱1,000 at most); expenses come out of it. */
export const pettyFund = (d: any) => Math.min(Number(d.petty_cash_fund) > 0 ? Number(d.petty_cash_fund) : 1000, 1000)

/** The same form as an A4 PDF for JD (uses the report PDF layout). */
export function endorsementDoc(d: any): ReportDoc {
  const peso = (k: string, v: any) => ({ k, v: v == null ? null : Number(v) })
  const sales = [...Object.entries(d.by_method ?? {}).map(([m, v]) => peso(METHOD[m] ?? m, v)), peso('Total sales (POS)', d.pos_sales),
    peso('Actual cash + online', d.actual_cash_plus_online), peso(Number(d.over_short) < 0 ? 'Short' : 'Over', Math.abs(Number(d.over_short ?? 0)))]
  const funds = [peso('Change fund', d.change_fund), peso('Petty cash fund', d.petty_cash_fund), peso('Starting cash in drawer', d.cash_drawer?.starting_cash),
    peso('Total cash', d.counted_cash), peso('Less replenish (all expenses)', d.replenish_petty), peso(d.replenished_out ? 'Replenish petty cash (already taken out)' : 'Less: replenish petty cash', d.replenish_take), peso('Ending cash (to turn over)', d.cash_to_turn_over), ...(Number(d.carried_in) > 0 ? [peso('  Includes cash from the shift before', d.carried_in)] : []),
    peso('Change fund endorsed', d.endorsed_change_fund), peso('Petty cash endorsed', d.endorsed_petty_cash)]
  const count = DENOMS.map((k) => ({ d: denomLabel(k), q: Number(d.denominations?.[String(k)] ?? 0), amt: k * Number(d.denominations?.[String(k)] ?? 0) })).filter((x) => x.q > 0)
  const moves = (d.moves ?? []).map((m: any) => ({ kind: MOVE[m.kind] ?? m.kind, purpose: m.purpose, by: m.by ?? '', ok: m.approved_by ?? '', amt: Number(m.amount) }))
  const short = Number(d.over_short ?? 0)
  return {
    id: 'handover-slip', title: 'Handover Slip', branch: String(d.store ?? '').replace(/^Golden (Korean BBQ|Baboy) — /, ''),
    subtitle: `Shift ${d.shift_number} · cashier ${d.opened_by} · ${dateTime(d.opened_at)} – ${d.closed_at ? dateTime(d.closed_at) : 'open'}`,
    from: d.business_date, to: d.business_date, preparedBy: d.opened_by ?? '—', preparedAt: new Date(),
    summary: [
      { label: 'Total sales (POS)', value: money(d.pos_sales) },
      { label: 'Cash + online', value: money(d.actual_cash_plus_online) },
      { label: short < 0 ? 'Short' : 'Over', value: money(Math.abs(short)) },
      { label: 'Ending cash', value: money(d.cash_to_turn_over) },
    ],
    sections: [
      { title: 'Sales', cols: [{ key: 'k', label: 'Item' }, { key: 'v', label: 'Amount', kind: 'peso' }], rows: sales },
      { title: 'Funds and drawer', cols: [{ key: 'k', label: 'Item' }, { key: 'v', label: 'Amount', kind: 'peso' }], rows: funds },
      { title: 'Expenses and cash in / out', empty: 'None.',
        cols: [{ key: 'kind', label: 'Type' }, { key: 'purpose', label: 'Purpose' }, { key: 'by', label: 'By' }, { key: 'ok', label: 'Approved by' }, { key: 'amt', label: 'Amount', kind: 'peso' }],
        rows: moves },
      { title: 'Cash count', empty: 'Not counted by bills and coins.', totalLabel: 'Total cash',
        cols: [{ key: 'd', label: 'Bill / coin' }, { key: 'q', label: 'Pieces', kind: 'int' }, { key: 'amt', label: 'Amount', kind: 'peso', total: true }], rows: count },
    ],
    notes: [
      `Endorsed to: ${d.endorsed_to ?? '—'}.`,
      d.approved_by ? `Checked and signed in the system by ${d.approved_by} on ${dateTime(d.approved_at)}.` : 'Not yet signed by a manager in the system.',
      ...(d.notes ? [`Cashier's note: ${d.notes}`] : []),
    ],
    signatures: ['Cashier', 'Endorsed to', 'Supervisor / Manager'],
  }
}

// ───── CASH-2: the day's form (both cashier shifts), in Taft's paper layout ─────
const php = (v: any) => (v == null ? null : Number(v))
const hm = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }) : '—')
const shiftName = (i: number, n: number) => (n === 1 ? 'Shift' : i === 0 ? 'Opening shift' : i === n - 1 ? 'Closing shift' : `Shift ${i + 1}`)

/** Totals the paper form works out by hand (closed shifts only: an open shift has no count yet). */
export function dayTotals(d: any) {
  const shifts: any[] = (d.shifts ?? []).filter((s: any) => s.closed_at)
  const sum = (f: (s: any) => number) => shifts.reduce((a, s) => a + f(s), 0)
  const pos = sum((s) => Number(s.pos_sales ?? 0))
  const cashOnline = sum((s) => Number(s.actual_cash_plus_online ?? 0))
  const expenses = sum((s) => Number(s.expenses_total ?? 0))
  const cashCounted = sum((s) => Number(s.counted_cash ?? 0) - Number(s.cash_drawer?.starting_cash ?? 0))
  const open = (d.shifts ?? []).length - shifts.length
  return { pos, cashOnline, over: Math.round((cashOnline - pos) * 100) / 100, expenses, onHand: Math.round((cashCounted - expenses) * 100) / 100, open }
}

export function dayEndorsementDoc(d: any): ReportDoc {
  const shifts: any[] = d.shifts ?? [], n = shifts.length, tot = dayTotals(d)
  const first = shifts[0], last = shifts[n - 1]
  const sections: ReportDoc['sections'] = []
  const item = (k: string, v: any, kind: 'peso' | 'text' = 'peso') => ({ k, v: kind === 'peso' ? php(v) : v })
  // page 1: the shifts side by side, as on the paper form
  const col = (i: number) => `s${i}`
  const row = (k: string, f: (s: any) => any) => Object.fromEntries([['k', k], ...shifts.map((s, i) => [col(i), s.closed_at || !/sales|cash \+|Over|Short|Refund/.test(k) ? f(s) : null])])
  const methods = ['cash', 'gcash', 'maya', 'card', 'bank'].filter((m) => m === 'cash' || m === 'gcash' || m === 'maya' || shifts.some((s) => Number(s.by_method?.[m])))
  const ML: Record<string, string> = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', card: 'Card', bank: 'Bank transfer' }
  sections.push({ title: 'Shifts', cols: [{ key: 'k', label: '' },
      ...shifts.map((s, i) => ({ key: col(i), label: `${shiftName(i, n)}: ${s.opened_by} ${hm(s.opened_at)}–${s.closed_at ? hm(s.closed_at) : 'open'}`, kind: 'peso' as const }))],
    rows: [row('Beginning cash', (s) => php(s.cash_drawer?.starting_cash)), row('Change fund', (s) => php(s.change_fund)), row('Petty cash fund', (s) => php(s.petty_cash_fund)),
      row('Sales (POS)', (s) => php(s.pos_sales)), ...methods.map((m) => row(ML[m], (s) => php(s.by_method?.[m] ?? 0))),
      row('Total sales (cash + online)', (s) => php(s.actual_cash_plus_online)), row('Refund', (s) => php(s.refunds ?? 0)),
      row('Over (+) / Short (-)', (s) => php(s.over_short))] })
  const hand = shifts.slice(0, -1).map((s, i) => ({ from: s.opened_by, to: s.endorsed_to ?? '—', time: hm(s.closed_at),
    cash: php(s.counted_cash), change: php(s.endorsed_change_fund), petty: php(s.endorsed_petty_cash), i }))
  if (hand.length) sections.push({ title: 'Endorsement to PM shift', cols: [{ key: 'from', label: 'Endorsed by' }, { key: 'to', label: 'Endorsed to' }, { key: 'time', label: 'Time' },
      { key: 'cash', label: 'Cash endorsed (counted)', kind: 'peso' }, { key: 'change', label: 'Change fund', kind: 'peso' }, { key: 'petty', label: 'Petty cash fund', kind: 'peso' }], rows: hand })
  const moves = shifts.flatMap((s, i) => (s.moves ?? []).filter((m: any) => m.kind === 'expense').map((m: any) => ({ amt: Number(m.amount), purpose: m.purpose, ok: m.approved_by ?? '', shift: shiftName(i, n) })))
  sections.push({ title: 'Expenses / disbursement', empty: 'None.', totalLabel: 'Total',
    cols: [{ key: 'purpose', label: 'Purpose' }, { key: 'shift', label: 'Shift' }, { key: 'ok', label: 'Approved by' }, { key: 'amt', label: 'Amount', kind: 'peso', total: true }],
    rows: moves.map((m) => ({ purpose: m.purpose, shift: m.shift, ok: m.ok, amt: m.amt })) })
  // page 2
  const rows: any[] = d.rows ?? [], split = rows.some((r) => Number(r.split_qty) > 0)
  sections.push({ title: 'Sales by item: Cash and Online', newPage: true, empty: 'No sales.', totalLabel: 'Total',
    cols: [{ key: 'label', label: 'Item' }, { key: 'each', label: 'Price each', kind: 'peso' },
      { key: 'cq', label: 'Cash qty', kind: 'int', total: true }, { key: 'ca', label: 'Cash', kind: 'peso', total: true },
      { key: 'oq', label: 'Online qty', kind: 'int', total: true }, { key: 'oa', label: 'Online (GCash/Maya/card)', kind: 'peso', total: true },
      ...(split ? [{ key: 'sq', label: 'Split qty', kind: 'int' as const, total: true }, { key: 'sa', label: 'Split payment', kind: 'peso' as const, total: true }] : [])],
    rows: rows.map((r) => ({ label: r.label, each: php(r.each_price), cq: php(r.cash_qty), ca: php(r.cash_amount), oq: php(r.online_qty), oa: php(r.online_amount), sq: php(r.split_qty), sa: php(r.split_amount) })) })
  sections.push({ title: 'Check', cols: [{ key: 'k', label: '' }, { key: 'v', label: 'Amount', kind: 'peso' }],
    rows: [item('Actual receipt (POS sales)', tot.pos), item('Actual cash + online', tot.cashOnline), item(tot.over < 0 ? 'Short' : 'Over', Math.abs(tot.over)),
      item('Replenish petty cash (from sales)', tot.expenses), item('On-hand cash sale', tot.onHand)] })
  const den = DENOMS.map((k) => ({ d: denomLabel(k), q: Number(last?.denominations?.[String(k)] ?? 0), amt: k * Number(last?.denominations?.[String(k)] ?? 0) })).filter((x) => x.q > 0)
  sections.push({ title: `Actual breakdown (closing count, ${last?.opened_by ?? '—'})`, empty: 'Not counted by bills and coins.', totalLabel: 'Total',
    cols: [{ key: 'd', label: 'Bill / coin' }, { key: 'q', label: 'Pieces', kind: 'int' }, { key: 'amt', label: 'Amount', kind: 'peso', total: true }], rows: den })
  return {
    id: 'day-endorsement', title: 'Cash Endorsement Form', branch: String(d.branch ?? '').replace(/^Golden (Korean BBQ|Baboy) — /, ''),
    subtitle: n ? `Opening cashier ${first.opened_by}${first.assisted_by ? `, assisted by ${first.assisted_by}` : ''} · Closing cashier ${last.opened_by} · ${n} shift${n > 1 ? 's' : ''}` : 'No cashier shift on this day.',
    from: d.business_date, to: d.business_date, preparedBy: last?.opened_by ?? '—', preparedAt: new Date(),
    summary: [{ label: 'Actual receipt (POS)', value: money(tot.pos) }, { label: 'Cash + online', value: money(tot.cashOnline) },
      { label: tot.over < 0 ? 'Short' : 'Over', value: money(Math.abs(tot.over)) }, { label: 'On-hand cash sale', value: money(tot.onHand) }],
    sections,
    notes: [`Staff on duty: ${(d.staff_on_duty ?? []).join(', ') || '—'}.`,
      ...(tot.open ? [`${tot.open} shift still open: not counted in the totals until it is closed.`] : []),
      ...shifts.map((s, i) => `${shiftName(i, n)}: ${s.approved_by ? `checked by ${s.approved_by} in the system` : 'not yet signed by a manager in the system'}${s.notes ? ` · note: ${s.notes}` : ''}.`)],
    signatures: ['Endorsed by', 'Endorsed to', 'Supervisor / Manager'],
  }
}

export function DayEndorsement({ date }: { date: string }) {
  const auth = useAuth()
  const toast = useToast()
  const bridge = useBridge()
  const r = useRpc<any>('get_day_endorsement', { p_branch: auth.branchId, p_date: date }, { enabled: !!auth.branchId && !!date })
  const rep = useRpc<any>('get_day_shift_report', { p_branch: auth.branchId, p_date: date }, { enabled: !!auth.branchId && !!date })
  const d = r.data
  if (!d) return <ErrorBox error={r.error} />
  const shifts: any[] = d.shifts ?? [], tot = dayTotals(d)
  if (!shifts.length) return <p className="text-sm text-silver mt-3">No cashier shift on this day.</p>
  return (
    <div className="mt-3 text-sm">
      {shifts.map((s, i) => (
        <div key={s.shift_number + ':' + i} className="flex justify-between gap-2 py-1 border-b border-charcoal-800">
          <span>{shiftName(i, shifts.length)} · {s.opened_by}{s.assisted_by ? ` + ${s.assisted_by}` : ''} · {hm(s.opened_at)}–{hm(s.closed_at)}{s.endorsed_to && i < shifts.length - 1 ? ` → ${s.endorsed_to}` : ''}</span>
          <span>{money(s.pos_sales)}</span>
        </div>))}
      <div className="flex justify-between pt-2"><span>Actual receipt (POS) vs cash + online</span><span>{money(tot.pos)} / {money(tot.cashOnline)}</span></div>
      <div className="flex justify-between font-bold"><span>{tot.over < 0 ? 'Short' : 'Over'}</span><span>{money(Math.abs(tot.over))}</span></div>
      <div className="flex justify-between"><span>On-hand cash sale (after replenishing petty cash)</span><span>{money(tot.onHand)}</span></div>
      {/* DAYSUM-1: what guests ordered today, on screen and on the receipt printer */}
      <div className="mt-4">
        <div className="font-semibold mb-1">Items sold</div>
        {(d.rows ?? []).length === 0 && <p className="text-silver">No sales.</p>}
        {(d.rows ?? []).map((x: any) => {
          const q = Number(x.cash_qty ?? 0) + Number(x.online_qty ?? 0) + Number(x.split_qty ?? 0)
          const a = Number(x.cash_amount ?? 0) + Number(x.online_amount ?? 0) + Number(x.split_amount ?? 0)
          return <div key={x.label + ':' + x.each_price} className="flex justify-between gap-2 py-1 border-b border-charcoal-800"><span>{x.label}</span><span className="tabular-nums">{q} · {money(a)}</span></div>
        })}
      </div>
      <div className="flex flex-wrap gap-2 mt-3">
        {bridge.installed && <Button variant="gold" onClick={() => mutate('enqueue_print', { p_token: auth.token, p_branch: auth.branchId, p_kind: 'day_summary', p_ref_id: uuid(),
          p_payload: daySummaryPayload(d, date, auth.branches.find((b: any) => b.id === auth.branchId)?.name ?? '', deviceNow()) }).then(() => toast('Day summary sent to the receipt printer', 'ok')).catch((e) => toast(e.message, 'error'))}>Print day summary</Button>}
        {bridge.installed && rep.data?.cash_drawer && <Button variant="gold" onClick={() => mutate('enqueue_print', { p_token: auth.token, p_branch: auth.branchId, p_kind: 'shift_report', p_ref_id: rep.data.shifts[rep.data.shifts.length - 1]?.id,
          p_payload: shiftReportPayload(rep.data) }).then(() => toast('Shift report sent to the receipt printer', 'ok')).catch((e) => toast(e.message, 'error'))}>Print shift report (whole day)</Button>}
        <Button onClick={async () => { try { const doc = dayEndorsementDoc(d); saveBlob(await toPdf(doc), fileName(doc, 'pdf')) } catch (e: any) { toast(e.message, 'error') } }}>A4 PDF (2 pages, like the paper form)</Button>
      </div>
    </div>
  )
}
