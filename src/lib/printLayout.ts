// BRIDGE-1: printouts for the 80 mm LAN printer, as plain lines the GKB Bridge turns into ESC/POS.
// 48 characters per line (font A on 80 mm paper). No logo (Kyla, Dec 6). The receipt keeps the existing
// "Order Summary — NOT AN OFFICIAL RECEIPT" format of the on-screen version (Billing.tsx → OrderSummary).

export type PLine = { t: string; a?: 'l' | 'c' | 'r'; b?: boolean; h?: boolean }
export type Payload = { width: number; lines: PLine[] }

export const WIDTH = 48
const money = (v: unknown) => Number(v ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const stamp = (iso: string) => new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })

/** Left text and right text on one line; the left side wraps if it doesn't fit. */
export function lr(left: string, right: string, w = WIDTH, b = false): PLine[] {
  const room = w - right.length - 1
  if (left.length <= room) return [{ t: left + ' '.repeat(w - left.length - right.length) + right, b }]
  const words = left.split(' '), out: PLine[] = []
  let cur = ''
  for (const word of words) {
    if ((cur + ' ' + word).trim().length > w) { out.push({ t: cur.trim(), b }); cur = word } else cur = (cur + ' ' + word).trim()
  }
  if (cur.length > room) { out.push({ t: cur, b }); cur = '' }
  out.push({ t: cur + ' '.repeat(Math.max(1, w - cur.length - right.length)) + right, b })
  return out
}
const dash: PLine = { t: '-'.repeat(WIDTH) }
const c = (t: string, b = false, h = false): PLine => ({ t, a: 'c', b, h })
/** Centered text wrapped at word boundaries. */
function wrapC(text: string, w = WIDTH): PLine[] {
  const out: PLine[] = []
  let cur = ''
  for (const word of text.split(' ')) {
    if (cur && (cur + ' ' + word).length > w) { out.push(c(cur)); cur = word } else cur = cur ? cur + ' ' + word : word
  }
  if (cur) out.push(c(cur))
  return out
}
/** RCPT-2: Taft's footer wording (Kyla, Dec 12). */
export const RECEIPT_FOOTER = 'This serves as your order slip only. Use for internal control and inventory purposes. Please ask for Official Receipt! Thank you!'

/** The customer's receipt, from get_invoice. */
export function receiptPayload(d: any, reprint: boolean): Payload {
  const lines = (d.lines ?? []).filter((l: any) => l.status === 'active')
  const gross = lines.reduce((a: number, l: any) => a + Number(l.gross_amount), 0)
  const disc = lines.reduce((a: number, l: any) => a + Number(l.discount_amount), 0)
  const branch = String(d.branch?.name ?? '').replace(/^Golden (Korean BBQ|Baboy) — /, '').toUpperCase()
  const out: PLine[] = []
  if (reprint) out.push(c('*** REPRINT ***', true))
  if (d.invoice?.status === 'voided') out.push(c(`*** VOID *** ${d.invoice.void_reason ?? ''}`, true))
  out.push(c(`GOLDEN KOREAN BBQ${branch ? ' - ' + branch : ''}`, true, true))
  out.push(c(`Unli Korean Grill${d.branch_phone ? ' - ' + d.branch_phone : ''}`))
  out.push(dash, c('ORDER SUMMARY', true), c('*** NOT AN OFFICIAL RECEIPT ***', true), dash)
  out.push(...lr(`Bill #: ${d.bill_no}`, `Table: ${d.table_label}`))
  out.push(...lr(stamp(d.invoice.issued_at), `Pax: ${d.pax}`))
  out.push(...lr(`Server: ${d.server ?? '-'}`, `Cashier: ${d.cashier ?? '-'}`))
  out.push(dash)
  for (const l of lines) {
    const name = `${l.name}${l.choice_name ? ` (${l.choice_name})` : ''} x${Number(l.qty)}${Number(l.qty) > 1 ? ` @${money(l.unit_price)}` : ''}`
    out.push(...lr(name, money(l.gross_amount)))
  }
  out.push(dash, ...lr('Subtotal', money(gross)))
  for (const l of lines.filter((x: any) => Number(x.discount_amount) > 0)) out.push(...lr(`${l.discount_name} (${Number(l.qty)} pax)`, '-' + money(l.discount_amount)))
  out.push(...lr('TOTAL', 'P ' + money(Number(d.invoice.total) || gross - disc), WIDTH, true))
  // RCPT-VAT-1: the VAT that is already inside the total
  if (d.invoice?.vatable_sales != null) out.push(...lr('  VATable sales', money(d.invoice.vatable_sales)), ...lr('  VAT 12% (included)', money(d.invoice.vat_amount)),
    ...lr('  VAT-exempt sales', money(d.invoice.vat_exempt_sales)))
  for (const p of d.payments ?? []) out.push(...lr(`${String(p.method).toUpperCase()}${p.reference_no ? ' ' + p.reference_no : ''}`, money(p.tendered ?? p.amount)))
  for (const p of (d.payments ?? []).filter((x: any) => Number(x.change) > 0)) out.push(...lr('Change', money(p.change)))
  out.push(dash, ...wrapC(RECEIPT_FOOTER), c('*** NOT AN OFFICIAL RECEIPT ***', true))
  return { width: WIDTH, lines: out }
}

