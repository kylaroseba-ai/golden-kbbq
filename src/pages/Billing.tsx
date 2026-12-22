import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { getBackend } from '../lib/backend'
import { deviceNow, useOnline, useRpc } from '../lib/hooks'
import { mutate, uuid } from '../lib/outbox'
import { dateTime, manilaDate, peso, time } from '../lib/format'
import { BackLink, Button, Card, ErrorBox, Field, Modal, PageHeader, inputCls, useManagerPin, useToast } from '../components/ui'
import { CashEndorsement, DENOMS, DayEndorsement, MOVE, denomLabel } from './CashEndorsement'
import { RECEIPT_FOOTER, billPayload, receiptPayload, shiftReportPayload } from '../lib/printLayout'
import { BridgeBanner, useBridge } from './Bridge'
import { PaymentsByMethod } from '../components/DashCharts'
import { ExpenseDialog } from './Expenses'

const METHODS = [['cash', 'Cash'], ['gcash', 'GCash'], ['maya', 'Maya'], ['card', 'Card'], ['bank', 'Bank transfer']] as const

export function useTerminal() {
  const auth = useAuth()
  const boot = useRpc<any>('get_bootstrap', { p_branch: auth.branchId }, { cache: true, staleTime: 60_000 })
  const deviceId = auth.who.mode === 'device' ? auth.who.device.id : null
  const terminals: any[] = boot.data?.terminals ?? []
  return terminals.find((t) => t.device_id === deviceId) ?? null
}

