// R-EXPORT: owner-friendly CSV and A4 PDF downloads for the reports page.
// A report is turned into a ReportDoc (plain-English sections, columns with units, totals),
// which is then written either as a CSV (Excel-ready) or as a branded PDF made on the device.

export type Kind = 'text' | 'int' | 'num' | 'peso' | 'pct' | 'hours'
export type Col = { key: string; label: string; kind?: Kind; total?: boolean }
export type Row = Record<string, unknown>
export type Section = { title: string; cols: Col[]; rows: Row[]; totalLabel?: string; note?: string; empty?: string; highlight?: (r: Row) => boolean; newPage?: boolean }
export type Summary = { label: string; value: string }
export type ReportDoc = {
  id: string; title: string; subtitle: string; branch: string; from: string; to: string; preparedBy: string; preparedAt: Date
  summary: Summary[]; sections: Section[]; notes: string[]; signatures?: string[]; landscape?: boolean
}
export type Ctx = { branch: string; from: string; to: string; preparedBy: string; preparedAt?: Date }

const n = (v: unknown) => (v == null || v === '' ? null : Number(v))
const round = (v: number | null, d = 2) => (v == null || !isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d)
const php = (v: number | null) => (v == null ? '—' : '₱' + v.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const num = (v: number | null, d = 2) => (v == null ? '—' : v.toLocaleString('en-PH', { maximumFractionDigits: d }))
const longDate = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' })
const shortDate = (iso: string) => new Date(String(iso).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' })
const title = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
export const period = (from: string, to: string) => (from === to ? longDate(from) : `${longDate(from)} – ${longDate(to)}`)

/** Base units g/ml become kg/L so the owner reads 12.5 kg, not 12500. */
function bigUnit(base: string): { unit: string; div: number } {
  if (base === 'g') return { unit: 'kg', div: 1000 }
  if (base === 'ml') return { unit: 'L', div: 1000 }
  return { unit: base === 'pc' ? 'pcs' : base, div: 1 }
}
const inUnit = (v: unknown, div: number) => round(n(v) == null ? null : (n(v) as number) / div, 3)

/** Peso columns the server left out on every row (costs hidden from this role) are dropped. */
function present(cols: Col[], rows: Row[]) {
  return rows.length === 0 ? cols : cols.filter((c) => c.kind !== 'peso' || rows.some((r) => r[c.key] !== undefined))
}

export function totals(s: Section): Row | null {
  if (!s.totalLabel || !s.rows.length) return null
  const t: Row = {}
  s.cols.forEach((c, i) => {
    if (i === 0) t[c.key] = s.totalLabel
    else t[c.key] = c.total ? round(s.rows.reduce((a, r) => a + (n(r[c.key]) ?? 0), 0), 3) : ''
  })
  return t
}

// ───────── report → document ─────────
function salesSummary(d: any): Omit<ReportDoc, keyof Ctx | 'id' | 'title' | 'preparedAt'> {
  const days: Row[] = (d.days ?? []).map((x: any) => ({ date: x.business_date, day: shortDate(x.business_date), tables: n(x.sessions), guests: n(x.pax), gross: n(x.gross), discounts: n(x.discounts), net: n(x.net), vat: n(x.vat) }))
  const sum = (k: string) => days.reduce((a, r) => a + (n(r[k]) ?? 0), 0)
  const payTotal = Object.values(d.payments ?? {}).reduce((a: number, v) => a + Number(v), 0)
  const payments: Row[] = Object.entries(d.payments ?? {}).sort((a, b) => Number(b[1]) - Number(a[1]))
    .map(([m, v]) => ({ method: title(m), amount: n(v), share: payTotal ? round((Number(v) / payTotal) * 100, 1) : null }))
  const guests: Row[] = Object.entries(d.pax_by_type ?? {}).sort((a, b) => Number(b[1]) - Number(a[1])).map(([t, v]) => ({ type: t, guests: n(v) }))
  const items: Row[] = (d.items ?? []).map((x: any) => ({ type: title(x.item_type ?? ''), name: x.name, qty: n(x.qty), net: n(x.net) }))
  const inv = d.invoice_range ?? {}
  const tables = sum('tables'), pax = sum('guests'), net = sum('net')
  return {
    subtitle: 'Sales from issued receipts, by business day',
    summary: [
      { label: 'Net sales', value: php(net) }, { label: 'Gross sales', value: php(sum('gross')) },
      { label: 'Discounts', value: php(sum('discounts')) }, { label: 'VAT', value: php(sum('vat')) },
      { label: 'Guests', value: num(pax, 0) }, { label: 'Tables served', value: num(tables, 0) },
      ...(d.by_channel?.take_out ? [{ label: 'Take-out', value: `${num(n(d.by_channel.take_out.bills), 0)} orders · ${php(n(d.by_channel.take_out.net) ?? 0)}` }] : []),
      { label: 'Average per guest', value: pax ? php(net / pax) : '—' },
      ...(inv.first ? [{ label: 'Receipt numbers', value: `${inv.first} – ${inv.last}` }] : []),
      { label: 'Voided receipts', value: num(n(d.voids), 0) },
      { label: 'Refill rounds', value: num(n(d.refills?.rounds), 0) }, { label: 'Refill plates', value: num(n(d.refills?.plates), 0) },
    ],
    sections: [
      { title: 'Sales by day', rows: days, totalLabel: 'TOTAL', empty: 'No closed tables in this period.',
        cols: [{ key: 'day', label: 'Date' }, { key: 'tables', label: 'Tables', kind: 'int', total: true }, { key: 'guests', label: 'Guests', kind: 'int', total: true },
          { key: 'gross', label: 'Gross (₱)', kind: 'peso', total: true }, { key: 'discounts', label: 'Discounts (₱)', kind: 'peso', total: true },
          { key: 'net', label: 'Net (₱)', kind: 'peso', total: true }, { key: 'vat', label: 'VAT (₱)', kind: 'peso', total: true }] },
      { title: 'Payments by method', rows: payments, totalLabel: 'TOTAL',
        cols: [{ key: 'method', label: 'Method' }, { key: 'amount', label: 'Amount (₱)', kind: 'peso', total: true }, { key: 'share', label: 'Share (%)', kind: 'pct' }] },
      { title: 'Guests by type', rows: guests, totalLabel: 'TOTAL', cols: [{ key: 'type', label: 'Guest type' }, { key: 'guests', label: 'Guests', kind: 'int', total: true }] },
      { title: 'Items sold', rows: items, totalLabel: 'TOTAL',
        cols: [{ key: 'type', label: 'Type' }, { key: 'name', label: 'Item' }, { key: 'qty', label: 'Qty sold', kind: 'int', total: true }, { key: 'net', label: 'Net (₱)', kind: 'peso', total: true }] },
    ],
    notes: ['Net = what guests paid after discounts. Gross = before discounts. VAT is included in Net.'],
  }
}

function avgCost(d: any) {
  const rows: Row[] = (Array.isArray(d) ? d : []).map((x: any) => {
    const f = n(x.count_unit_factor) || 1
    const trend: { price: number }[] = x.trend ?? []
    const first = trend.length ? n(trend[0].price) : null, last = trend.length ? n(trend[trend.length - 1].price) : null
    return {
      item: x.name, supplier: x.supplier, unit: x.count_unit ?? '', deliveries: n(x.deliveries), bought: round((n(x.qty) ?? 0) / f, 3),
      spent: n(x.spent), weighted: n(x.weighted_avg_per_count_unit), simple: n(x.simple_avg_per_count_unit),
      low: n(x.min_price), high: n(x.max_price), first, last,
      change: first && last != null ? round(((last - first) / first) * 100, 1) : null,
    }
  })
  const spent = rows.reduce((a, r) => a + (n(r.spent) ?? 0), 0)
  const up = rows.filter((r) => (n(r.change) ?? 0) > 0).length
  return {
    subtitle: 'Purchase prices from deliveries received, per counting unit',
    summary: [{ label: 'Total spent', value: php(spent) }, { label: 'Items bought', value: num(new Set(rows.map((r) => r.item)).size, 0) },
      { label: 'Suppliers', value: num(new Set(rows.map((r) => r.supplier)).size, 0) }, { label: 'Prices that went up', value: num(up, 0) }],
    sections: [{ title: 'Average cost by item and supplier', rows, totalLabel: 'TOTAL', empty: 'No deliveries received in this period.',
      highlight: (r: Row) => (n(r.change) ?? 0) >= 10,
      cols: [{ key: 'item', label: 'Item' }, { key: 'supplier', label: 'Supplier' }, { key: 'unit', label: 'Per' },
        { key: 'deliveries', label: 'Deliveries', kind: 'int', total: true }, { key: 'bought', label: 'Qty bought', kind: 'num' },
        { key: 'spent', label: 'Spent (₱)', kind: 'peso', total: true }, { key: 'weighted', label: 'Weighted avg (₱)', kind: 'peso' },
        { key: 'simple', label: 'Simple avg (₱)', kind: 'peso' }, { key: 'low', label: 'Lowest (₱)', kind: 'peso' }, { key: 'high', label: 'Highest (₱)', kind: 'peso' },
        { key: 'first', label: 'First price (₱)', kind: 'peso' }, { key: 'last', label: 'Latest price (₱)', kind: 'peso' }, { key: 'change', label: 'Change (%)', kind: 'pct' }] }],
    notes: ['Weighted average = total spent ÷ total quantity. This is the cost the system uses for food costing.',
      'Simple average = plain average of each delivery price. Highlighted rows went up 10% or more in this period.'],
    landscape: true,
  }
}

function usage(d: any) {
  const rows: Row[] = (Array.isArray(d) ? d : []).map((x: any) => {
    const { unit, div } = bigUnit(x.base_unit)
    const r: Row = { week: shortDate(x.week), item: x.name, unit }
    for (const k of ['stock_in', 'production_in', 'production_out', 'waste', 'theoretical', 'actual', 'gap']) r[k] = inUnit(x[k], div)
    r.gap_value = x.gap_value === undefined ? undefined : n(x.gap_value)
    const t = n(r.theoretical)
    r.gap_pct = t && n(r.gap) != null ? round(((n(r.gap) as number) / t) * 100, 1) : null
    return r
  })
  const gapValue = rows.reduce((a, r) => a + (n(r.gap_value) ?? 0), 0)
  return {
    subtitle: 'What the POS says was used vs what the counts show, by week',
    summary: [{ label: 'Items tracked', value: num(new Set(rows.map((r) => r.item)).size, 0) }, { label: 'Weeks', value: num(new Set(rows.map((r) => r.week)).size, 0) },
      { label: 'Count gap value', value: php(gapValue) }, { label: 'Items with a gap over 5%', value: num(rows.filter((r) => Math.abs(n(r.gap_pct) ?? 0) > 5).length, 0) }],
    sections: [{ title: 'Usage by week', rows, totalLabel: 'TOTAL', empty: 'No stock movements in this period.',
      highlight: (r: Row) => Math.abs(n(r.gap_pct) ?? 0) > 5,
      cols: [{ key: 'week', label: 'Week of' }, { key: 'item', label: 'Item' }, { key: 'unit', label: 'Unit' },
        { key: 'stock_in', label: 'Stock in', kind: 'num' }, { key: 'production_in', label: 'Prep made', kind: 'num' }, { key: 'production_out', label: 'Used in prep', kind: 'num' },
        { key: 'waste', label: 'Waste', kind: 'num' }, { key: 'theoretical', label: 'Should have used (POS)', kind: 'num' }, { key: 'actual', label: 'Actually used', kind: 'num' },
        { key: 'gap', label: 'Gap', kind: 'num' }, { key: 'gap_pct', label: 'Gap (%)', kind: 'pct' }, { key: 'gap_value', label: 'Gap value (₱)', kind: 'peso', total: true }] }],
    notes: ['Grams are shown in kg and millilitres in L.', 'Gap = stock that went missing (or was found) at the counts. Highlighted rows have a gap over 5% of what the POS expected.'],
    landscape: true,
  }
}

function attendance(d: any) {
  const rows: Row[] = (Array.isArray(d) ? d : []).map((x: any) => ({
    staff: x.staff, role: title(x.role ?? ''), shifts: n(x.shifts), scheduled: n(x.scheduled_hours), worked: n(x.worked_hours),
    diff: round((n(x.worked_hours) ?? 0) - (n(x.scheduled_hours) ?? 0)), late: n(x.times_late), late_min: n(x.late_minutes), fixes: n(x.manager_corrections),
  }))
  const s = (k: string) => rows.reduce((a, r) => a + (n(r[k]) ?? 0), 0)
  return {
    subtitle: 'Hours from the time clock, for payroll',
    summary: [{ label: 'Staff', value: num(rows.length, 0) }, { label: 'Hours worked', value: num(s('worked')) },
      { label: 'Hours scheduled', value: num(s('scheduled')) }, { label: 'Late arrivals', value: num(s('late'), 0) }],
    sections: [{ title: 'Hours by staff member', rows, totalLabel: 'TOTAL', empty: 'No staff for this branch.',
      highlight: (r: Row) => (n(r.fixes) ?? 0) > 0,
      cols: [{ key: 'staff', label: 'Staff' }, { key: 'role', label: 'Role' }, { key: 'shifts', label: 'Shifts', kind: 'int', total: true },
        { key: 'scheduled', label: 'Scheduled (hrs)', kind: 'hours', total: true }, { key: 'worked', label: 'Worked (hrs)', kind: 'hours', total: true },
        { key: 'diff', label: 'Over / under (hrs)', kind: 'hours', total: true }, { key: 'late', label: 'Times late', kind: 'int', total: true },
        { key: 'late_min', label: 'Late (min)', kind: 'int', total: true }, { key: 'fixes', label: 'Manager corrections', kind: 'int', total: true }] }],
    notes: ['Worked hours exclude breaks. Highlighted rows have time entries a manager added or corrected — please check them before payroll.'],
    signatures: ['Prepared by', 'Checked by', 'Approved by'],
  }
}

// ATT-PAY-1b: hours for the pay period in Zion's columns (decimal hours, as on her sheet)
function payrollHours(d: any) {
  const h = (m: unknown) => (m == null ? null : round(Number(m) / 60, 2))
  const rows: Row[] = (d.rows ?? []).map((x: any) => ({
    staff: x.staff, role: title(x.role ?? ''), days: n(x.days), worked: h(x.worked_minutes), late: h(x.late_minutes), under: h(x.undertime_minutes),
    ot: h(x.ot_minutes), pending: h(x.ot_pending_minutes), nd: h(x.night_minutes),
    sp_days: n(x.special_days), sp_ot: h(x.special_ot_minutes), sp_nd: h(x.special_night_minutes),
    rg_days: n(x.regular_days), rg_ot: h(x.regular_ot_minutes), rg_nd: h(x.regular_night_minutes),
  }))
  const t = (k: string) => rows.reduce((a, r) => a + (n(r[k]) ?? 0), 0)
  const hm = (m: unknown) => (m == null ? '' : `${Math.floor(Number(m) / 60)}:${String(Number(m) % 60).padStart(2, '0')}`)
  const days: Row[] = (d.days ?? []).map((x: any) => ({
    date: shortDate(x.date), staff: x.staff, holiday: x.holiday ? title(x.holiday) : '', in: x.first_in ? time(x.first_in) : '', out: x.last_out ? time(x.last_out) : (x.open ? 'working' : ''),
    worked: hm(x.worked), late: n(x.late), under: n(x.undertime), ot: n(x.ot), ot_ok: n(x.ot_approved), nd: n(x.night),
  }))
  return {
    subtitle: 'Payroll hours from the time clock — hours only, rates are applied in payroll',
    summary: [{ label: 'Staff', value: num(rows.length, 0) }, { label: 'Days worked', value: num(t('days'), 0) }, { label: 'Hours worked', value: num(t('worked')) },
      { label: 'Approved OT (hrs)', value: num(t('ot')) }, { label: 'OT still to approve (hrs)', value: num(t('pending')) },
      { label: 'Night diff. (hrs)', value: num(t('nd')) }, { label: 'Late (hrs)', value: num(t('late')) }, { label: 'Undertime (hrs)', value: num(t('under')) },
      ...((d.holidays ?? []).length ? [{ label: 'Holidays in period', value: (d.holidays as any[]).map((x) => `${shortDate(x.date)} ${x.kind}`).join(', ') }] : [])],
    sections: [
      { title: 'Per staff member (hours as decimals, e.g. 1.25 = 1 h 15 min)', rows, totalLabel: 'TOTAL', empty: 'No time-ins in this period.',
        highlight: (r: Row) => (n(r.pending) ?? 0) > 0,
        cols: [{ key: 'staff', label: 'Staff' }, { key: 'days', label: 'Days', kind: 'int', total: true }, { key: 'worked', label: 'Worked', kind: 'hours', total: true },
          { key: 'late', label: 'Late', kind: 'hours', total: true }, { key: 'under', label: 'Undertime', kind: 'hours', total: true },
          { key: 'ot', label: 'OT (approved)', kind: 'hours', total: true }, { key: 'pending', label: 'OT to approve', kind: 'hours', total: true },
          { key: 'nd', label: 'Night diff.', kind: 'hours', total: true },
          { key: 'sp_days', label: 'Special hol. days', kind: 'int', total: true }, { key: 'sp_ot', label: 'Special hol. OT', kind: 'hours', total: true },
          { key: 'rg_days', label: 'Regular hol. days', kind: 'int', total: true }, { key: 'rg_ot', label: 'Regular hol. OT', kind: 'hours', total: true }] },
      { title: 'Day by day', rows: days, empty: 'No time-ins in this period.',
        cols: [{ key: 'date', label: 'Date' }, { key: 'staff', label: 'Staff' }, { key: 'holiday', label: 'Holiday' }, { key: 'in', label: 'In' }, { key: 'out', label: 'Out' },
          { key: 'worked', label: 'Worked (h:mm)' }, { key: 'late', label: 'Late (min)', kind: 'int' }, { key: 'under', label: 'Under (min)', kind: 'int' },
          { key: 'ot', label: 'OT (min)', kind: 'int' }, { key: 'ot_ok', label: 'OT approved (min)', kind: 'int' }, { key: 'nd', label: 'Night (min)', kind: 'int' }] },
    ],
    notes: ['Overtime counts in full 30-minute blocks (after the shift end + unused break) and only once approved on the Day sheet; highlighted rows still have OT to approve.',
      'Night differential = minutes worked 10 PM–6 AM. Breaks are unpaid; no grace period for late.',
      'Holiday days and OT are also included in the totals; apply the holiday rates (special 130% / OT 169%, regular 200% / OT 260%) in payroll.'],
    signatures: ['Prepared by', 'Checked by', 'Approved by'],
  }
}

function waste(d: any) {
  const logged: Row[] = (d.logged ?? []).map((x: any) => { const { unit, div } = bigUnit(x.base_unit); return { date: shortDate(x.business_date), item: x.name, qty: inUnit(x.qty, div), unit, reason: title(x.reason ?? ''), note: x.note ?? '', by: x.by ?? '', value: x.value === undefined ? undefined : n(x.value) } })
  const trim: Row[] = (d.prep_trim ?? []).map((x: any) => ({ date: shortDate(x.business_date), item: x.name, input: inUnit(x.input, 1000), output: inUnit(x.output, 1000), trim: inUnit(x.trim, 1000) }))
  const value = logged.reduce((a, r) => a + (n(r.value) ?? 0), 0)
  return {
    subtitle: 'Stock thrown away, and trim lost during prep',
    summary: [{ label: 'Waste entries', value: num(logged.length, 0) }, { label: 'Waste value', value: php(value) }, { label: 'Prep runs with trim', value: num(trim.length, 0) }],
    sections: [
      { title: 'Waste logged', rows: logged, totalLabel: 'TOTAL', empty: 'No waste logged in this period.',
        cols: [{ key: 'date', label: 'Date' }, { key: 'item', label: 'Item' }, { key: 'qty', label: 'Qty', kind: 'num' }, { key: 'unit', label: 'Unit' },
          { key: 'reason', label: 'Reason' }, { key: 'note', label: 'Note' }, { key: 'by', label: 'Logged by' }, { key: 'value', label: 'Value (₱)', kind: 'peso', total: true }] },
      { title: 'Prep trim (kg)', rows: trim, totalLabel: 'TOTAL', empty: 'No prep trim in this period.',
        cols: [{ key: 'date', label: 'Date' }, { key: 'item', label: 'Prepared item' }, { key: 'input', label: 'Raw used (kg)', kind: 'num', total: true },
          { key: 'output', label: 'Made (kg)', kind: 'num', total: true }, { key: 'trim', label: 'Trim (kg)', kind: 'num', total: true }] },
    ],
    notes: ['Prep trim assumes grams; items counted in pieces show the same number as pieces.'],
  }
}

function variance(d: any) {
  const lines: Row[] = (d.lines ?? []).map((x: any) => { const { unit, div } = bigUnit(x.base_unit); return { date: shortDate(x.business_date), count: title(x.count_type ?? ''), item: x.name, unit,
    expected: inUnit(x.expected, div), counted: inUnit(x.counted, div), variance: inUnit(x.variance, div), pct: n(x.variance_pct), value: n(x.value), reason: x.reason ?? (x.flagged ? 'Needs reason' : '') } })
  const repeat: Row[] = (d.repeat_offenders ?? []).map((x: any) => ({ item: x.name, times: n(x.times), value: n(x.value) }))
  return {
    subtitle: 'Differences between expected and counted stock',
    summary: [{ label: 'Lines with a difference', value: num(lines.length, 0) }, { label: 'Net variance value', value: php(lines.reduce((a, r) => a + (n(r.value) ?? 0), 0)) },
      { label: 'Repeat items', value: num(repeat.length, 0) }],
    sections: [
      { title: 'Count differences', rows: lines, totalLabel: 'TOTAL', empty: 'No differences in this period.', highlight: (r: Row) => r.reason === 'Needs reason',
        cols: [{ key: 'date', label: 'Date' }, { key: 'count', label: 'Count' }, { key: 'item', label: 'Item' }, { key: 'unit', label: 'Unit' },
          { key: 'expected', label: 'Expected', kind: 'num' }, { key: 'counted', label: 'Counted', kind: 'num' }, { key: 'variance', label: 'Difference', kind: 'num' },
          { key: 'pct', label: 'Difference (%)', kind: 'pct' }, { key: 'value', label: 'Value (₱)', kind: 'peso', total: true }, { key: 'reason', label: 'Reason' }] },
      { title: 'Items flagged two or more times', rows: repeat, cols: [{ key: 'item', label: 'Item' }, { key: 'times', label: 'Times flagged', kind: 'int' }, { key: 'value', label: 'Value (₱)', kind: 'peso' }] },
    ],
    notes: ['A negative difference means less stock was found than expected.'],
    landscape: true,
  }
}

function refills(d: any) {
  const byCut: Row[] = (d.by_cut ?? []).map((x: any) => ({ item: x.name, plates: n(x.plates) }))
  const byHour: Row[] = (d.by_hour ?? []).map((x: any) => { const h = Number(x.hour); return { hour: `${((h + 11) % 12) + 1}:00 ${h < 12 ? 'AM' : 'PM'}`, plates: n(x.plates) } })
  return {
    subtitle: 'Refill plates by cut and by hour',
    summary: [{ label: 'Plates', value: num(byCut.reduce((a, r) => a + (n(r.plates) ?? 0), 0), 0) }, { label: 'Plates per unlimited guest', value: num(n(d.plates_per_pax)) }],
    sections: [
      { title: 'Plates by cut', rows: byCut, totalLabel: 'TOTAL', cols: [{ key: 'item', label: 'Cut' }, { key: 'plates', label: 'Plates', kind: 'int', total: true }] },
      { title: 'Plates by hour', rows: byHour, totalLabel: 'TOTAL', cols: [{ key: 'hour', label: 'Hour' }, { key: 'plates', label: 'Plates', kind: 'int', total: true }] },
    ],
    notes: [],
  }
}

const BUILDERS: Record<string, [string, (d: any) => any]> = {
  report_sales_summary: ['Sales Summary', salesSummary],
  report_avg_cost: ['Average Ingredient Cost', avgCost],
  report_usage: ['Weekly Usage Tracker', usage],
  report_attendance: ['Attendance for Payroll', attendance],
  report_payroll_hours: ['Payroll Hours', payrollHours],
  report_waste: ['Waste Summary', waste],
  report_variance: ['Variance Report', variance],
  report_refills: ['Refill Analytics', refills],
}

export function buildReport(id: string, data: unknown, ctx: Ctx): ReportDoc {
  const [t, fn] = BUILDERS[id]
  const body = fn(data ?? {})
  const sections: Section[] = body.sections.map((s: Section) => ({ ...s, cols: present(s.cols, s.rows) }))
  // "Golden Korean BBQ — Taft" → "Taft"; the brand is already in the header
  const branch = ctx.branch.replace(/^\s*golden\s+korean\s+bbq\s*[—–-]?\s*/i, '') || ctx.branch
  return { id, title: t, landscape: false, signatures: undefined, ...body, sections, branch, from: ctx.from, to: ctx.to, preparedBy: ctx.preparedBy, preparedAt: ctx.preparedAt ?? new Date() }
}

export const fileName = (doc: ReportDoc, ext: string) =>
  `GKB-${doc.branch.replace(/\W+/g, '')}-${doc.title.replace(/\W+/g, '-')}-${doc.from}${doc.from === doc.to ? '' : '_to_' + doc.to}.${ext}`

const stamp = (d: Date) => d.toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })

// ───────── CSV ─────────
function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const csvValue = (v: unknown, kind?: Kind) => (kind && kind !== 'text' ? (n(v) == null ? '' : String(n(v))) : v)

/** Excel-ready CSV: header block, plain-number columns (so Excel can add them up), totals, UTF-8 BOM for the ₱ sign. */
export function toCsv(doc: ReportDoc): string {
  const L: unknown[][] = [
    ['GOLDEN KOREAN BBQ'], [`${doc.title} — ${doc.branch}`], ['Period', period(doc.from, doc.to)],
    ['Prepared by', doc.preparedBy], ['Downloaded', stamp(doc.preparedAt)], ['Note', 'Amounts in Philippine pesos. Internal use only — not an official receipt.'], [],
  ]
  if (doc.summary.length) { L.push(['SUMMARY']); doc.summary.forEach((s) => L.push([s.label, s.value])); L.push([]) }
  for (const s of doc.sections) {
    L.push([s.title.toUpperCase()])
    if (!s.rows.length) { L.push([s.empty ?? 'No data.']); L.push([]); continue }
    // no colours in a CSV: highlighted rows get a "Check" mark instead
    const flag = s.highlight ? (r: Row) => [s.highlight!(r) ? 'CHECK' : ''] : () => []
    L.push([...s.cols.map((c) => c.label), ...(s.highlight ? ['Check'] : [])])
    s.rows.forEach((r) => L.push([...s.cols.map((c) => csvValue(r[c.key], c.kind)), ...flag(r)]))
    const t = totals(s); if (t) L.push(s.cols.map((c) => csvValue(t[c.key], c.kind)))
    L.push([])
  }
  doc.notes.forEach((x) => L.push(['Note', x.replace(/Highlighted rows/g, 'Rows marked CHECK')]))
  return '﻿' + L.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

// ───────── PDF ─────────
export const fmt = (v: unknown, kind?: Kind) => {
  if (!kind || kind === 'text' || v === '') return v == null ? '' : String(v)
  const x = n(v)
  if (x == null) return '—'
  if (kind === 'peso') return php(x)
  if (kind === 'int') return num(x, 0)
  if (kind === 'pct') return num(x, 1) + '%'
  return num(x, kind === 'hours' ? 2 : 3)
}

async function fontB64(url: string) {
  const buf = new Uint8Array(await (await fetch(url)).arrayBuffer())
  let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return btoa(s)
}

const GOLD: [number, number, number] = [176, 137, 52], INK: [number, number, number] = [28, 28, 30], GREY: [number, number, number] = [110, 110, 118]

/** Branded A4 PDF, generated on the device (no print dialog). */
export async function toPdf(doc: ReportDoc): Promise<Blob> {
  const [{ jsPDF }, { autoTable }, reg, bold] = await Promise.all([
    import('jspdf'), import('jspdf-autotable'),
    import('../assets/fonts/Manrope-Regular.ttf?url').then((m) => fontB64(m.default)), import('../assets/fonts/Manrope-Bold.ttf?url').then((m) => fontB64(m.default)),
  ])
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: doc.landscape ? 'landscape' : 'portrait' })
  pdf.addFileToVFS('Manrope-Regular.ttf', reg); pdf.addFont('Manrope-Regular.ttf', 'Manrope', 'normal')
  pdf.addFileToVFS('Manrope-Bold.ttf', bold); pdf.addFont('Manrope-Bold.ttf', 'Manrope', 'bold')
  const W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight(), M = 14
  pdf.setProperties({ title: `${doc.title} — ${doc.branch}`, author: 'Golden Korean BBQ', subject: period(doc.from, doc.to) })

  // header
  pdf.setFillColor(...INK); pdf.rect(0, 0, W, 26, 'F')
  pdf.setFont('Manrope', 'bold'); pdf.setFontSize(15); pdf.setTextColor(...GOLD); pdf.text('GOLDEN KOREAN BBQ', M, 11)
  pdf.setFont('Manrope', 'normal'); pdf.setFontSize(9); pdf.setTextColor(230, 230, 230); pdf.text(`${doc.branch} branch`, M, 17)
  pdf.setFont('Manrope', 'bold'); pdf.setFontSize(12); pdf.setTextColor(255, 255, 255); pdf.text(doc.title, W - M, 11, { align: 'right' })
  pdf.setFont('Manrope', 'normal'); pdf.setFontSize(9); pdf.setTextColor(230, 230, 230); pdf.text(period(doc.from, doc.to), W - M, 17, { align: 'right' })
  pdf.setTextColor(...GREY); pdf.setFontSize(9); pdf.text(doc.subtitle, M, 33)
  let y = 38

  // summary boxes
  if (doc.summary.length) {
    const per = doc.landscape ? 5 : 4, gap = 3, bw = (W - 2 * M - gap * (per - 1)) / per, bh = 15
    doc.summary.forEach((s, i) => {
      const col = i % per, row = Math.floor(i / per), x = M + col * (bw + gap), yy = y + row * (bh + gap)
      pdf.setFillColor(248, 245, 238); pdf.setDrawColor(226, 214, 186); pdf.roundedRect(x, yy, bw, bh, 1.5, 1.5, 'FD')
      pdf.setFont('Manrope', 'normal'); pdf.setFontSize(7.5); pdf.setTextColor(...GREY); pdf.text(s.label.toUpperCase(), x + 3, yy + 5.5)
      pdf.setFont('Manrope', 'bold'); pdf.setFontSize(s.value.length > 18 ? 8.5 : 11); pdf.setTextColor(...INK); pdf.text(s.value, x + 3, yy + 11.5, { maxWidth: bw - 6 })
    })
    y += Math.ceil(doc.summary.length / per) * (bh + gap) + 3
  }

  for (const s of doc.sections) {
    if (y > H - 40 || (s.newPage && y > 40)) { pdf.addPage(); y = 18 }
    pdf.setFont('Manrope', 'bold'); pdf.setFontSize(11); pdf.setTextColor(...INK); pdf.text(s.title, M, y)
    pdf.setDrawColor(...GOLD); pdf.setLineWidth(0.5); pdf.line(M, y + 1.5, M + 18, y + 1.5); y += 4
    if (!s.rows.length) { pdf.setFont('Manrope', 'normal'); pdf.setFontSize(9); pdf.setTextColor(...GREY); pdf.text(s.empty ?? 'No data.', M, y + 5); y += 13; continue }
    const t = totals(s)
    autoTable(pdf, {
      startY: y, margin: { left: M, right: M, top: 18, bottom: 18 },
      head: [s.cols.map((c) => c.label)],
      body: s.rows.map((r) => s.cols.map((c) => fmt(r[c.key], c.kind))),
      foot: t ? [s.cols.map((c) => fmt(t[c.key], c.kind))] : undefined,
      showFoot: 'lastPage',
      styles: { font: 'Manrope', fontSize: doc.landscape ? 7.5 : 8.5, cellPadding: 1.8, textColor: INK, lineColor: [230, 230, 230], lineWidth: 0.1 },
      headStyles: { fillColor: INK, textColor: [255, 255, 255], fontStyle: 'bold' },
      footStyles: { fillColor: [240, 232, 212], textColor: INK, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [249, 249, 250] },
      didParseCell: (h: any) => {
        const c = s.cols[h.column.index]
        if (c) h.cell.styles.halign = c.kind && c.kind !== 'text' ? 'right' : 'left'
        if (h.section === 'body' && s.highlight?.(s.rows[h.row.index])) h.cell.styles.fillColor = [253, 236, 220]
      },
    })
    y = (pdf as any).lastAutoTable.finalY + 9
  }

  // notes and signatures
  if (doc.notes.length || doc.signatures) {
    if (y > H - 45) { pdf.addPage(); y = 18 }
    pdf.setFont('Manrope', 'normal'); pdf.setFontSize(8); pdf.setTextColor(...GREY)
    doc.notes.forEach((x) => { const lines = pdf.splitTextToSize('• ' + x, W - 2 * M); pdf.text(lines, M, y); y += lines.length * 3.8 + 1 })
    if (doc.signatures) {
      y += 14; const per = doc.signatures.length, bw = (W - 2 * M - 10 * (per - 1)) / per
      doc.signatures.forEach((label, i) => {
        const x = M + i * (bw + 10); pdf.setDrawColor(...GREY); pdf.setLineWidth(0.2); pdf.line(x, y, x + bw, y)
        pdf.setFont('Manrope', 'bold'); pdf.setTextColor(...INK); pdf.text(label, x, y + 4)
        pdf.setFont('Manrope', 'normal'); pdf.setTextColor(...GREY); pdf.text('Signature over printed name · Date', x, y + 8)
      })
    }
  }

  // footer on every page
  const pages = pdf.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    pdf.setPage(p); pdf.setFont('Manrope', 'normal'); pdf.setFontSize(7.5); pdf.setTextColor(...GREY)
    pdf.setDrawColor(225, 225, 225); pdf.setLineWidth(0.2); pdf.line(M, H - 12, W - M, H - 12)
    pdf.text(`Internal report · not an official receipt · Prepared by ${doc.preparedBy} · ${stamp(doc.preparedAt)}`, M, H - 7.5)
    pdf.text(`Page ${p} of ${pages}`, W - M, H - 7.5, { align: 'right' })
  }
  return pdf.output('blob')
}

export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
}