/** BILL-SLIP-1: the bill handed to the table before bill-out (from the open session). Not a receipt. */
export const BILL_FOOTER = 'Senior/PWD and other discounts are applied when you pay. Please ask for your Official Receipt. Thank you!'
export function billPayload(s: any, branchName: string, at: Date = new Date()): Payload {
  const lines = (s.lines ?? []).filter((l: any) => l.status === 'active')
  const gross = lines.reduce((a: number, l: any) => a + Number(l.gross_amount), 0)
  const net = lines.reduce((a: number, l: any) => a + Number(l.net_amount), 0)
  const branch = String(branchName ?? '').replace(/^Golden (Korean BBQ|Baboy) — /, '').toUpperCase()
  const table = /^Take-out/.test(s.table_label ?? '') ? s.table_label : `Table ${s.table_label}${s.check_label ? ' · ' + s.check_label : ''}`
  const out: PLine[] = []
  out.push(c(`GOLDEN KOREAN BBQ${branch ? ' - ' + branch : ''}`, true, true))
  out.push(dash, c('BILL', true, true), c('*** NOT AN OFFICIAL RECEIPT ***', true), dash)
  out.push(...lr(table, `Pax: ${s.pax_total ?? '-'}`))
  out.push(...lr(stamp(at.toISOString()), ''))
  out.push(dash)
  for (const l of lines) {
    const name = `${l.name}${l.choice_name ? ` (${l.choice_name})` : ''} x${Number(l.qty)}${Number(l.qty) > 1 ? ` @${money(l.unit_price)}` : ''}`
    out.push(...lr(name, money(l.gross_amount)))
  }
  out.push(dash, ...lr('Subtotal', money(gross)))
  for (const l of lines.filter((x: any) => Number(x.discount_amount) > 0)) out.push(...lr(`${l.discount_name ?? 'Discount'} (${Number(l.qty)})`, '-' + money(l.discount_amount)))
  out.push(...lr('TOTAL TO PAY', 'P ' + money(net), WIDTH, true))
  out.push(dash, ...wrapC(BILL_FOOTER), c('*** NOT AN OFFICIAL RECEIPT ***', true))
  return { width: WIDTH, lines: out }
}

/** DAYSUM-1: the day's sales summary (get_day_endorsement) for the receipt printer: items sold, then payments. */
export function daySummaryPayload(d: any, date: string, branchName: string, at: Date = new Date()): Payload {
  const branch = String(branchName ?? '').replace(/^Golden (Korean BBQ|Baboy) — /, '').toUpperCase()
  const rows: any[] = d.rows ?? [], shifts: any[] = d.shifts ?? []
  const qtyOf = (r: any) => Number(r.cash_qty ?? 0) + Number(r.online_qty ?? 0) + Number(r.split_qty ?? 0)
  const amtOf = (r: any) => Number(r.cash_amount ?? 0) + Number(r.online_amount ?? 0) + Number(r.split_amount ?? 0)
  const out: PLine[] = [c(`GOLDEN KOREAN BBQ${branch ? ' - ' + branch : ''}`, true, true), c('DAILY SALES SUMMARY', true, true), c(date), dash]
  out.push(...lr('Item', 'Qty      Amount', WIDTH, true))
  let q = 0, a = 0
  for (const r of rows) {
    const qty = qtyOf(r), amt = amtOf(r); q += qty; a += amt
    out.push(...lr(String(r.label), `${String(qty).padStart(3)} ${money(amt).padStart(11)}`))
  }
  if (!rows.length) out.push(c('No sales.'))
  out.push(dash, ...lr('TOTAL', `${String(q).padStart(3)} ${money(a).padStart(11)}`, WIDTH, true), dash)
  const M: Record<string, string> = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', card: 'Card', bank: 'Bank transfer' }
  const by: Record<string, number> = {}
  for (const s of shifts) for (const [k, v] of Object.entries(s.by_method ?? {})) by[k] = (by[k] ?? 0) + Number(v ?? 0)
  out.push(c('Payments', true))
  for (const k of Object.keys(M)) if (k === 'cash' || k === 'gcash' || k === 'maya' || by[k]) out.push(...lr(M[k], money(by[k] ?? 0)))
  out.push(dash, ...lr(`Shifts: ${shifts.length}${shifts.some((s) => !s.closed_at) ? ' (one still open)' : ''}`, ''), ...lr('Printed', stamp(at.toISOString())))
  return { width: WIDTH, lines: out }
}

