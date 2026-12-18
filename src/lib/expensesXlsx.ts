// EXPENSES-1c: the month's expenses as a clean Excel workbook — summary on top, one table with a subtotal per day and a
// month total, voided lines kept apart; a second sheet with the daily totals per category.
import { XS, type XCell, type XSheet } from './xlsxWrite'

const CATS = [['ingredients', 'Ingredients'], ['meal_allowance', 'Meal allowance'], ['lpg', 'LPG'], ['supplies', 'Supplies'], ['other', 'Etc']] as const
const PAY: Record<string, string> = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', bank: 'Bank', card: 'Card', other: 'Other', unknown: 'Not stated' }
const N = (v: unknown) => Math.round((Number(v ?? 0) || 0) * 100) / 100
const day = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', ...o })
const c = (v: string | number | null | undefined, s: number): XCell => ({ v: v ?? null, s })

export function expensesWorkbook(all: any[], o: { monthName: string; branch: string; preparedBy: string; preparedAt: Date }): XSheet[] {
  const live = all.filter((x) => !x.voided_at).sort((a, b) => String(a.business_date).localeCompare(String(b.business_date)))
  const voided = all.filter((x) => x.voided_at)
  const sumCat = (list: any[], k: string) => N(list.filter((x) => x.category === k).reduce((a, x) => a + N(x.amount), 0))
  const total = N(live.reduce((a, x) => a + N(x.amount), 0))
  const pays = Object.keys(PAY).map((k) => [PAY[k], N(live.filter((x) => (x.pay_method ?? 'unknown') === k).reduce((a, x) => a + N(x.amount), 0))] as const).filter(([, v]) => v > 0)
  const line = (x: any, txt: number, money: number): XCell[] => [
    c(day(String(x.business_date).slice(0, 10), { month: 'short', day: 'numeric' }), txt), c(x.particulars || '—', txt), c(x.place, txt), c(x.voucher_no, txt), c(PAY[x.pay_method] ?? x.pay_method, txt),
    ...CATS.map(([k]) => (x.category === k ? c(N(x.amount), money) : c(null, money))), c(N(x.amount), money),
    x.vat != null ? c(N(x.vat), money) : c(null, money), c(x.or_no, txt), c(x.invoice_no, txt), c(x.voided_at ? `VOID: ${x.void_reason ?? ''}` : x.note, txt)]
  const head = ['Date', 'Particulars', 'Where / supplier', 'Voucher #', 'Paid by', ...CATS.map(([, l]) => l), 'Total', 'VAT', 'OR #', 'Sales invoice', 'Note']
  const money = new Set([5, 6, 7, 8, 9, 10, 11])
  const rows: XCell[][] = [
    [c(`${o.branch} · Expenses · ${o.monthName}`, XS.title)],
    [c(`Prepared ${o.preparedAt.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })} by ${o.preparedBy} · ${live.length} expense${live.length === 1 ? '' : 's'}${voided.length ? ` · ${voided.length} voided (listed at the end)` : ''}`, XS.subtitle)],
    [],
    [c('Summary', XS.section)],
    [null, c('Month total', XS.totalLabel), c(total, XS.totalMoney)],
    ...CATS.map(([k, l]) => [null, c(l, XS.text), c(sumCat(live, k), XS.money)]),
    ...pays.map(([l, v]) => [null, c(l === 'Not stated' ? 'Payment not stated' : `Paid by ${l}`, XS.text), c(v, XS.money)]),
    [],
    head.map((h, i) => c(h, money.has(i) ? XS.headerRight : XS.header)),
  ]
  const headerRow = rows.length
  const merges = ['A1:O1', 'A2:O2']
  const days = [...new Set(live.map((x) => String(x.business_date).slice(0, 10)))]
  for (const d of days) {
    const list = live.filter((x) => String(x.business_date).slice(0, 10) === d)
    for (const x of list) rows.push(line(x, XS.text, XS.money))
    merges.push(`A${rows.length + 1}:E${rows.length + 1}`)
    rows.push([c(`${day(d, { weekday: 'short', month: 'long', day: 'numeric' })} — total (${list.length} item${list.length === 1 ? '' : 's'})`, XS.dayLabel), c(null, XS.dayLabel), c(null, XS.dayLabel), c(null, XS.dayLabel), c(null, XS.dayLabel),
      ...CATS.map(([k]) => c(sumCat(list, k) || null, XS.dayMoney)), c(N(list.reduce((a, x) => a + N(x.amount), 0)), XS.dayMoney),
      c(null, XS.dayLabel), c(null, XS.dayLabel), c(null, XS.dayLabel), c(null, XS.dayLabel)])
  }
  merges.push(`A${rows.length + 1}:E${rows.length + 1}`)
  rows.push([c(`${o.monthName} total (${live.length} expense${live.length === 1 ? '' : 's'})`, XS.totalLabel), c(null, XS.totalLabel), c(null, XS.totalLabel), c(null, XS.totalLabel), c(null, XS.totalLabel),
    ...CATS.map(([k]) => c(sumCat(live, k), XS.totalMoney)), c(total, XS.totalMoney), c(null, XS.totalLabel), c(null, XS.totalLabel), c(null, XS.totalLabel), c(null, XS.totalLabel)])
  if (voided.length) {
    rows.push([], [c('Voided (not counted above)', XS.section)], head.map((h, i) => c(h, money.has(i) ? XS.headerRight : XS.header)))
    for (const x of voided) rows.push(line(x, XS.voidText, XS.voidMoney))
  }
  const main: XSheet = { name: `Expenses ${o.monthName}`, rows, freezeRow: headerRow, merges,
    widths: [10, 34, 26, 11, 11, 14, 15, 11, 13, 13, 14, 11, 14, 18, 28] }
  // daily totals per category
  const byDay: XCell[][] = [
    [c(`${o.branch} · Expenses by day · ${o.monthName}`, XS.title)], [],
    ['Date', ...CATS.map(([, l]) => l), 'Total', 'Expenses'].map((h, i) => c(h, i === 0 ? XS.header : XS.headerRight)),
    ...days.map((d) => { const list = live.filter((x) => String(x.business_date).slice(0, 10) === d)
      return [c(day(d, { weekday: 'short', month: 'short', day: 'numeric' }), XS.text), ...CATS.map(([k]) => c(sumCat(list, k) || null, XS.money)), c(N(list.reduce((a, x) => a + N(x.amount), 0)), XS.money), c(list.length, XS.text)] }),
    [c('Total', XS.totalLabel), ...CATS.map(([k]) => c(sumCat(live, k), XS.totalMoney)), c(total, XS.totalMoney), c(live.length, XS.totalLabel)],
  ]
  return [main, { name: 'By day', rows: byDay, freezeRow: 3, merges: ['A1:H1'], widths: [16, 14, 15, 12, 13, 13, 15, 10] }]
}
