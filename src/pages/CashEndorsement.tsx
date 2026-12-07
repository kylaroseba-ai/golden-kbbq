// CASH-1: Taft's paper Cash Endorsement Form, filled in by the system from the shift (Dec 7).
// Shown after closing a shift: 80 mm printout, A4 PDF for JD, and the manager's sign-off.
import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { useRpc } from '../lib/hooks'
import { mutate } from '../lib/outbox'
import { dateTime } from '../lib/format'
import { fileName, saveBlob, toPdf, type ReportDoc } from '../lib/reportExport'
import { Button, ErrorBox, useManagerPin, useToast } from '../components/ui'

export const DENOMS = [1000, 500, 200, 100, 50, 20, 10, 5, 1, 0.25]
export const denomLabel = (d: number) => (d < 1 ? `${Math.round(d * 100)}¢` : `₱${d.toLocaleString('en-PH')}`)
const money = (v: any) => (v == null ? '—' : '₱' + Number(v).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
export const METHOD: Record<string, string> = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', card: 'Card', bank: 'Bank transfer' }
export const MOVE: Record<string, string> = { cash_in: 'Cash in', cash_out: 'Cash out', expense: 'Expense (petty cash)' }

export function CashEndorsement({ shiftId }: { shiftId: string }) {
  const auth = useAuth()
  const toast = useToast()
  const askPin = useManagerPin()
  const r = useRpc<any>('get_cash_endorsement', { p_shift_id: shiftId })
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
        <Button variant="gold" onClick={() => window.print()}>Print endorsement</Button>
      </div>
      <div className="bg-white text-black rounded-lg p-4 w-fit mx-auto">
        <div className="receipt w-[72mm] font-mono text-[11px] leading-snug">
          <div className="text-center font-bold text-[13px]">CASH ENDORSEMENT</div>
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
          <div className="text-center font-bold">Expenses (petty cash)</div>
          {expenses.length === 0 && <div>None</div>}
          {expenses.map((m: any, i: number) => <div key={i} className="flex justify-between gap-2"><span>{m.purpose}{m.approved_by ? ` · ok ${m.approved_by}` : ''}</span><span>{money(m.amount)}</span></div>)}
          {expenses.length > 0 && <L k="Total expenses" v={d.expenses_total} b />}
          {others.length > 0 && <><Dash /><div className="text-center font-bold">Cash in / out</div>
            {others.map((m: any, i: number) => <div key={i} className="flex justify-between gap-2"><span>{MOVE[m.kind]}: {m.purpose}</span><span>{money(m.amount)}</span></div>)}</>}
          <Dash />
          <div className="text-center font-bold">Cash count</div>
          {denoms.map(([k, q]) => <div key={k} className="flex justify-between"><span>{denomLabel(k)} × {q}</span><span>{money(k * q)}</span></div>)}
          <L k="Counted cash" v={d.counted_cash} b />
          <L k="Less replenish petty cash" v={d.replenish_petty} />
          <L k="Cash sales to turn over" v={d.cash_to_turn_over} b />
          <Dash />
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

/** The same form as an A4 PDF for JD (uses the report PDF layout). */
export function endorsementDoc(d: any): ReportDoc {
  const peso = (k: string, v: any) => ({ k, v: v == null ? null : Number(v) })
  const sales = [...Object.entries(d.by_method ?? {}).map(([m, v]) => peso(METHOD[m] ?? m, v)), peso('Total sales (POS)', d.pos_sales),
    peso('Actual cash + online', d.actual_cash_plus_online), peso(Number(d.over_short) < 0 ? 'Short' : 'Over', Math.abs(Number(d.over_short ?? 0)))]
  const funds = [peso('Change fund', d.change_fund), peso('Petty cash fund', d.petty_cash_fund), peso('Starting cash in drawer', d.cash_drawer?.starting_cash),
    peso('Counted cash', d.counted_cash), peso('Less replenish petty cash', d.replenish_petty), peso('Cash sales to turn over', d.cash_to_turn_over),
    peso('Change fund endorsed', d.endorsed_change_fund), peso('Petty cash endorsed', d.endorsed_petty_cash)]
  const count = DENOMS.map((k) => ({ d: denomLabel(k), q: Number(d.denominations?.[String(k)] ?? 0), amt: k * Number(d.denominations?.[String(k)] ?? 0) })).filter((x) => x.q > 0)
  const moves = (d.moves ?? []).map((m: any) => ({ kind: MOVE[m.kind] ?? m.kind, purpose: m.purpose, by: m.by ?? '', ok: m.approved_by ?? '', amt: Number(m.amount) }))
  const short = Number(d.over_short ?? 0)
  return {
    id: 'cash-endorsement', title: 'Cash Endorsement', branch: String(d.store ?? '').replace(/^Golden (Korean BBQ|Baboy) — /, ''),
    subtitle: `Shift ${d.shift_number} · cashier ${d.opened_by} · ${dateTime(d.opened_at)} – ${d.closed_at ? dateTime(d.closed_at) : 'open'}`,
    from: d.business_date, to: d.business_date, preparedBy: d.opened_by ?? '—', preparedAt: new Date(),
    summary: [
      { label: 'Total sales (POS)', value: money(d.pos_sales) },
      { label: 'Cash + online', value: money(d.actual_cash_plus_online) },
      { label: short < 0 ? 'Short' : 'Over', value: money(Math.abs(short)) },
      { label: 'Cash to turn over', value: money(d.cash_to_turn_over) },
    ],
    sections: [
      { title: 'Sales', cols: [{ key: 'k', label: 'Item' }, { key: 'v', label: 'Amount', kind: 'peso' }], rows: sales },
      { title: 'Funds and drawer', cols: [{ key: 'k', label: 'Item' }, { key: 'v', label: 'Amount', kind: 'peso' }], rows: funds },
      { title: 'Expenses and cash in / out', empty: 'None.',
        cols: [{ key: 'kind', label: 'Type' }, { key: 'purpose', label: 'Purpose' }, { key: 'by', label: 'By' }, { key: 'ok', label: 'Approved by' }, { key: 'amt', label: 'Amount', kind: 'peso' }],
        rows: moves },
      { title: 'Cash count', empty: 'Not counted by bills and coins.', totalLabel: 'Counted cash',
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