/** Shift report (get_shift_report) in Taft's layout. */
export function shiftReportPayload(d: any): Payload {
  const M: Record<string, string> = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', card: 'Card', bank: 'Bank transfer' }
  const out: PLine[] = [c('Shift report', true, true), { t: `Shift number: ${d.shift_number}` }, { t: `Store: ${d.store}` }, { t: `POS: ${d.pos}` }, dash]
  if (Array.isArray(d.shifts)) {
    // DAYREP-1: the whole business day, every cashier shift listed
    out.push({ t: `Date: ${d.business_date}` })
    for (const x of d.shifts) out.push(...lr(`${x.opened_by ?? ''} ${stamp(x.opened_at).replace(/^.*, /, '')}-${x.closed_at ? stamp(x.closed_at).replace(/^.*, /, '') : 'open'}`, money(x.net_sales)))
  } else {
    out.push({ t: 'Shift opened:' }, ...lr(d.opened_by ?? '', stamp(d.opened_at)))
    if (d.closed_at) out.push({ t: 'Shift closed:' }, ...lr(d.closed_by ?? '', stamp(d.closed_at)))
  }
  const cd = d.cash_drawer ?? {}
  out.push(dash, c('Cash drawer', true), ...lr('Starting cash', money(cd.starting_cash)), ...lr('Cash payments', money(cd.cash_payments)),
    ...lr('Cash refunds', money(cd.cash_refunds)), ...lr('Paid in', money(cd.paid_in)), ...lr('Paid out', money(cd.paid_out)),
    ...(Number(cd.expenses_from_drawer) > 0 ? lr('Expenses from drawer', money(cd.expenses_from_drawer)) : []),
    ...lr('Expected cash amount', money(cd.expected_cash)))
  if (cd.actual_cash != null) out.push(...lr('Actual cash amount', money(cd.actual_cash)), ...lr('Difference', money(cd.difference), WIDTH, true))
  const ss = d.sales_summary ?? {}
  out.push(dash, c('Sales summary', true), ...lr('Gross sales', money(ss.gross_sales), WIDTH, true), ...lr('Refunds', money(ss.refunds)),
    ...lr('Discounts', money(ss.discounts)), ...lr('Net sales', money(ss.net_sales), WIDTH, true))
  // as on Taft's Loyverse shift report: Cash, GCash, Paymaya and Taxes always listed
  const bm = d.by_method ?? {}
  out.push(...lr('Cash', money(bm.cash ?? 0)), ...lr('GCash', money(bm.gcash ?? 0)), ...lr('Paymaya', money(bm.maya ?? 0)))
  if (Number(bm.card) > 0) out.push(...lr(M.card, money(bm.card)))
  if (Number(bm.bank) > 0) out.push(...lr(M.bank, money(bm.bank)))
  out.push(...lr('Taxes', money(ss.vat_included)))
  out.push(...lr('Bills', `${d.bills}${d.voided_bills ? ` (+${d.voided_bills} void)` : ''}`), ...lr('Reprints', String(d.reprints ?? 0)))
  if ((d.drawer_opens ?? []).length) {
    out.push(dash, c('Open drawer (no sale)', true))
    for (const x of d.drawer_opens) out.push(...lr(`${stamp(x.at)} ${x.reason}`, x.approved_by ?? ''))
  }
  out.push(dash, { t: stamp(d.printed_at), a: 'r' }, c('Internal report - not a BIR reading'))
  return { width: WIDTH, lines: out }
}