// Billing, payment and the BIR sales invoice (§6.7)
export function Billing({ s, compact }: { s: any; compact?: boolean }) {
  const auth = useAuth()
  const toast = useToast()
  const nav = useNavigate()
  const qc = useQueryClient()
  const online = useOnline()
  const terminal = useTerminal()
  const boot = useRpc<any>('get_bootstrap', { p_branch: auth.branchId }, { cache: true, staleTime: 60_000 })
  const [totals, setTotals] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  // SHIFT-REQ-1: on the cashier station a bill is settled only while a cashier shift is open (every payment lands in a count)
  const openShift = useRpc<any>('get_open_shift', { p_terminal_id: terminal?.id }, { enabled: !!terminal?.id, refetchInterval: 30_000 })
  const needsShift = !!terminal?.id && openShift.isSuccess && !openShift.data
  const [payments, setPayments] = useState<{ method: string; amount: string; reference_no: string }[]>([{ method: 'cash', amount: '', reference_no: '' }])
  const [scpwd, setScpwd] = useState<{ kind: string; full_name: string; id_number: string }[]>([])
  const [booklet, setBooklet] = useState('')
  const [splitting, setSplitting] = useState(false)
  const [askDisc, setAskDisc] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const official = !!terminal?.invoice_printing_enabled && online
  // Internal mode (v0.6): the POS is not BIR-registered; it prints an Order Summary, never an invoice.
  const internal = (boot.data?.settings?.receipt_mode ?? 'internal') === 'internal'

  const prepare = async () => {
    try {
      const b = await getBackend()
      const r = await b.rpc('preview_bill', { p_session_id: s.id })
      setTotals(r)
      // a reservation fee paid by GCash is already part of the payment; the cashier collects the rest
      const fee = Number(s.reservation_fee?.amount ?? 0)
      setPayments(fee > 0
        ? [{ method: 'gcash', amount: String(Math.min(fee, Number(r.total))), reference_no: `Reservation fee ${s.reservation_fee.code} ${s.reservation_fee.ref ?? ''}`.trim() },
           ...(Number(r.total) > fee ? [{ method: 'cash', amount: (Number(r.total) - fee).toFixed(2), reference_no: '' }] : [])]
        : [{ method: 'cash', amount: String(r.total), reference_no: '' }])
      setScpwd(Array.from({ length: Number(r.sc_pwd_pax) }, () => ({ kind: 'sc', full_name: '', id_number: '' })))
    } catch (e) { setErr(e) }
  }

  // DISC-2: group discount on the Unlimited lines of guests with no other discount (tier picked by the server)
  const groupOn = (s.lines ?? []).some((l: any) => l.status === 'active' && /^Group /.test(l.discount_name ?? ''))
  const hasGroupTiers = (boot.data?.discount_types ?? []).some((d: any) => d.group_min_pax != null && d.is_active)
  const toggleGroup = async () => {
    setBusy(true)
    try {
      const r = await mutate('set_group_discount', { p_token: auth.token, p_session_id: s.id, p_on: !groupOn })
      setTotals(r.result)
      setPayments((ps) => ps.length === 1 && ps[0].method === 'cash' ? [{ ...ps[0], amount: String(r.result.total) }] : ps)
      await qc.invalidateQueries()
      toast(groupOn ? 'Group discount removed' : `${r.result.group_discount} · ${Number(r.result.group_guests)} guests`, 'ok')
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
  }

  const refOk = (p: { method: string; reference_no: string }) => p.method === 'cash' || p.reference_no.trim().length >= 4
  const paid = payments.reduce((a, p) => a + Number(p.amount || 0), 0)
  const due = Number(totals?.total ?? 0)
  const cash = payments.filter((p) => p.method === 'cash').reduce((a, p) => a + Number(p.amount || 0), 0)

  const settle = async () => {
    setErr(null)
    try {
      const r = await mutate('settle_bill', { p_client_uuid: uuid(), p_token: auth.token, p_session_id: s.id,
        p_payments: payments.filter((p) => Number(p.amount) > 0).map((p) => ({ method: p.method, amount: Number(p.amount), reference_no: p.reference_no || null })),
        p_sc_pwd: scpwd, p_terminal_id: terminal?.id ?? null, p_manual_booklet_no: official ? null : booklet || null },
        { queueable: !official, label: `Settle table ${s.table_label}`, session_id: s.id, branch_id: auth.branchId! })
      if (r.queued) { toast('Payment saved offline — it syncs when the internet is back', 'info'); nav('/floor') }
      else { toast(`Change ${peso(r.result.change)}`, 'ok'); nav(`/invoice/${r.result.invoice_id}`, { state: { autoprint: true } }) }
    } catch (e) { setErr(e) }
  }

  if (s.status === 'closed') {
    return <Card><p className="mb-3">This bill is settled.</p>{s.invoice && <Button variant="gold" onClick={() => nav(`/invoice/${s.invoice.id}`)}>View / reprint</Button>}</Card>
  }

  if (!totals) {
    const est = (s.lines ?? []).filter((l: any) => l.status === 'active').reduce((a: number, l: any) => a + Number(l.net_amount), 0)
    const overMin = s.timer_ends_at ? Math.floor((deviceNow().getTime() - new Date(s.timer_ends_at).getTime()) / 60000) : 0
    const overtimeItem = (boot.data?.menu_items ?? []).find((m: any) => m.item_type === 'fee' && /overtime/i.test(m.name) && m.is_active)
    const hasOvertime = (s.lines ?? []).some((l: any) => l.status === 'active' && l.menu_item_id === overtimeItem?.id)
    return (
      <Card>
        {overMin > 0 && overtimeItem && !hasOvertime && (
          <div className="rounded-xl bg-warn-bg text-warn p-3 mb-4 text-sm flex flex-wrap items-center gap-3">
            <span className="flex-1">This table is {overMin} min past the 2-hour limit. Overtime fee: {peso(overtimeItem.price)} per table.</span>
            <Button onClick={() => mutate('post_order_lines', { p_client_uuid: uuid(), p_token: auth.token, p_session_id: s.id, p_lines: [{ menu_item_id: overtimeItem.id, qty: 1 }] },
              { queueable: true, label: 'Overtime fee', session_id: s.id, branch_id: auth.branchId! }).then(() => toast('Overtime fee added', 'ok')).catch((e) => toast(e.message, 'error'))}>Add overtime fee</Button>
          </div>)}
        {s.reservation_fee && <p className="text-sm text-ok mb-3">Reservation fee {peso(s.reservation_fee.amount)} already paid by GCash (ref {s.reservation_fee.ref}). It is taken off at payment.</p>}
        <p className="mb-1 text-silver">Running total</p>
        <p className="text-4xl font-black mb-4">{peso(est)}</p>
        <p className="text-sm text-silver mb-4">Billing out locks the table: no more refills or orders unless you reopen it.</p>
        {(s.checks ?? []).length > 1 && (
          <div className="mb-4">
            <div className="label mb-1">Checks on this table</div>
            <div className="flex flex-wrap gap-2">{s.checks.map((c: any) => (
              <button key={c.id} onClick={() => c.id !== s.id && nav(`/session/${c.id}`)}
                className={`rounded-xl border px-3 py-2 text-left text-sm ${c.id === s.id ? 'border-gold-400 bg-gold-400/10' : 'border-charcoal-700 bg-charcoal-800'}`}>
                <b>Check {c.label}</b> · {peso(c.total)}{c.status === 'closed' ? <span className="text-ok"> · paid</span> : ''}</button>))}</div>
          </div>)}
        <div className="flex flex-wrap gap-2">
          <Button variant="gold" big onClick={() => (needsDiscStep(s) ? setAskDisc(true) : prepare())}>Bill out{s.check_label ? ` check ${s.check_label}` : ''}</Button>
          <Button big onClick={() => setSplitting(true)}>Split bill</Button>
          {s.parent_session_id && <Button big onClick={() => { if (confirm(`Put check ${s.check_label} back on the main check?`)) mutate('merge_check', { p_token: auth.token, p_check_id: s.id })
            .then((r: any) => { toast('Merged back', 'ok'); nav(`/session/${r.result.id}`) }).catch((e) => toast(e.message, 'error')) }}>Merge back</Button>}
          <PrintBillButton s={s} big />
        </div>
        {askDisc && <AnyDiscounts s={s} onClose={() => setAskDisc(false)} onDone={() => { setAskDisc(false); qc.invalidateQueries(); prepare() }} />}
        {splitting && <SplitDialog s={s} onClose={() => setSplitting(false)} onDone={(id) => { setSplitting(false); qc.invalidateQueries(); nav(`/session/${id}`) }} />}
        <ErrorBox error={err} />
      </Card>
    )
  }

  return (
    <div className={`grid gap-4 ${compact ? '' : 'lg:grid-cols-2'}`}>
      <Card>
        <h3 className="font-bold mb-3">Bill</h3>
        {(s.lines ?? []).filter((l: any) => l.status === 'active').map((l: any) => (
          <div key={l.id} className="flex justify-between text-sm py-1"><span>{Number(l.qty)}× {l.name}{l.choice_name ? ` — ${l.choice_name}` : ''}{l.discount_name && l.discount_name !== 'Regular' ? ` · ${l.discount_name}` : ''}</span><span>{peso(l.net_amount)}</span></div>
        ))}
        <div className="border-t border-charcoal-600 mt-2 pt-2 space-y-1 text-sm">
          <Row k="Subtotal" v={peso(totals.subtotal)} /><Row k="Discounts" v={`− ${peso(totals.discount_total)}`} />
          <Row k="VATable sales" v={peso(totals.vatable_sales)} /><Row k="VAT (12%)" v={peso(totals.vat_amount)} />
          <Row k="VAT-exempt sales" v={peso(totals.vat_exempt_sales)} />
          <div className="flex justify-between text-2xl font-black pt-2"><span>Total</span><span>{peso(totals.total)}</span></div>
        </div>
        {hasGroupTiers && (
          <div className="mt-4 rounded-xl border border-charcoal-600 p-3 text-sm">
            <div className="flex items-center gap-3">
              <span className="flex-1">{groupOn ? 'Group discount is on.' : 'Group discount: 4–5 guests 5%, 6–9 guests 7%, 10+ guests 10%.'}
                <span className="block text-silver text-xs">Counts only guests with no other discount (Senior/PWD, kids… keep theirs). Unlimited only.</span></span>
              <Button disabled={busy} onClick={toggleGroup}>{groupOn ? 'Remove' : 'Apply group discount'}</Button>
            </div>
          </div>)}
        <div className="mt-4"><PrintBillButton s={s} /></div>
        <Button className="mt-4" onClick={async () => { await mutate('reopen_session', { p_token: auth.token, p_session_id: s.id }).catch((e) => toast(e.message, 'error')); setTotals(null) }}>Reopen table</Button>
      </Card>
      <Card>
        <h3 className="font-bold mb-3">Payment</h3>
        {payments.map((p, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 mb-2">
            <select className={inputCls} value={p.method} onChange={(e) => setPayments(payments.map((x, j) => j === i ? { ...x, method: e.target.value } : x))}>
              {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <input className={inputCls} inputMode="decimal" placeholder={p.method === 'cash' ? 'Tendered' : 'Amount'} value={p.amount}
              onChange={(e) => setPayments(payments.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))} />
            <button className="px-3 text-red-300" onClick={() => setPayments(payments.filter((_, j) => j !== i))} disabled={payments.length === 1}>✕</button>
            {p.method !== 'cash' && <input className={`${inputCls} col-span-3 ${refOk(p) ? '' : '!border-warn'}`} placeholder="Reference no. (at least the last 4 digits)" value={p.reference_no}
              onChange={(e) => setPayments(payments.map((x, j) => j === i ? { ...x, reference_no: e.target.value } : x))} />}
          </div>
        ))}
        <Button variant="ghost" onClick={() => setPayments([...payments, { method: 'gcash', amount: String(Math.max(0, due - paid).toFixed(2)), reference_no: '' }])}>+ Split payment</Button>
        <div className="my-3 text-lg">{paid >= due ? <>Change: <strong>{peso(Math.min(cash, paid - due))}</strong></> : <span className="text-amber-300">Short {peso(due - paid)}</span>}</div>

        {scpwd.length > 0 && <div className="mb-3">
          <h4 className="font-semibold mb-2">SC / PWD details (printed on the invoice)</h4>
          {scpwd.map((x, i) => (
            <div key={i} className="grid grid-cols-[90px_1fr_1fr] gap-2 mb-2">
              <select className={inputCls} value={x.kind} onChange={(e) => setScpwd(scpwd.map((y, j) => j === i ? { ...y, kind: e.target.value } : y))}><option value="sc">SC</option><option value="pwd">PWD</option></select>
              <input className={inputCls} placeholder="Full name" value={x.full_name} onChange={(e) => setScpwd(scpwd.map((y, j) => j === i ? { ...y, full_name: e.target.value } : y))} />
              <input className={inputCls} placeholder="ID no." value={x.id_number} onChange={(e) => setScpwd(scpwd.map((y, j) => j === i ? { ...y, id_number: e.target.value } : y))} />
            </div>
          ))}
        </div>}

        {official ? <p className="text-emerald-300 text-sm mb-3">Official sales invoice will print from terminal {terminal.terminal_code}.</p>
          : internal ? (
          <Field label="Official receipt no. from the BIR booklet (optional)" hint="Prints an Order Summary — not an official receipt. Write the official receipt from the booklet as usual; typing its number here helps match the two.">
            <input className={inputCls} value={booklet} onChange={(e) => setBooklet(e.target.value)} placeholder="e.g. 0001234" />
          </Field>
        ) : (
          <Field label="Manual booklet invoice no." hint={!terminal ? 'This device is not a registered POS terminal.' : !online ? 'Offline: official invoices need internet — use the booklet.' : 'Invoice printing is off until the BIR permit is approved.'}>
            <input className={inputCls} value={booklet} onChange={(e) => setBooklet(e.target.value)} placeholder="e.g. 0001234" />
          </Field>
        )}
        <ErrorBox error={err} />
        {needsShift && (
          <div className="rounded-xl border border-warn/50 bg-warn-bg/40 text-warn p-3 mb-3 text-sm flex flex-wrap items-center gap-3">
            <span className="flex-1"><strong>Open your cashier shift first.</strong> Every payment belongs to a shift's cash count.</span>
            <Button onClick={() => nav('/shift')}>Open shift</Button>
          </div>)}
        {!payments.every(refOk) && <p className="text-warn text-sm mb-2">Type the GCash / Maya / card reference no. (at least the last 4 digits).</p>}
        <Button variant="ok" big className="w-full" disabled={busy || needsShift || paid < due || !payments.filter((p) => Number(p.amount) > 0).every(refOk) || (!official && !internal && !booklet)} onClick={settle}>Settle {peso(due)}</Button>
        <p className="text-xs text-silver mt-2">Manager discount or comps need a manager PIN at order time.</p>
      </Card>
    </div>
  )
}

const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between"><span className="text-silver">{k}</span><span>{v}</span></div>

// Printable 80 mm invoice; reprints are marked and counted (§6.7).
export function InvoicePage() {
  const { id } = useParams()
  const auth = useAuth()
  const toast = useToast()
  const askPin = useManagerPin()
  const nav = useNavigate()
  const [reprint, setReprint] = useState(false)
  const inv = useRpc<any>('get_invoice', { p_invoice_id: id, p_reprint: reprint }, { staleTime: Infinity })
  const d = inv.data
  if (!d) return <ErrorBox error={inv.error ?? new Error('Loading…')} />
  const official = d.invoice.invoice_no != null
  if (d.receipt_mode === 'internal' && !official) return <OrderSummary d={d} invoiceId={id!} reprint={() => setReprint(true)} />
  return (
    <div>
      <div className="no-print flex flex-wrap gap-2 mb-4">
        <Button onClick={() => nav('/floor')}>← Floor</Button>
        <Button variant="gold" onClick={() => window.print()}>Print</Button>
        <Button onClick={() => setReprint(true)}>Reprint (marked REPRINT)</Button>
        {d.invoice.status === 'issued' && <Button variant="danger" onClick={async () => {
          const reason = prompt('Void reason?'); if (!reason) return
          const tok = await askPin('Voiding an invoice needs a manager PIN.')
          await mutate('void_invoice', { p_token: auth.token, p_invoice_id: d.invoice.id, p_reason: reason, p_override: tok })
            .then(() => { toast('Invoice voided — its number is kept', 'ok'); inv.refetch() }).catch((e) => toast(e.message, 'error'))
        }}>Void</Button>}
      </div>
      <div className="bg-white text-black rounded-lg p-4 w-fit mx-auto">
        <div className="receipt w-[72mm] font-mono text-[11px] leading-snug">
          {d.reprint && <div className="text-center font-bold">*** REPRINT ***</div>}
          {d.invoice.status === 'voided' && <div className="text-center font-bold">*** VOID *** {d.invoice.void_reason}</div>}
          <div className="text-center font-bold">{d.branch.registered_name}</div>
          <div className="text-center">GOLDEN KOREAN BBQ</div>
          <div className="text-center">{d.branch.address}</div>
          <div className="text-center">{d.branch.vat_reg_tin}</div>
          <div className="text-center font-bold my-1">{official ? 'SALES INVOICE' : 'BILL / STATEMENT OF ACCOUNT'}</div>
          {!official && <div className="text-center font-bold">THIS IS NOT AN INVOICE</div>}
          {official ? <div>SI No: {d.terminal?.prefix}{String(d.invoice.invoice_no).padStart(8, '0')}</div> : <div>Booklet SI No: {d.invoice.manual_booklet_no}</div>}
          <div>Date: {dateTime(d.invoice.issued_at)}</div>
          <div>Table: {d.table_label} · Cashier: {d.cashier}</div>
          <hr className="my-1 border-black border-dashed" />
          {(d.lines ?? []).filter((l: any) => l.status === 'active').map((l: any) => (
            <div key={l.id}>
              <div className="flex justify-between"><span>{Number(l.qty)} {l.name}</span><span>{Number(l.gross_amount).toFixed(2)}</span></div>
              {Number(l.discount_amount) > 0 && <div className="flex justify-between pl-2"><span>Less {l.discount_name}</span><span>-{Number(l.discount_amount).toFixed(2)}</span></div>}
            </div>
          ))}
          <hr className="my-1 border-black border-dashed" />
          <R k="VATable Sales" v={d.invoice.vatable_sales} /><R k="VAT Amount (12%)" v={d.invoice.vat_amount} />
          <R k="VAT-Exempt Sales" v={d.invoice.vat_exempt_sales} /><R k="Zero-Rated Sales" v={d.invoice.zero_rated_sales} />
          <R k="Total Discount" v={d.invoice.discount_total} />
          <div className="flex justify-between font-bold text-[13px]"><span>TOTAL DUE</span><span>{Number(d.invoice.total).toFixed(2)}</span></div>
          {(d.payments ?? []).map((p: any) => <R key={p.id} k={`${p.method.toUpperCase()}${p.reference_no ? ' ' + p.reference_no : ''}`} v={p.tendered ?? p.amount} />)}
          {(d.payments ?? []).filter((p: any) => p.change > 0).map((p: any) => <R key={'c' + p.id} k="Change" v={p.change} />)}
          {(d.sc_pwd ?? []).map((x: any, i: number) => (
            <div key={i} className="mt-1">{x.kind.toUpperCase()}: {x.full_name}<br />ID No: {x.id_number}<br />Signature: ____________</div>
          ))}
          <hr className="my-1 border-black border-dashed" />
          {d.terminal && <div>MIN: {d.terminal.bir_min} · SN: {d.terminal.bir_serial_no}<br />PTU: {d.terminal.bir_ptu_no} {d.terminal.bir_ptu_date ?? ''}</div>}
          <div className="text-center mt-1">Thank you! 감사합니다</div>
          <div className="text-center text-[9px]">Fields to verify with the accountant / BIR RDO before go-live.</div>
        </div>
      </div>
    </div>
  )
}
const R = ({ k, v }: { k: string; v: any }) => <div className="flex justify-between"><span>{k}</span><span>{Number(v ?? 0).toFixed(2)}</span></div>
const money = (v: any) => Number(v ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const Dash = () => <div className="border-t border-dashed border-black my-1" />

// Unofficial receipt for the customer (SPEC §15.5). Deliberately has no BIR invoice fields:
// no "Sales Invoice"/"Official Receipt" title, no TIN, no VAT breakdown, no serial/permit numbers.
// SPLIT-1: move items (or part of a quantity, e.g. 2 of 34 guests) to a new check paid on its own
function SplitDialog({ s, onClose, onDone }: { s: any; onClose: () => void; onDone: (id: string) => void }) {
  const auth = useAuth()
  const toast = useToast()
  const lines = (s.lines ?? []).filter((l: any) => l.status === 'active')
  const [mv, setMv] = useState<Record<string, number>>({})
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const moving = lines.filter((l: any) => (mv[l.id] ?? 0) > 0)
  const amount = moving.reduce((a: number, l: any) => a + (Number(l.net_amount) / Number(l.qty)) * mv[l.id], 0)
  const save = async () => {
    setBusy(true)
    const id = uuid()
    try {
      await mutate('split_session', { p_client_uuid: uuid(), p_token: auth.token, p_session_id: s.id, p_new_session_id: id, p_label: label.trim() || null,
        p_lines: moving.map((l: any) => ({ line_id: l.id, qty: mv[l.id] })) })
      toast('New check made', 'ok'); onDone(id)
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={`Split bill · Table ${s.table_label}`} wide>
      <p className="text-sm text-silver mb-3">Pick what goes on the new check. For guests, set how many (e.g. 2 of the 34). Each check is paid and printed on its own.</p>
      {lines.map((l: any) => {
        const n = mv[l.id] ?? 0, max = Number(l.qty)
        return (
          <div key={l.id} className="flex items-center justify-between gap-3 py-2 border-b border-charcoal-800 text-sm">
            <span className="flex-1">{max}× {l.name}{l.choice_name ? ` — ${l.choice_name}` : ''}{l.discount_name && l.discount_name !== 'Regular' ? ` · ${l.discount_name}` : ''}<span className="text-silver"> · {peso(l.net_amount)}</span></span>
            <span className="flex items-center gap-2">
              <button className="size-9 rounded-lg bg-charcoal-700 text-lg" disabled={n <= 0} onClick={() => setMv({ ...mv, [l.id]: n - 1 })}>−</button>
              <span className="w-12 text-center font-bold tabular-nums">{n}/{max}</span>
              <button className="size-9 rounded-lg bg-gold-400 text-charcoal-950 text-lg font-bold" disabled={n >= max} onClick={() => setMv({ ...mv, [l.id]: n + 1 })}>+</button>
              <button className="text-xs text-silver underline" onClick={() => setMv({ ...mv, [l.id]: n === max ? 0 : max })}>{n === max ? 'none' : 'all'}</button>
            </span>
          </div>)
      })}
      <Field label="Name on the new check (optional)"><input className={inputCls} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Cash · 2 pax, or the PWD guest's name" /></Field>
      <Button variant="gold" className="w-full" disabled={busy || !moving.length} onClick={save}>Make new check · {peso(amount)}</Button>
    </Modal>
  )
}

function OrderSummary({ d, invoiceId, reprint }: { d: any; invoiceId: string; reprint: () => void }) {
  const nav = useNavigate()
  const bridge = useBridge()
  const lines = (d.lines ?? []).filter((l: any) => l.status === 'active')
  const gross = lines.reduce((a: number, l: any) => a + Number(l.gross_amount), 0)
  const disc = lines.reduce((a: number, l: any) => a + Number(l.discount_amount), 0)
  const branch = (d.branch.name ?? '').replace(/^Golden (Korean BBQ|Baboy) — /, '').toUpperCase()
  return (
    <div>
      {d.invoice.status === 'issued' && <ReceiptFix d={d} invoiceId={invoiceId} />}
      {bridge.installed ? <ReceiptPrint d={d} invoiceId={invoiceId} /> : (
      <div className="no-print flex flex-wrap gap-2 mb-4">
        <Button onClick={() => nav('/floor')}>← Floor</Button>
        <Button variant="gold" onClick={() => window.print()}>Print</Button>
        <Button onClick={reprint}>Reprint (marked REPRINT)</Button>
      </div>)}
      <div className="bg-white text-black rounded-lg p-4 w-fit mx-auto">
        <div className="receipt w-[72mm] font-mono text-[11px] leading-snug">
          {d.reprint && <div className="text-center font-bold">*** REPRINT ***</div>}
          {d.invoice.status === 'voided' && <div className="text-center font-bold">*** VOID *** {d.invoice.void_reason}</div>}
          <div className="text-center font-bold text-[13px]">GOLDEN KOREAN BBQ{branch ? ` – ${branch}` : ''}</div>
          <div className="text-center">Unli Korean Grill{d.branch_phone ? ` · ${d.branch_phone}` : ''}</div>
          <Dash />
          <div className="text-center font-bold">ORDER SUMMARY</div>
          <div className="text-center font-bold">*** NOT AN OFFICIAL RECEIPT ***</div>
          <Dash />
          <div className="flex justify-between"><span>Bill #: {d.bill_no}</span><span>Table: {d.table_label}</span></div>
          <div className="flex justify-between"><span>{dateTime(d.invoice.issued_at)}</span><span>Pax: {d.pax}</span></div>
          <div className="flex justify-between"><span>Server: {d.server ?? '—'}</span><span>Cashier: {d.cashier ?? '—'}</span></div>
          <Dash />
          {lines.map((l: any) => (
            <div key={l.id} className="flex justify-between gap-2"><span>{l.name}{l.choice_name ? ` (${l.choice_name})` : ''} x{Number(l.qty)}{Number(l.qty) > 1 ? ` @${money(l.unit_price)}` : ''}</span><span>{money(l.gross_amount)}</span></div>
          ))}
          <Dash />
          <div className="flex justify-between"><span>Subtotal</span><span>{money(gross)}</span></div>
          {lines.filter((l: any) => Number(l.discount_amount) > 0).map((l: any) => (
            <div key={'d' + l.id} className="flex justify-between"><span>{l.discount_name} ({Number(l.qty)} pax)</span><span>-{money(l.discount_amount)}</span></div>
          ))}
          <div className="flex justify-between font-bold text-[13px]"><span>TOTAL</span><span>₱ {money(Number(d.invoice.total) || gross - disc)}</span></div>
          {(d.payments ?? []).map((p: any) => (
            <div key={p.id} className="flex justify-between"><span>{p.method.toUpperCase()}{p.reference_no ? ` ${p.reference_no}` : ''}</span><span>{money(p.tendered ?? p.amount)}</span></div>
          ))}
          {(d.payments ?? []).filter((p: any) => p.change > 0).map((p: any) => <div key={'c' + p.id} className="flex justify-between"><span>Change</span><span>{money(p.change)}</span></div>)}
          <Dash />
          <div className="text-center">{RECEIPT_FOOTER}</div>
          <div className="text-center font-bold mt-1">*** NOT AN OFFICIAL RECEIPT ***</div>
        </div>
      </div>
    </div>
  )
}

// ───── Cashier shift and day close (§6.8) ─────
// CASH-0: the cashier counts before seeing the expected amount (blind close); every cash in / out / expense has a purpose,
// and money leaving the drawer or petty cash needs a manager PIN. CASH-1: the close fills the Handover slip; the whole-day Cash Endorsement Form is CASH-2.
export function ShiftPage() {
  const auth = useAuth()
  const toast = useToast()
  const askPin = useManagerPin()
  const terminal = useTerminal()
  // Always re-read on open so a cashier station registered a moment ago shows up (B1).
  const boot = useRpc<any>('get_bootstrap', { p_branch: auth.branchId }, { cache: true, refetchOnMount: 'always' })
  // On a shared device, shifts run only on that device's own cashier station. A manager on a personal login may use the branch's station.
  const onDevice = auth.who.mode === 'device'
  const terminalId: string | undefined = onDevice ? terminal?.id : boot.data?.terminals?.[0]?.id
  const shift = useRpc<any>('get_open_shift', { p_terminal_id: terminalId }, { enabled: !!terminalId })
  const recent = useRpc<any[]>('list_recent_shifts', { p_terminal_id: terminalId }, { enabled: !!terminalId })
  const people = useRpc<any[]>('list_endorse_candidates', { p_branch: auth.branchId }, { enabled: !!auth.branchId })
  const team = useRpc<any[]>('list_shift_people', { p_branch: auth.branchId }, { enabled: !!auth.branchId })
  const [assisted, setAssisted] = useState('')
  const [dayDate, setDayDate] = useState(boot.data?.business_date ?? manilaDate())
  const birMode = (boot.data?.settings?.receipt_mode ?? 'internal') === 'bir'
  const [float, setFloat] = useState('0')
  const [changeFund, setChangeFund] = useState('')
  const [pettyFund, setPettyFund] = useState('')
  // FUNDS-1: the branch's usual change fund and petty cash are filled in (they can still be changed)
  useEffect(() => {
    const st = boot.data?.settings
    if (!st) return
    if (changeFund === '' && st.default_change_fund != null) setChangeFund(String(st.default_change_fund))
    if (pettyFund === '' && st.default_petty_cash_fund != null) setPettyFund(String(st.default_petty_cash_fund))
  }, [boot.data?.settings]) // eslint-disable-line react-hooks/exhaustive-deps
  const [move, setMove] = useState<{ kind: string; amount: string; purpose: string } | null>(null)
  const [expOpen, setExpOpen] = useState(false)   // EXPENSES-1: the shift's Expense button uses the Expenses form
  const [closing, setClosing] = useState(false)
  const [count, setCount] = useState<Record<string, string>>({})
  const [endorse, setEndorse] = useState({ to: '', change: '', petty: '', notes: '' })
  const replenished = false   // CASH-3: the whole drawer is always counted first, then the refill comes out
  // CASH-4: the close screen reads like the cashier's paper slip — Total, Less: replenish, Ending — and warns when the
  // count is short by about the replenish (it was taken out first). The expected cash is never shown (blind count).
  const [preview, setPreview] = useState<{ replenish: number; items: { purpose: string; amount: number }[] } | null>(null)
  const [warnOut, setWarnOut] = useState(false)
  const [closeAnyway, setCloseAnyway] = useState(false)
  const [reportId, setReportId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [drawerReason, setDrawerReason] = useState('')
  const [zr, setZr] = useState<any>(null)
  const [zDate, setZDate] = useState(boot.data?.business_date ?? manilaDate())
  const counted = DENOMS.reduce((a, k) => a + k * Number(count[String(k)] || 0), 0)
  const bridge = useBridge()
  // BRIDGE-1: opening the drawer without a sale needs a reason and a manager PIN; it is logged on the shift report
  const openDrawer = async (override?: string | null): Promise<void> => {
    const reason = override ? drawerReason : prompt('Why open the drawer? (e.g. change for ₱1,000)')?.trim()
    if (!reason) return
    setDrawerReason(reason)
    try {
      await mutate('open_drawer', { p_token: auth.token, p_branch: auth.branchId, p_reason: reason, p_override: override ?? null })
      toast('Drawer opening — logged on the shift report', 'ok')
    } catch (e: any) {
      if (e.code === 'NEEDS_MANAGER' && !override) { const tok = await askPin(`Open the drawer: ${reason}`); if (tok) return openDrawer(tok) }
      else toast(e.message, 'error')
    }
  }
  const num = (v: string) => (v.trim() === '' ? null : Number(v))

  // EXPENSE-2: expenses come out of petty cash while it lasts; the rest comes out of the sales cash in the drawer
  const pettyStart = Math.min(Number(shift.data?.petty_cash_fund) > 0 ? Number(shift.data?.petty_cash_fund) : 1000, 1000)
  const expMoves = (shift.data?.moves ?? []).filter((m: any) => m.kind === 'expense')
  const pettySpent = expMoves.reduce((t: number, m: any) => t + Number(m.amount) - Number(m.from_sales ?? 0), 0)
  const pettyLeft = Math.max(0, pettyStart - pettySpent)
  const saveMove = async (override?: string | null): Promise<void> => {
    if (!move || !shift.data) return
    try {
      const r: any = await mutate('cash_move', { p_token: auth.token, p_shift_id: shift.data.id, p_kind: move.kind, p_amount: Number(move.amount),
        p_purpose: move.purpose, p_override: override ?? null })
      const sp = Number(r?.result?.from_sales ?? 0)
      toast(move.kind === 'expense' && sp > 0 ? `Expense saved: ${peso(Number(r.result.from_petty))} from petty cash, ${peso(sp)} from sales` : `${MOVE[move.kind]} saved`, 'ok')
      setMove(null); shift.refetch()
    } catch (e: any) {
      if (e.code === 'NEEDS_MANAGER' && !override) { const tok = await askPin(e.message); if (tok) return saveMove(tok) }
      else toast(e.message, 'error')
    }
  }

  const close = async () => {
    if (!shift.data) return
    if (counted === 0 && !confirm('No cash counted. Close the shift with ₱0 in the drawer?')) return
    if (closeAnyway && !endorse.notes.trim()) { toast('Add a note on why the cash is short', 'error'); return }
    setBusy(true)
    try {
      if (!closeAnyway && counted > 0 && (preview?.replenish ?? 0) > 0) {
        const pv = await (await getBackend()).rpc<any>('close_preview', { p_token: auth.token, p_shift_id: shift.data.id, p_counted: counted })
        if (pv?.looks_taken_out) { setWarnOut(true); return }
      }
      const den = Object.fromEntries(Object.entries(count).filter(([, q]) => Number(q) > 0))
      const r = await mutate('close_cash_shift', { p_token: auth.token, p_shift_id: shift.data.id, p_denominations: den,
        p_endorsed_to: endorse.to || null, p_endorsed_change_fund: num(endorse.change), p_endorsed_petty_cash: num(endorse.petty),
        p_notes: endorse.notes || null, p_replenished: replenished })
      setReportId(r.result.shift_id ?? shift.data.id)
      setClosing(false); setCount({}); setEndorse({ to: '', change: '', petty: '', notes: '' }); setWarnOut(false); setCloseAnyway(false)
      shift.refetch(); recent.refetch()
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
  }

  return (
    <div>
      <PageHeader title="Cashier shift & day close" />
      <BridgeBanner />
      {boot.data && !terminalId && (
        <div className="rounded-2xl border border-warn/50 bg-warn-bg/40 p-4 mb-4 text-sm">
          <div className="font-semibold mb-1">{onDevice ? 'This device is not a cashier station' : 'No cashier station yet for this branch'}</div>
          <p className="text-silver">Cash shifts and X/Z readings run on the cashier station (the tablet at the counter).
            To set one up, a manager or admin signs in on that tablet with their email and goes to <strong>Setup → Devices → Register this device</strong>, type <strong>Cashier</strong>.
            {onDevice ? ' Then open shifts from that tablet.' : ''}</p>
        </div>
      )}
      <div className="grid lg:grid-cols-2 gap-4">
        <Card>
          <h3 className="font-bold mb-3">Shift {terminal ? `· terminal ${terminal.terminal_code}` : ''}</h3>
          {!shift.data ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Change fund"><input className={inputCls} inputMode="decimal" value={changeFund} onChange={(e) => setChangeFund(e.target.value)} placeholder="e.g. 2100" /></Field>
                <Field label="Petty cash fund"><input className={inputCls} inputMode="decimal" value={pettyFund} onChange={(e) => setPettyFund(e.target.value)} placeholder="e.g. 1000" /></Field>
              </div>
              <Field label="Assisted by (optional)">
                <select className={inputCls} value={assisted} onChange={(e) => setAssisted(e.target.value)}>
                  <option value="">—</option>{(team.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
              <Field label="Starting cash in the drawer" hint="Taft keeps the change fund apart from sales, so this is usually ₱0.">
                <input className={inputCls} inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} /></Field>
              <Button variant="gold" disabled={!terminalId || busy} onClick={() => terminalId && mutate('open_cash_shift', { p_token: auth.token, p_terminal_id: terminalId,
                p_opening_float: Number(float || 0), p_change_fund: num(changeFund), p_petty_cash_fund: num(pettyFund), p_assisted_by: assisted || null })
                .then(() => { setReportId(null); shift.refetch() }).catch((e) => toast(e.message, 'error'))}>Open shift</Button>
            </>
          ) : (
            <>
              <p className="mb-1">Open since {dateTime(shift.data.opened_at)} · {shift.data.cashier_name}</p>
              <p className="mb-3 text-silver text-sm">Change fund {peso(shift.data.change_fund ?? 0)} · Petty cash {peso(shift.data.petty_cash_fund ?? 0)} · Starting cash {peso(shift.data.opening_float)}</p>
              {(shift.data.moves ?? []).length > 0 && (
                <div className="mb-3 text-sm rounded-xl bg-charcoal-800 p-2">
                  {(shift.data.moves ?? []).map((m: any, i: number) => (
                    <div key={i} className="flex justify-between gap-2 py-0.5"><span>{MOVE[m.kind]} · {m.purpose}{m.approved_by ? <span className="text-silver"> · ok {m.approved_by}</span> : ''}</span><span>{peso(m.amount)}</span></div>))}
                </div>)}
              {move ? (
                <div className="rounded-xl border border-charcoal-600 p-3 mb-3">
                  <div className="font-semibold mb-2">{MOVE[move.kind]}</div>
                  <div className="grid grid-cols-[110px_1fr] gap-2">
                    <input className={inputCls} inputMode="decimal" placeholder="₱ amount" value={move.amount} onChange={(e) => setMove({ ...move, amount: e.target.value })} />
                    <input className={inputCls} placeholder={move.kind === 'expense' ? 'Purpose (e.g. staff meal)' : 'Reason'} value={move.purpose} onChange={(e) => setMove({ ...move, purpose: e.target.value })} />
                  </div>
                  {move.kind === 'expense' && <p className="text-sm mt-2">Petty cash left: <b>{peso(pettyLeft)}</b>
                    {Number(move.amount) > pettyLeft && <span className="block text-warn">{peso(pettyLeft)} from petty cash + {peso(Number(move.amount) - pettyLeft)} from sales (the drawer)</span>}</p>}
                  {move.kind !== 'cash_in' && <p className="text-xs text-silver mt-1">Needs a manager PIN.</p>}
                  <div className="flex gap-2 mt-2">
                    <Button variant="gold" disabled={!(Number(move.amount) > 0) || move.purpose.trim().length < 3} onClick={() => saveMove()}>Save</Button>
                    <Button variant="ghost" onClick={() => setMove(null)}>Cancel</Button>
                  </div>
                </div>
              ) : !closing && (
                <div className="flex flex-wrap gap-2 mb-4">
                  <Button onClick={() => setExpOpen(true)}>Expense</Button>
                  {expOpen && shift.data && <ExpenseDialog shiftId={shift.data.id} onClose={() => setExpOpen(false)} onSaved={() => { setExpOpen(false); shift.refetch() }} />}
                  {bridge.installed && <Button onClick={() => openDrawer()}>Open drawer</Button>}
                </div>
              )}
              {!closing ? <Button variant="gold" onClick={() => {
                setClosing(true); setWarnOut(false); setCloseAnyway(false)
                if (shift.data) getBackend().then((b) => b.rpc<any>('close_preview', { p_token: auth.token, p_shift_id: shift.data.id }))
                  .then((pv) => setPreview({ replenish: Number(pv?.replenish ?? 0), items: pv?.items ?? [] })).catch(() => setPreview(null))
                // DRAWER-CLOSE-1: the drawer opens so the cashier can count it (no manager PIN; logged on the shift report)
                if (bridge.installed && shift.data) mutate('open_drawer_for_close', { p_token: auth.token, p_shift_id: shift.data.id })
                  .then(() => toast('Drawer opening — count the cash', 'ok')).catch((e) => toast(e.message, 'error'))
              }}>Close shift…</Button> : (
                <div className="rounded-xl border border-gold-400/50 p-3">
                  <div className="font-semibold">Count all the cash in the drawer</div>
                  <p className="text-sm text-silver mb-2">{(preview?.replenish ?? 0) > 0 ? 'Include the replenish money. Don\'t take it out yet.' : 'Count every bill and coin.'}</p>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                    {DENOMS.map((k) => (
                      <label key={k} className="flex items-center gap-2 text-sm">
                        <span className="w-14 text-right">{denomLabel(k)}</span>
                        <span className="text-silver">×</span>
                        <input className={`${inputCls} !min-h-9 !w-20`} inputMode="numeric" value={count[String(k)] ?? ''}
                          onChange={(e) => { setCount({ ...count, [String(k)]: e.target.value.replace(/[^0-9]/g, '') }); setWarnOut(false) }} />
                      </label>))}
                  </div>
                  <div className="mt-3 border-t border-charcoal-700 pt-2 text-sm">
                    <div className="flex justify-between font-semibold"><span>Total cash</span><span>{peso(counted)}</span></div>
                    {(preview?.replenish ?? 0) > 0 && <div className="flex justify-between text-warn mt-1">
                      <span>Less: replenish petty cash<span className="block text-xs">{(preview?.items ?? []).map((x) => `${x.purpose} ${peso(Number(x.amount))}`).join(' · ') || 'Bring petty cash back to ₱1,000'}</span></span>
                      <span>− {peso(preview!.replenish)}</span></div>}
                  </div>
                  <div className="flex justify-between text-lg font-bold border-t border-charcoal-600 mt-2 pt-2">
                    <span>Ending cash (to turn over)</span><span>{peso(counted - (preview?.replenish ?? 0))}</span></div>
                  {(preview?.replenish ?? 0) > 0 && !warnOut && <p className="text-xs text-silver mt-1">After closing: take {peso(preview!.replenish)} out for petty cash. The ending cash goes in the envelope.</p>}
                  {warnOut && (
                    <div className="rounded-xl bg-bad-bg text-bad p-3 mt-3 text-sm">
                      <div className="font-semibold">⚠ Short by about {peso(preview?.replenish ?? 0)}, the same as the replenish</div>
                      <div className="mt-1">Did you already take the replenish out? Put the {peso(preview?.replenish ?? 0)} back in the drawer and count everything again.</div>
                      <div className="flex flex-wrap gap-2 mt-2">
                        <Button variant="gold" onClick={() => setWarnOut(false)}>Count again</Button>
                        <Button variant="ghost" onClick={() => { setWarnOut(false); setCloseAnyway(true); toast('Add a note below, then close', 'ok') }}>Really short? Close anyway with a note</Button>
                      </div>
                    </div>)}
                  {closeAnyway && <p className="text-sm text-bad mt-2">Closing as short: write why in the Note below.</p>}
                  <div className="grid gap-x-2 mt-3 xl:grid-cols-2">
                    <Field label="Endorse to (next cashier)">
                      <select className={inputCls} value={endorse.to} onChange={(e) => setEndorse({ ...endorse, to: e.target.value })}>
                        <option value="">— end of day —</option>
                        {(people.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select></Field>
                    <Field label="Note"><input className={inputCls} value={endorse.notes} onChange={(e) => setEndorse({ ...endorse, notes: e.target.value })} /></Field>
                    <Field label="Change fund endorsed"><input className={inputCls} inputMode="decimal" value={endorse.change} onChange={(e) => setEndorse({ ...endorse, change: e.target.value })} /></Field>
                    <Field label="Petty cash endorsed"><input className={inputCls} inputMode="decimal" value={endorse.petty} onChange={(e) => setEndorse({ ...endorse, petty: e.target.value })} /></Field>
                  </div>
                  <div className="flex gap-2 mt-2">
                    <Button variant="gold" disabled={busy} onClick={close}>Close shift · handover slip</Button>
                    <Button variant="ghost" onClick={() => setClosing(false)}>Back</Button>
                  </div>
                </div>
              )}
            </>
          )}
          {reportId && <><div className="mt-4"><BackLink label="Recent shifts" onClick={() => { setReportId(null); recent.refetch() }} /></div><CashEndorsement shiftId={reportId} /><ShiftReport shiftId={reportId} /></>}
          {!reportId && (recent.data ?? []).length > 0 && (
            <div className="mt-5">
              <h4 className="font-semibold mb-1 text-sm">Recent shifts</h4>
              {(recent.data ?? []).map((x: any) => (
                <button key={x.id} className="w-full flex justify-between gap-2 text-sm py-1.5 border-b border-charcoal-800 text-left hover:text-gold-300" onClick={() => setReportId(x.id)}>
                  <span>{dateTime(x.closed_at)} · {x.cashier}</span>
                  <span>{Number(x.over_short) === 0 ? 'balanced' : `${Number(x.over_short) > 0 ? 'over' : 'short'} ${peso(Math.abs(Number(x.over_short)))}`} · {x.signed ? 'signed' : <span className="text-warn">not signed</span>}</span>
                </button>))}
            </div>)}
        </Card>
        <Card>
          {/* ZREAD-1: the BIR Z-reading only counts official invoices, so it shows only when receipts are in BIR mode */}
          {birMode && <div className="mb-6 border-b border-charcoal-700 pb-4">
          <h3 className="font-bold mb-3">Day close · Z-reading</h3>
          <Field label="Business date"><input type="date" className={inputCls} value={zDate} onChange={(e) => setZDate(e.target.value)} /></Field>
          <Button variant="gold" disabled={!terminalId} onClick={() => mutate('z_reading', { p_token: auth.token, p_terminal_id: terminalId, p_business_date: zDate })
            .then((r) => setZr(r.result)).catch((e) => toast(e.message, 'error'))}>Generate Z-reading</Button>
          {zr && <Reading title="Z-reading" data={zr} />}
          </div>}
          <div>
            <h3 className="font-bold mb-1">Day close · Cash Endorsement Form (whole day)</h3>
            <p className="text-sm text-silver mb-2">Both cashier shifts (opening and closing) on one form, with sales by item for cash and online — Taft's paper form, filled in by the system.</p>
            <input type="date" className={inputCls} value={dayDate} onChange={(e) => setDayDate(e.target.value)} />
            <DayEndorsement date={dayDate} />
          </div>
        </Card>
      </div>
    </div>
  )
}


// Shift report in the layout Taft prints today (SPEC §15.5): cash drawer + sales summary.
// DAYREP-1: the shift report is the whole business day (every cashier shift added together)
function ShiftReport({ shiftId }: { shiftId: string }) {
  const auth = useAuth()
  const toast = useToast()
  const bridge = useBridge()
  const e = useRpc<any>('get_cash_endorsement', { p_shift_id: shiftId })
  const date = e.data?.business_date
  const r = useRpc<any>('get_day_shift_report', { p_branch: auth.branchId, p_date: date }, { enabled: !!date })
  const d = r.data
  if (!d || !d.cash_drawer) return <ErrorBox error={r.error ?? e.error ?? new Error('Loading…')} />
  const L = ({ k, v, b }: { k: string; v: any; b?: boolean }) => <div className={`flex justify-between ${b ? 'font-bold' : ''}`}><span>{k}</span><span>₱{money(v)}</span></div>
  return (
    <div className="mt-4">
      {Number(d.open_shifts) > 0 && <p className="text-sm text-warn mb-2 no-print">A shift of this day is still open — print the shift report after the last shift closes.</p>}
      <div className="no-print flex justify-end gap-2 mb-2">
        {bridge.installed && <Button variant="gold" onClick={() => mutate('enqueue_print', { p_token: auth.token, p_branch: auth.branchId, p_kind: 'shift_report', p_ref_id: shiftId,
          p_payload: shiftReportPayload(d) }).then(() => toast('Shift report sent to the receipt printer', 'ok')).catch((x) => toast(x.message, 'error'))}>Print shift report (whole day)</Button>}
        <Button variant={bridge.installed ? 'ghost' : 'gold'} onClick={() => window.print()}>{bridge.installed ? 'Print on A4' : 'Print shift report'}</Button>
      </div>
      <div className="bg-white text-black rounded-lg p-4 w-fit mx-auto">
        <div className="receipt w-[72mm] font-mono text-[11px] leading-snug">
          <div className="text-center font-bold text-[13px]">Shift report</div>
          <div>Shift number: {d.shift_number}</div>
          <div>Store: {d.store}</div>
          <div>POS: {d.pos}</div>
          <Dash />
          <div>Date: {d.business_date}</div>
          {(d.shifts ?? []).map((x: any, i: number) => <div key={i} className="flex justify-between gap-2"><span>{x.opened_by} {time(x.opened_at)}–{x.closed_at ? time(x.closed_at) : 'open'}</span><span>₱{money(x.net_sales)}</span></div>)}
          <Dash />
          <div className="text-center font-bold">Cash drawer</div>
          <L k="Starting cash" v={d.cash_drawer.starting_cash} /><L k="Cash payments" v={d.cash_drawer.cash_payments} />
          <L k="Cash refunds" v={d.cash_drawer.cash_refunds} /><L k="Paid in" v={d.cash_drawer.paid_in} /><L k="Paid out" v={d.cash_drawer.paid_out} />
          {Number(d.cash_drawer.expenses_from_drawer) > 0 && <L k="Expenses paid from the drawer" v={d.cash_drawer.expenses_from_drawer} />}
          <L k="Expected cash amount" v={d.cash_drawer.expected_cash} />
          {d.cash_drawer.actual_cash != null && <><L k="Actual cash amount" v={d.cash_drawer.actual_cash} /><L k="Difference" v={d.cash_drawer.difference} b /></>}
          <Dash />
          <div className="text-center font-bold">Sales summary</div>
          <L k="Gross sales" v={d.sales_summary.gross_sales} b /><L k="Refunds" v={d.sales_summary.refunds} />
          <L k="Discounts" v={d.sales_summary.discounts} /><L k="Net sales" v={d.sales_summary.net_sales} b />
          {/* as on Taft's Loyverse shift report: Cash, GCash, Paymaya and Taxes always listed after Net sales */}
          <L k="Cash" v={d.by_method?.cash ?? 0} /><L k="GCash" v={d.by_method?.gcash ?? 0} /><L k="Paymaya" v={d.by_method?.maya ?? 0} />
          {Number(d.by_method?.card) > 0 && <L k="Card" v={d.by_method.card} />}
          {Number(d.by_method?.bank) > 0 && <L k="Bank transfer" v={d.by_method.bank} />}
          <L k="Taxes" v={d.sales_summary.vat_included} />
          <div className="flex justify-between"><span>Bills</span><span>{d.bills}{d.voided_bills ? ` (+${d.voided_bills} void)` : ''}</span></div>
          <div className="flex justify-between"><span>Reprints</span><span>{d.reprints ?? 0}</span></div>
          {(d.drawer_opens ?? []).length > 0 && <><Dash /><div className="text-center font-bold">Open drawer (no sale)</div>
            {d.drawer_opens.map((x: any, i: number) => <div key={i} className="flex justify-between gap-2"><span>{time(x.at)} {x.reason}</span><span>{x.approved_by}</span></div>)}</>}
          <Dash />
          <div className="text-right">{dateTime(d.printed_at)}</div>
          <div className="text-center text-[9px]">Internal report — not a BIR reading</div>
        </div>
      </div>
    </div>
  )
}

function Reading({ title, data }: { title: string; data: any }) {
  return (
    <div className="mt-4 rounded-xl bg-charcoal-800 p-3 text-sm">
      <div className="flex justify-between mb-2"><strong>{title}</strong><button className="underline no-print" onClick={() => window.print()}>Print</button></div>
      {Object.entries(data).filter(([k]) => !['id', 'branch_id', 'terminal_id'].includes(k)).map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 py-0.5"><span className="text-silver">{k.replace(/_/g, ' ')}</span>
          <span className="text-right">{typeof v === 'object' ? JSON.stringify(v) : String(v ?? '—')}</span></div>
      ))}
    </div>
  )
}

// BRIDGE-1: the receipt goes to the LAN printer through the GKB Bridge. After payment it prints by itself (and the
// drawer opens if the bill had cash); Reprint sends it again marked REPRINT and never opens the drawer.
function ReceiptPrint({ d, invoiceId }: { d: any; invoiceId: string }) {
  const auth = useAuth()
  const toast = useToast()
  const nav = useNavigate()
  const loc = useLocation()
  const st = useRpc<any[]>('get_print_status', { p_ref_id: invoiceId }, { refetchInterval: (q) => ((q.state.data as any[] | undefined)?.some((j: any) => j.status === 'pending' || j.status === 'printing') || !q.state.data?.length ? 3000 : false) })   // PERF-2: stop once printed
  const [busy, setBusy] = useState(false)
  const [auto, setAuto] = useState(!!(loc.state as any)?.autoprint)
  const jobs = st.data ?? []
  const send = async () => {
    setBusy(true)
    try {
      await mutate('enqueue_print', { p_token: auth.token, p_branch: auth.branchId, p_kind: 'receipt', p_ref_id: invoiceId,
        p_payload: receiptPayload(d, jobs.length > 0) })
      st.refetch()
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
  }
  // after payment: send the receipt once, unless it was already sent (e.g. the page was reloaded)
  useEffect(() => {
    if (auto && st.isSuccess) { setAuto(false); if ((st.data ?? []).length === 0) void send() }
  }, [auto, st.isSuccess]) // eslint-disable-line react-hooks/exhaustive-deps
  const last = jobs[0]
  const msg = !last ? { cls: 'text-silver', t: 'Not sent to the printer yet.' }
    : last.status === 'printed' ? { cls: 'text-ok', t: `Printed ${dateTime(last.printed_at)}${last.drawer_opened ? ' · drawer opened' : ''}${last.is_reprint ? ' · reprint' : ''}` }
    : last.status === 'failed' ? { cls: 'text-bad', t: `Not printed: ${last.error ?? 'printer did not respond'}. Use Reprint, or write the booklet receipt.` }
    : last.error ? { cls: 'text-warn', t: `Not printed yet (${last.error}) — trying again…` }
    : { cls: 'text-silver', t: last.status === 'printing' ? 'Printing…' : 'Waiting for the printer…' }
  return (
    <div className="no-print mb-4">
      <BridgeBanner />
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => nav('/floor')}>← Floor</Button>
        <Button variant="gold" disabled={busy} onClick={send}>{jobs.length ? 'Reprint' : 'Print receipt'}</Button>
        <Button variant="ghost" onClick={() => window.print()}>Print from this device</Button>
        <span className={`text-sm ${msg.cls}`}>{msg.t}</span>
      </div>
    </div>
  )
}

/** BILL-SLIP-1: print the bill slip on the receipt printer (through the Bridge). The table stays open. */
export function PrintBillButton({ s, big }: { s: any; big?: boolean }) {
  const auth = useAuth()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const qc = useQueryClient()
  const [ask, setAsk] = useState(false)
  const branchName = auth.branches.find((b: any) => b.id === auth.branchId)?.name ?? ''
  const print = async () => {
    setBusy(true)
    try {
      // the table as it is now (guest types may have just changed)
      const fresh = await (await getBackend()).rpc('get_session', { p_session_id: s.id }).catch(() => s)
      await mutate('enqueue_print', { p_token: auth.token, p_branch: auth.branchId, p_kind: 'bill', p_ref_id: s.id,
        p_payload: billPayload(fresh ?? s, branchName, deviceNow()) })
      toast('Bill sent to the receipt printer', 'ok')
      qc.invalidateQueries()
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
  }
  // BILL-SLIP-2: ask about discounts first, so the slip shows the real total to pay
  return <>
    <Button big={big} disabled={busy} onClick={() => (needsDiscStep(s) ? setAsk(true) : print())}>{busy ? 'Sending…' : 'Print bill'}</Button>
    {ask && <AnyDiscounts s={s} printing onClose={() => setAsk(false)} onDone={() => { setAsk(false); print() }} />}
  </>
}

// DISC-SWAP-1: at bill-out the cashier asks about Senior/PWD (and other) IDs and moves guests between types.
// Same guests, so the total stays; no kitchen ticket, no stock change. The ID name and number are asked at payment.
function DiscountStep({ s, onClose, onDone, printing }: { s: any; onClose: () => void; onDone: () => void; printing?: boolean }) {
  const auth = useAuth()
  const toast = useToast()
  const askPin = useManagerPin()
  const boot = useRpc<any>('get_bootstrap', { p_branch: auth.branchId }, { cache: true, staleTime: 60_000 })
  const types: any[] = (boot.data?.discount_types ?? []).filter((d: any) => d.group_min_pax == null && d.is_active !== false)
  const start: Record<string, number> = {}
  for (const p of s.pax ?? []) start[p.discount_type_id] = (start[p.discount_type_id] ?? 0) + Number(p.pax_count)
  const [counts, setCounts] = useState<Record<string, number>>(start)
  const [busy, setBusy] = useState(false)
  const total0 = Object.values(start).reduce((a, b) => a + b, 0)
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  // GROUP-SLIP-1: the group discount (only guests with no other discount count) can be set here too
  const tiers: any[] = (boot.data?.discount_types ?? []).filter((d: any) => d.group_min_pax != null && d.is_active !== false)
    .sort((a: any, b: any) => Number(b.group_min_pax) - Number(a.group_min_pax))
  const groupWas = (s.lines ?? []).some((l: any) => l.status === 'active' && /^Group /.test(l.discount_name ?? ''))
  const [group, setGroup] = useState(groupWas)
  const plainId = types.find((d) => d.kind === 'none')?.id
  const plain = plainId ? (counts[plainId] ?? 0) + (groupWas ? Object.entries(start).filter(([k]) => !types.some((d) => d.id === k)).reduce((a, [, v]) => a + v, 0) : 0) : 0
  const tier = tiers.find((d) => Number(d.group_min_pax) <= plain)
  const typesChanged = types.some((d) => (counts[d.id] ?? 0) !== (start[d.id] ?? 0))
  const changed = typesChanged || group !== groupWas
  const go = async () => {
    if (!changed) return onDone()
    setBusy(true)
    try {
      if (groupWas && (typesChanged || !group)) await mutate('set_group_discount', { p_token: auth.token, p_session_id: s.id, p_on: false })
      const less = types.map((d) => ({ id: d.id, n: (start[d.id] ?? 0) - (counts[d.id] ?? 0) })).filter((x) => x.n > 0)
      const more = types.map((d) => ({ id: d.id, n: (counts[d.id] ?? 0) - (start[d.id] ?? 0) })).filter((x) => x.n > 0)
      for (const to of more) {
        while (to.n > 0) {
          const from = less.find((x) => x.n > 0)!
          const n = Math.min(from.n, to.n)
          const call = (ov: string | null) => mutate('swap_guest_type', { p_client_uuid: uuid(), p_token: auth.token, p_session_id: s.id,
            p_from: from.id, p_to: to.id, p_count: n, p_override: ov })
          try { await call(null) } catch (e: any) {
            if (e.code !== 'NEEDS_MANAGER') throw e
            const tok = await askPin(e.message); if (!tok) return
            await call(tok)
          }
          from.n -= n; to.n -= n
        }
      }
      if (group && (typesChanged || !groupWas)) await mutate('set_group_discount', { p_token: auth.token, p_session_id: s.id, p_on: true })
      toast('Discounts updated', 'ok')
      onDone()
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title="Any discounts?">
      <p className="text-sm text-silver mb-3">Ask the guests: Senior Citizen or PWD ID? Move them from Regular. The ID name and number are asked at payment.</p>
      {types.map((d) => (
        <div key={d.id} className="flex items-center justify-between py-2 border-b border-charcoal-800">
          <span>{d.name}</span>
          <span className="flex items-center gap-3">
            <Button disabled={(counts[d.id] ?? 0) <= 0} onClick={() => setCounts({ ...counts, [d.id]: (counts[d.id] ?? 0) - 1 })}>−</Button>
            <span className="w-8 text-center font-display text-xl tabular-nums">{counts[d.id] ?? 0}</span>
            <Button onClick={() => setCounts({ ...counts, [d.id]: (counts[d.id] ?? 0) + 1 })}>+</Button>
          </span>
        </div>))}
      {tiers.length > 0 && <label className={`flex items-center gap-3 mt-3 rounded-xl border p-3 ${tier ? 'border-charcoal-600' : 'border-charcoal-800 text-silver'}`}>
        <input type="checkbox" className="size-5" checked={group && !!tier} disabled={!tier} onChange={(e) => setGroup(e.target.checked)} />
        <span className="flex-1">Group discount{tier ? ` · ${plain} guests → ${tier.name}` : ` (from ${tiers[tiers.length - 1].group_min_pax} guests with no other discount)`}
          <span className="block text-xs text-silver">Counts only Regular guests. Senior/PWD, kids… keep their own discount.</span></span>
      </label>}
      {total !== total0 && <p className="text-sm text-warn mt-3">Guests must stay {total0} (now {total}). Take one away from Regular when you add a Senior/PWD.</p>}
      <Button variant="gold" className="w-full mt-4" disabled={busy || total !== total0} onClick={go}>{changed ? (printing ? 'Save and print' : 'Save and continue') : (printing ? 'No discounts · Print' : 'No discounts · Continue')}</Button>
    </Modal>
  )
}

// TAKEOUT-DISC-1: unlimited tables pick guest types; take-out (no package) picks a discount per item
const needsDiscStep = (s: any) => (s.package_id && (s.pax ?? []).length > 0) || (!s.package_id && (s.lines ?? []).some((l: any) => l.status === 'active'))
function AnyDiscounts(props: { s: any; onClose: () => void; onDone: () => void; printing?: boolean }) {
  return props.s.package_id ? <DiscountStep {...props} /> : <LineDiscountStep {...props} />
}
function LineDiscountStep({ s, onClose, onDone, printing }: { s: any; onClose: () => void; onDone: () => void; printing?: boolean }) {
  const auth = useAuth()
  const toast = useToast()
  const askPin = useManagerPin()
  const boot = useRpc<any>('get_bootstrap', { p_branch: auth.branchId }, { cache: true, staleTime: 60_000 })
  const types: any[] = (boot.data?.discount_types ?? []).filter((d: any) => d.group_min_pax == null && d.is_active !== false)
  const plainId = types.find((d) => d.kind === 'none')?.id ?? ''
  const lines: any[] = (s.lines ?? []).filter((l: any) => l.status === 'active')
  const start: Record<string, string> = Object.fromEntries(lines.map((l) => [l.id, l.discount_type_id ?? plainId]))
  const [pick, setPick] = useState<Record<string, string>>(start)
  const [busy, setBusy] = useState(false)
  const changed = lines.filter((l) => pick[l.id] !== start[l.id])
  const go = async () => {
    if (!changed.length) return onDone()
    setBusy(true)
    try {
      for (const l of changed) {
        const call = (ov: string | null) => mutate('set_line_discount', { p_client_uuid: uuid(), p_token: auth.token, p_line_id: l.id,
          p_discount_type_id: pick[l.id] || null, p_override: ov })
        try { await call(null) } catch (e: any) {
          if (e.code !== 'NEEDS_MANAGER') throw e
          const tok = await askPin(e.message); if (!tok) return
          await call(tok)
        }
      }
      toast('Discounts updated', 'ok')
      onDone()
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title="Any discounts?">
      <p className="text-sm text-silver mb-3">Ask the customer: Senior Citizen or PWD ID? Pick the discount for each item. The ID name and number are asked at payment.</p>
      {lines.map((l) => (
        <div key={l.id} className="flex items-center justify-between gap-3 py-2 border-b border-charcoal-800">
          <span className="flex-1 min-w-0">{Number(l.qty)}× {l.name}</span>
          <select className={`${inputCls} !w-44 !min-h-10 text-sm`} value={pick[l.id] ?? ''} onChange={(e) => setPick({ ...pick, [l.id]: e.target.value })}>
            {types.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>))}
      <Button variant="gold" className="w-full mt-4" disabled={busy} onClick={go}>{changed.length ? (printing ? 'Save and print' : 'Save and continue') : (printing ? 'No discounts · Print' : 'No discounts · Continue')}</Button>
    </Modal>
  )
}

// PAYFIX-1: fix a wrong paid receipt (manager PIN). Fix payment = right method/reference, prints a corrected store copy;
// Void & re-bill = the receipt is voided and the table goes back to Bill out to be corrected and paid again.
function ReceiptFix({ d, invoiceId }: { d: any; invoiceId: string }) {
  const auth = useAuth()
  const toast = useToast()
  const askPin = useManagerPin()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [mode, setMode] = useState<'pay' | 'void' | null>(null)
  const [pays, setPays] = useState<{ method: string; amount: string; reference_no: string }[]>([])
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const total = Number(d.invoice.total)
  const sum = pays.reduce((t, p) => t + Number(p.amount || 0), 0)
  const open = (m: 'pay' | 'void') => {
    setMode(m); setReason('')
    setPays((d.payments ?? []).map((p: any) => ({ method: p.method, amount: String(Number(p.amount)), reference_no: p.reference_no ?? '' })))
  }
  const run = async (override?: string | null): Promise<void> => {
    setBusy(true)
    try {
      if (mode === 'pay') {
        await mutate('fix_payment', { p_token: auth.token, p_invoice_id: invoiceId, p_reason: reason.trim(), p_override: override ?? null,
          p_payments: pays.map((p) => ({ method: p.method, amount: Number(p.amount), reference_no: p.reference_no.trim() })) })
        // a corrected store copy for the board (never opens the drawer: it is a reprint)
        const fresh = await (await getBackend()).rpc<any>('get_invoice', { p_invoice_id: invoiceId, p_reprint: true })
        const pl = receiptPayload(fresh, true)
        await mutate('enqueue_print', { p_token: auth.token, p_branch: auth.branchId, p_kind: 'receipt', p_ref_id: invoiceId,
          p_payload: { ...pl, lines: [{ t: '*** CORRECTED RECEIPT ***', a: 'c', b: true }, { t: '*** STORE COPY ***', a: 'c', b: true }, ...pl.lines] } }).catch(() => null)
        toast('Payment fixed — corrected store copy sent to the printer', 'ok'); setMode(null); qc.invalidateQueries()
      } else {
        const r: any = await mutate('void_and_rebill', { p_token: auth.token, p_invoice_id: invoiceId, p_reason: reason.trim(), p_override: override ?? null })
        toast('Receipt voided — fix the table and bill it out again', 'ok'); setMode(null); qc.invalidateQueries()
        nav(`/session/${r.result.session_id}`)
      }
    } catch (e: any) {
      if (e.code === 'NEEDS_MANAGER' && !override) { const tok = await askPin(e.message); if (tok) return run(tok) }
      else toast(e.message, 'error')
    } finally { setBusy(false) }
  }
  return (
    <div className="no-print flex flex-wrap gap-2 mb-3 text-sm">
      <button className="text-gold-300 underline" onClick={() => open('pay')}>Fix payment</button>
      <button className="text-red-300 underline" onClick={() => open('void')}>Void &amp; re-bill</button>
      {mode && <Modal open onClose={() => setMode(null)} title={mode === 'pay' ? `Fix payment · ${d.bill_no}` : `Void & re-bill · ${d.bill_no}`}>
        {mode === 'pay' ? <>
          <p className="text-sm text-silver mb-3">For a wrong payment method or reference. The total stays {peso(total)}; the shift's cash and GCash/Maya totals change to match. A corrected store copy prints.</p>
          {pays.map((p, i) => (
            <div key={i} className="grid grid-cols-[110px_1fr_1fr_auto] gap-2 mb-2">
              <select className={inputCls} value={p.method} onChange={(e) => setPays(pays.map((x, j) => j === i ? { ...x, method: e.target.value } : x))}>
                {['cash', 'gcash', 'maya', 'card', 'bank'].map((m) => <option key={m} value={m}>{m === 'maya' ? 'Maya' : m === 'gcash' ? 'GCash' : m[0].toUpperCase() + m.slice(1)}</option>)}</select>
              <input className={inputCls} inputMode="decimal" value={p.amount} onChange={(e) => setPays(pays.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))} />
              <input className={inputCls} placeholder={p.method === 'cash' ? '—' : 'Ref. no. (last 4+)'} disabled={p.method === 'cash'} value={p.reference_no}
                onChange={(e) => setPays(pays.map((x, j) => j === i ? { ...x, reference_no: e.target.value } : x))} />
              <button className="px-2 text-red-300" disabled={pays.length < 2} onClick={() => setPays(pays.filter((_, j) => j !== i))}>✕</button>
            </div>))}
          <button className="text-sm text-gold-300 underline mb-2" onClick={() => setPays([...pays, { method: 'gcash', amount: '', reference_no: '' }])}>+ Split payment</button>
          {Math.abs(sum - total) > 0.009 && <p className="text-sm text-warn mb-2">The payments add up to {peso(sum)}; the receipt is {peso(total)}.</p>}
        </> : <p className="text-sm text-silver mb-3">For a wrong item or discount. The receipt is voided (its number stays in the records), its payment comes off the shift, and the table goes back to Bill out. Fix the order, then bill out and pay again — a new receipt number is issued.</p>}
        <Field label="What was wrong (required)"><input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={mode === 'pay' ? 'e.g. paid by GCash, not cash' : 'e.g. wrong discount'} /></Field>
        <Button variant={mode === 'pay' ? 'gold' : 'danger'} className="w-full" disabled={busy || reason.trim().length < 3 || (mode === 'pay' && Math.abs(sum - total) > 0.009)} onClick={() => run()}>
          {mode === 'pay' ? 'Save the right payment' : 'Void receipt and re-bill'}</Button>
        <p className="text-xs text-silver mt-2">Needs a manager PIN. Only while that cashier shift is still open.</p>
      </Modal>}
    </div>
  )
}

// RCPT-HIST-1: every receipt of a day (newest first) and that day's payments by method
const METHOD_NAME: Record<string, string> = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', card: 'Card', bank: 'Bank' }
// One grid and one text style for the header and every row, so all columns line up; same-width digits for times and amounts.
const RCPT_COLS = 'grid grid-cols-[104px_76px_minmax(100px,1fr)_56px_minmax(274px,1.6fr)_104px] gap-x-5 items-start'
export function ReceiptList({ rows, loading, onOpen }: { rows: any[]; loading: boolean; onOpen: (id: string) => void }) {
  return (
    <div className="min-w-[814px] text-sm font-medium tabular-nums">
      <div className={`${RCPT_COLS} text-silver pb-2 border-b border-charcoal-700`}>
        <span>Receipt</span><span>Time</span><span>Table</span><span className="text-right">Guests</span><span>Paid by</span><span className="text-right">Total</span></div>
      {loading && <p className="text-silver py-2">Loading…</p>}
      {!loading && !rows.length && <p className="text-silver py-2">No receipts on this day.</p>}
      {rows.map((x) => (
        <button key={x.id} onClick={() => onOpen(x.id)}
          className={`w-full text-left ${RCPT_COLS} py-2.5 border-b border-charcoal-800 hover:bg-charcoal-800 ${x.status === 'voided' ? 'text-silver line-through' : ''}`}>
          <span>{x.bill_no}</span><span className="whitespace-nowrap">{time(x.issued_at)}</span><span>{x.table_label}</span>
          <span className="text-right">{Number(x.guests) || '—'}</span>
          <span>{(x.payments ?? []).length
            ? x.payments.map((p: any, i: number) => (
              <span key={i} className="grid grid-cols-[48px_88px_minmax(0,1fr)] gap-x-2">
                <span>{METHOD_NAME[p.method] ?? p.method}</span><span className="text-right">{peso(p.amount)}</span>
                <span className="text-silver break-words">{p.reference_no ? `(${p.reference_no})` : ''}</span></span>))
            : x.status === 'voided' ? `VOID${x.void_reason ? `: ${x.void_reason}` : ''}` : '—'}</span>
          <span className="text-right">{peso(x.total)}</span>
        </button>))}
    </div>
  )
}

export function ReceiptsPage() {
  const auth = useAuth()
  const nav = useNavigate()
  const [day, setDay] = useState(manilaDate(deviceNow()))
  const [q, setQ] = useState('')
  const r = useRpc<any>('list_receipts', { p_branch: auth.branchId, p_date: day })
  const rows: any[] = (r.data?.receipts ?? []).filter((x: any) => !q.trim() || `${x.bill_no} ${x.table_label}`.toLowerCase().includes(q.trim().toLowerCase()))
  const by: Record<string, number> = r.data?.by_method ?? {}
  // receipts per method: a split receipt counts once for each method it used; voided receipts don't count
  const counts: Record<string, number> = {}
  for (const x of r.data?.receipts ?? []) if (x.status !== 'voided') for (const m of new Set<string>((x.payments ?? []).map((p: any) => p.method))) counts[m] = (counts[m] ?? 0) + 1
  const methodRows = Object.entries(by).map(([method, v]) => ({ method, amount: Number(v), receipts: counts[method] ?? 0 }))
  return (
    <div>
      <PageHeader eyebrow="Service" title="Receipts" />
      <Card className="mb-3">
        <div className="flex flex-wrap gap-3 items-end">
          <Field label="Day"><input type="date" className={inputCls} value={day} onChange={(e) => setDay(e.target.value)} /></Field>
          <Field label="Find"><input className={inputCls} placeholder="Receipt no. or table" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
        </div>
        <div className="grid md:grid-cols-[1fr_200px] gap-3 mt-3 items-start">
          <PaymentsByMethod rows={methodRows} />
          <div className="grid grid-cols-2 md:grid-cols-1 gap-2">
            <div className="rounded-xl border border-gold-400/60 p-2"><div className="text-xs text-silver">Total sales</div><div className="font-bold text-gold-200">{peso(r.data?.total ?? 0)}</div></div>
            <div className="rounded-xl border border-charcoal-700 p-2"><div className="text-xs text-silver">Receipts</div><div className="font-bold">{r.data?.count ?? 0}{r.data?.voided ? <span className="text-xs text-red-300"> · {r.data.voided} void</span> : ''}</div></div>
          </div>
        </div>
      </Card>
      <Card className="overflow-x-auto"><ReceiptList rows={rows} loading={r.isLoading} onOpen={(id) => nav(`/invoice/${id}`)} /></Card>
    </div>
  )
}
