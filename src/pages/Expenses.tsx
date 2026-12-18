// EXPENSES-1: the monthly expenses sheet (like Taft's "… EXPENSES" tabs). Cashiers and managers enter every expense;
// a cash expense taken from the drawer is also a cashier-shift expense (petty cash first, manager PIN), typed once.
import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { deviceNow, useRpc } from '../lib/hooks'
import { mutate, uuid } from '../lib/outbox'
import { manilaDate, peso } from '../lib/format'
import { Button, Card, ErrorBox, Field, Modal, PageHeader, inputCls, useManagerPin, useToast } from '../components/ui'
import { Tile } from '../components/DashCharts'
import { useTerminal } from './Billing'

export const CATS: { key: string; label: string }[] = [
  { key: 'ingredients', label: 'Ingredients' }, { key: 'meal_allowance', label: 'Meal allowance' }, { key: 'lpg', label: 'LPG' },
  { key: 'supplies', label: 'Supplies' }, { key: 'other', label: 'Etc' },
]
export const PAYS: { key: string; label: string }[] = [
  { key: 'cash', label: 'Cash' }, { key: 'gcash', label: 'GCash' }, { key: 'maya', label: 'Maya' }, { key: 'bank', label: 'Bank' }, { key: 'card', label: 'Card' }, { key: 'other', label: 'Other' },
]
// EXPENSES-1b: the form offers Cash, GCash and Bank (an older entry keeps its own method)
const FORM_PAYS = PAYS.filter((p) => ['cash', 'gcash', 'bank'].includes(p.key))
const payName = (k: string) => PAYS.find((p) => p.key === k)?.label ?? (k === 'unknown' ? '—' : k)
const catName = (k: string) => CATS.find((c) => c.key === k)?.label ?? k
const N = (v: unknown) => Number(v ?? 0) || 0
const longDay = (iso: string) => new Date(`${iso}T12:00:00+08:00`).toLocaleDateString('en-PH', { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' })

/** Add or edit one expense. With shiftId, a new cash expense comes out of that cashier shift's petty cash / drawer. */
export function ExpenseDialog({ initial, shiftId, onClose, onSaved }: { initial?: any; shiftId?: string | null; onClose: () => void; onSaved: () => void }) {
  const auth = useAuth()
  const toast = useToast()
  const askPin = useManagerPin()
  const editing = !!initial?.id
  const [e, setE] = useState<any>(() => ({
    business_date: initial?.business_date ?? manilaDate(deviceNow()), particulars: initial?.particulars ?? '', place: initial?.place ?? '',
    voucher_no: initial?.voucher_no ?? '', pay_method: initial?.pay_method && initial.pay_method !== 'unknown' ? initial.pay_method : 'cash',
    category: initial?.category ?? 'other', amount: initial?.amount != null ? String(Number(initial.amount)) : '', vat: initial?.vat != null ? String(Number(initial.vat)) : '',
    or_no: initial?.or_no ?? '', invoice_no: initial?.invoice_no ?? '', note: initial?.note ?? '',
  }))
  const [fromDrawer, setFromDrawer] = useState(!!shiftId && !editing)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const [cuid] = useState(() => uuid())
  const locked = editing && initial?.shift   // amount / payment / date stay as they came out of the drawer
  const set = (k: string, v: string) => setE({ ...e, [k]: v })
  const drawer = fromDrawer && e.pay_method === 'cash' && !!shiftId && !editing
  const save = async (override?: string | null): Promise<void> => {
    setBusy(true); setErr(null)
    try {
      const r: any = await mutate('save_expense', { p_client_uuid: cuid, p_token: auth.token, p_branch: auth.branchId,
        p_e: { ...e, id: initial?.id ?? null, shift_id: drawer ? shiftId : null }, p_override: override ?? null })
      const sp = Number(r?.result?.from_sales ?? 0)
      toast(drawer && sp > 0 ? `Expense saved: ${peso(Number(r.result.from_petty))} from petty cash, ${peso(sp)} from sales` : editing ? 'Expense updated' : 'Expense saved', 'ok')
      onSaved()
    } catch (x: any) {
      if (x.code === 'NEEDS_MANAGER' && !override) { const tok = await askPin(x.message); if (tok) return save(tok) }
      setErr(x)
    } finally { setBusy(false) }
  }
  const ok = Number(e.amount) > 0   // EXPENSES-1b: only the amount is required
  return (
    <Modal open onClose={onClose} title={editing ? 'Edit expense' : 'Add expense'} wide>
      <div className="grid sm:grid-cols-2 gap-x-3">
        <Field label="Particulars (what) — optional"><input className={inputCls} value={e.particulars} onChange={(x) => set('particulars', x.target.value)} placeholder="e.g. Staff meal, Meat delivery, Water refill" /></Field>
        <Field label="Where / supplier"><input className={inputCls} value={e.place} onChange={(x) => set('place', x.target.value)} placeholder="e.g. Monumento, PJC Meat Trading" /></Field>
        <Field label="Category (Etc if not changed)">
          <div className="flex flex-wrap gap-1.5">{CATS.map((c) => <button key={c.key} type="button" onClick={() => set('category', c.key)}
            className={`rounded-xl border px-3 h-10 text-sm ${e.category === c.key ? 'border-gold-400 bg-gold-400/15 text-gold-200 font-semibold' : 'border-charcoal-700'}`}>{c.label}</button>)}</div>
        </Field>
        <Field label="Amount (₱)"><input className={inputCls} inputMode="decimal" value={e.amount} disabled={locked} onChange={(x) => set('amount', x.target.value)} /></Field>
        <Field label="Paid by">
          <select className={inputCls} value={e.pay_method} disabled={locked} onChange={(x) => set('pay_method', x.target.value)}>{FORM_PAYS.concat(FORM_PAYS.some((p) => p.key === e.pay_method) ? [] : PAYS.filter((p) => p.key === e.pay_method)).map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select>
        </Field>
        <Field label="Date"><input type="date" className={inputCls} value={e.business_date} disabled={locked || drawer} onChange={(x) => set('business_date', x.target.value)} /></Field>
        <Field label="Voucher #"><input className={inputCls} value={e.voucher_no} onChange={(x) => set('voucher_no', x.target.value)} placeholder="e.g. 43498" /></Field>
        <Field label="VAT (₱, from the receipt)"><input className={inputCls} inputMode="decimal" value={e.vat} onChange={(x) => set('vat', x.target.value)} /></Field>
        <Field label="OR #"><input className={inputCls} value={e.or_no} onChange={(x) => set('or_no', x.target.value)} /></Field>
        <Field label="Sales invoice #"><input className={inputCls} value={e.invoice_no} onChange={(x) => set('invoice_no', x.target.value)} /></Field>
      </div>
      {!editing && shiftId && e.pay_method === 'cash' && (
        <label className="flex items-start gap-2 text-sm rounded-xl border border-charcoal-700 p-3 mb-3">
          <input type="checkbox" className="mt-1" checked={fromDrawer} onChange={(x) => setFromDrawer(x.target.checked)} />
          <span><b>Taken from the cashier drawer (this shift)</b><br /><span className="text-silver">Comes out of petty cash first, then sales cash; shows on the shift. A manager PIN is needed, as with the shift's Expense button.</span></span>
        </label>)}
      {locked && <p className="text-xs text-silver mb-3">This expense came out of the cashier drawer — its amount, payment and date stay as on the shift.</p>}
      <ErrorBox error={err} />
      <div className="flex gap-2"><Button variant="gold" className="flex-1" disabled={busy || !ok} onClick={() => save()}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Save expense'}</Button>
        <Button variant="ghost" onClick={onClose}>Cancel</Button></div>
    </Modal>
  )
}

export function ExpensesPage() {
  const auth = useAuth()
  const toast = useToast()
  const terminal = useTerminal()
  const today = manilaDate(deviceNow())
  const [month, setMonth] = useState(today.slice(0, 7))
  const from = `${month}-01`
  const to = (() => { const d = new Date(`${from}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10) })()
  const r = useRpc<any[]>('list_expenses', { p_branch: auth.branchId, p_from: from, p_to: to })
  const shift = useRpc<any>('get_open_shift', { p_terminal_id: terminal?.id }, { enabled: !!terminal?.id })
  const [edit, setEdit] = useState<any | null>(null)
  const [q, setQ] = useState('')
  const all: any[] = r.data ?? []
  const live = all.filter((x) => !x.voided_at)
  const byCat = (list: any[], k: string) => list.filter((x) => x.category === k && !x.voided_at).reduce((a, x) => a + N(x.amount), 0)
  const voidIt = async (x: any) => {
    const reason = prompt(`Void "${x.particulars}" (${peso(N(x.amount))})? Reason:`)
    if (!reason) return
    try { await mutate('void_expense', { p_token: auth.token, p_id: x.id, p_reason: reason }); toast('Expense voided', 'ok'); r.refetch() }
    catch (e: any) { toast(e.message, 'error') }
  }
  // the month in the Excel sheet's columns (opens in Excel)
  const download = () => {
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
    const head = ['Date', 'Particulars', 'Address', 'Voucher #', 'Type', 'Ingredients', 'Meal Allowance', 'LPG', 'Supplies', 'ETC', 'VAT', 'OR #', 'Sales invoice', 'Note', 'Status']
    const lines = live.concat(all.filter((x) => x.voided_at)).sort((a, b) => String(a.business_date).localeCompare(String(b.business_date))).map((x) => [
      String(x.business_date).slice(0, 10), x.particulars, x.place, x.voucher_no, payName(x.pay_method).toUpperCase(),
      ...CATS.map((c) => (x.category === c.key ? N(x.amount) : '')), x.vat ?? '', x.or_no, x.invoice_no, x.note, x.voided_at ? `VOID: ${x.void_reason ?? ''}` : ''])
    const totals = ['TOTAL', '', '', '', '', ...CATS.map((c) => byCat(all, c.key)), '', '', '', '', '']
    const csv = [head, ...lines, totals].map((l) => l.map(esc).join(',')).join('\r\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `Expenses ${month}.csv`; a.click(); URL.revokeObjectURL(a.href)
  }
  const monthName = new Date(`${from}T12:00:00Z`).toLocaleDateString('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return (
    <div>
      <PageHeader eyebrow="Service" title="Expenses">
        <input type="month" className={`${inputCls} !w-44`} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        <input className={`${inputCls} !w-52`} placeholder="Find (what, where, voucher)" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button variant="ghost" disabled={!all.length} onClick={download}>Download (Excel)</Button>
        <Button variant="gold" onClick={() => setEdit({})}>+ Add expense</Button>
      </PageHeader>
      <ErrorBox error={r.error} />
      {r.isLoading ? <p className="text-silver">Loading…</p> : <ExpensesMonth all={all} q={q} monthName={monthName} onEdit={setEdit} onVoid={voidIt} />}
      {edit && <ExpenseDialog initial={edit.id ? edit : undefined} shiftId={shift.data?.id ?? null} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); r.refetch(); shift.refetch() }} />}
    </div>
  )
}

/** The month: totals per category and payment, then each day like the Excel sheet. */
export function ExpensesMonth({ all, q, monthName, onEdit, onVoid }: { all: any[]; q: string; monthName: string; onEdit: (x: any) => void; onVoid: (x: any) => void }) {
  const live = all.filter((x) => !x.voided_at)
  const rows = all.filter((x) => !q.trim() || `${x.particulars} ${x.place ?? ''} ${x.voucher_no ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  const total = live.reduce((a, x) => a + N(x.amount), 0)
  const byCat = (list: any[], k: string) => list.filter((x) => x.category === k && !x.voided_at).reduce((a, x) => a + N(x.amount), 0)
  const byPay = PAYS.concat([{ key: 'unknown', label: 'Not stated' }]).map((p) => ({ ...p, v: live.filter((x) => x.pay_method === p.key).reduce((a, x) => a + N(x.amount), 0) })).filter((p) => p.v > 0)
  const days = [...new Set(rows.map((x) => String(x.business_date).slice(0, 10)))].sort().reverse()
  const setEdit = onEdit, voidIt = onVoid
  return (
    <>
      <div className="grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-6 gap-3 mb-3">
        <Tile label={`${monthName} total`} value={peso(total)} sub={`${live.length} expense${live.length === 1 ? '' : 's'}`} />
        {CATS.map((c) => <Tile key={c.key} label={c.label} value={peso(byCat(all, c.key))} sub={total ? `${Math.round((byCat(all, c.key) / total) * 100)}% of the month` : ''} />)}
      </div>
      {byPay.length > 0 && <p className="text-sm text-silver mb-4">Paid by: {byPay.map((p) => `${p.label} ${peso(p.v)}`).join(' · ')}</p>}
      {!days.length && <Card><p className="text-silver text-sm">No expenses in {monthName}{q ? ' matching your search' : ''}.</p></Card>}
      {days.map((d) => {
        const list = rows.filter((x) => String(x.business_date).slice(0, 10) === d)
        const dayTotal = list.filter((x) => !x.voided_at).reduce((a, x) => a + N(x.amount), 0)
        return (
          <Card key={d} className="mb-3 overflow-x-auto">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
              <h3 className="font-bold">{longDay(d)}</h3>
              <div className="text-sm"><span className="text-silver">Total expenses </span><b>{peso(dayTotal)}</b>
                <span className="text-silver"> · {CATS.filter((c) => byCat(list, c.key) > 0).map((c) => `${c.label} ${peso(byCat(list, c.key))}`).join(' · ')}</span></div>
            </div>
            <table className="w-full text-sm min-w-[900px] table-fixed">
              <colgroup>{['21%', '14%', '8%', '7%', '11%', '10%', '7%', '6%', '8%', '8%'].map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
              <thead className="text-[11px] uppercase tracking-wide text-silver"><tr>
                {['Particulars', 'Where', 'Voucher #', 'Paid by', 'Category', 'Amount', 'VAT', 'OR #', 'Invoice #', ''].map((h, i) => <th key={h + i} className={`py-1.5 px-2 font-semibold whitespace-nowrap ${i === 5 || i === 6 ? 'text-right' : 'text-left'}`}>{h}</th>)}
              </tr></thead>
              <tbody>{list.map((x) => (
                <tr key={x.id} className={`border-t border-charcoal-800 ${x.voided_at ? 'text-silver line-through' : ''}`}>
                  <td className="py-2 px-2 truncate" title={x.particulars}>{x.particulars || '—'}{x.shift && <span className="ml-1.5 no-underline rounded-full bg-charcoal-800 px-1.5 py-0.5 text-[10px] text-silver">shift</span>}{x.source === 'import' && <span className="ml-1.5 rounded-full bg-charcoal-800 px-1.5 py-0.5 text-[10px] text-silver">Excel</span>}</td>
                  <td className="py-2 px-2 truncate" title={x.place ?? ''}>{x.place ?? '—'}</td><td className="py-2 px-2 tabular-nums">{x.voucher_no ?? '—'}</td>
                  <td className="py-2 px-2">{payName(x.pay_method)}</td><td className="py-2 px-2">{catName(x.category)}</td>
                  <td className="py-2 px-2 text-right font-semibold tabular-nums">{peso(N(x.amount))}</td><td className="py-2 px-2 text-right tabular-nums">{x.vat != null ? peso(N(x.vat)) : ''}</td>
                  <td className="py-2 px-2 truncate">{x.or_no ?? ''}</td><td className="py-2 px-2 truncate" title={x.invoice_no ?? ''}>{x.invoice_no ?? ''}</td>
                  <td className="py-2 px-2 whitespace-nowrap text-right">{x.voided_at ? <span className="no-underline text-xs">void: {x.void_reason}</span> : <>
                    <button className="text-gold-300 underline text-xs mr-2" onClick={() => setEdit(x)}>Edit</button>
                    {!x.shift && <button className="text-red-300 underline text-xs" onClick={() => voidIt(x)}>Void</button>}</>}</td>
                </tr>))}</tbody>
            </table>
          </Card>)
      })}
    </>
  )
}