/** Handover slip: one cashier shift's count (get_cash_endorsement). */
export function endorsementPayload(d: any, denoms: number[]): Payload {
  const M: Record<string, string> = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', card: 'Card', bank: 'Bank transfer' }
  const MOVE: Record<string, string> = { cash_in: 'Cash in', cash_out: 'Cash out', expense: 'Expense' }
  const label = (k: number) => (k < 1 ? `${Math.round(k * 100)}c` : `P${k.toLocaleString('en-PH')}`)
  const out: PLine[] = [c('HANDOVER SLIP', true, true), c(d.store ?? ''), ...lr(`Date: ${d.business_date}`, `Shift ${d.shift_number}`),
    { t: `Cashier: ${d.opened_by}` }, { t: `${stamp(d.opened_at)} - ${d.closed_at ? stamp(d.closed_at) : 'open'}` }, dash,
    ...lr('Change fund', money(d.change_fund)), ...lr('Petty cash fund', money(d.petty_cash_fund)), ...lr('Starting cash in drawer', money(d.cash_drawer?.starting_cash)),
    dash, c('Sales (POS)', true)]
  for (const [m, v] of Object.entries(d.by_method ?? {})) out.push(...lr(M[m] ?? m, money(v)))
  const os = Number(d.over_short ?? 0)
  out.push(...lr('Total sales (POS)', money(d.pos_sales), WIDTH, true), ...lr('Actual cash + online', money(d.actual_cash_plus_online)),
    ...lr(os < 0 ? 'Short' : 'Over', money(Math.abs(os)), WIDTH, true), dash, c('Expenses', true))
  // EXPENSE-2: every expense (petty cash first, the rest from sales) is "less replenish"; petty cash goes back to P1,000
  const moves = d.moves ?? []
  const exp = moves.filter((m: any) => m.kind === 'expense')
  if (!exp.length) out.push({ t: 'No expenses' })
  for (const m of exp) {
    out.push(...lr(`${m.purpose}${m.approved_by ? ' (ok ' + m.approved_by + ')' : ''}`, money(m.amount)))
    if (Number(m.from_sales) > 0) out.push({ t: `  ${money(Number(m.amount) - Number(m.from_sales))} petty + ${money(m.from_sales)} sales` })
  }
  if (exp.length) out.push(...lr('Total expenses', money(d.expenses_total)))
  if (Number(d.replenish_carry) > 0) out.push(...lr('Petty cash spent last shift', money(d.replenish_carry)))
  out.push(...lr('LESS REPLENISH', money(d.replenish_petty), WIDTH, true), ...lr(`Petty cash left (from ${money(d.petty_start)})`, money(d.petty_left)),
    ...lr('Petty cash after replenish', money(1000), WIDTH, true))
  const other = moves.filter((m: any) => m.kind !== 'expense')
  if (other.length) { out.push(dash, c('Cash in / out', true)); for (const m of other) out.push(...lr(`${MOVE[m.kind] ?? m.kind}: ${m.purpose}`, money(m.amount))) }
  out.push(dash, c('Cash count', true))
  for (const k of denoms) { const q = Number(d.denominations?.[String(k)] ?? 0); if (q > 0) out.push(...lr(`${label(k)} x ${q}`, money(k * q))) }
  out.push(...lr('Total cash', money(d.counted_cash), WIDTH, true), ...lr(d.replenished_out ? 'Replenish (already out)' : 'Less: replenish petty cash', money(d.replenish_take)),
    ...lr('Ending cash (turn over)', money(d.cash_to_turn_over), WIDTH, true),
    ...(Number(d.carried_in) > 0 ? [{ t: `Includes ${money(d.carried_in)} from the shift before` }] : []), dash,
    c('Turnover - endorsed to closing shift', true), { t: `Endorsed to: ${d.endorsed_to ?? '-'}` }, ...lr('Change fund endorsed', money(d.endorsed_change_fund)), ...lr('Petty cash endorsed', money(d.endorsed_petty_cash)))
  if (d.notes) out.push({ t: `Note: ${d.notes}` })
  out.push(dash, { t: `Checked by: ${d.approved_by ? d.approved_by + ' ' + stamp(d.approved_at) : '________________'}` }, { t: '' },
    { t: 'Cashier signature: ____________' }, { t: '' }, { t: 'Received by: ____________' }, c('Internal record - not an official receipt'))
  return { width: WIDTH, lines: out }
}

export const testPayload = (branch: string): Payload => ({ width: WIDTH, lines: [c('GKB BRIDGE TEST PRINT', true, true), c(branch), dash,
  ...lr('Printed at', stamp(new Date().toISOString())), { t: 'If you can read this, the receipt printer works.' }, dash] })
