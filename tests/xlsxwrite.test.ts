// EXPENSES-1c: the .xlsx writer makes a file the reader (and Excel) can open, with the month's layout.
import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readXlsx } from '../src/lib/xlsx'
import { writeXlsx } from '../src/lib/xlsxWrite'
import { expensesWorkbook } from '../src/lib/expensesXlsx'

const rows = [
  { business_date: '2026-12-01', particulars: 'Staff meal', place: 'Monumento', voucher_no: '43445', pay_method: 'cash', category: 'meal_allowance', amount: 245 },
  { business_date: '2026-12-01', particulars: 'Wooden chopsticks & <tape>', place: 'Shopee', voucher_no: '43444', pay_method: 'cash', category: 'supplies', amount: 490 },
  { business_date: '2026-12-03', particulars: 'Electric bill', place: 'Meralco', voucher_no: '43448', pay_method: 'gcash', category: 'other', amount: 74703.87, vat: 8003.99, invoice_no: '1203' },
  { business_date: '2026-12-08', particulars: '', place: null, voucher_no: null, pay_method: 'unknown', category: 'other', amount: 200 },
  { business_date: '2026-12-08', particulars: 'Typed twice', pay_method: 'gcash', category: 'supplies', amount: 99, voided_at: '2026-12-08T10:00:00Z', void_reason: 'typed twice' },
]
describe('EXPENSES-1c Excel download', () => {
  it('writes a workbook the reader can open, with day totals, a month total and voided lines apart', async () => {
    const bytes = writeXlsx(expensesWorkbook(rows, { monthName: 'December 2026', branch: 'Golden Korean BBQ — Taft', preparedBy: 'Kyla', preparedAt: new Date('2026-12-18T13:00:00Z') }))
    writeFileSync('/private/tmp/claude-501/s/642167269511/scratchpad/expenses-sample.xlsx', bytes)
    const sheets = await readXlsx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
    expect(sheets.map((s) => s.name)).toEqual(['Expenses December 2026', 'By day'])
    const flat = sheets[0].rows.map((r) => r.join('|'))
    expect(flat.some((l) => l.startsWith('Tue, December 1 — total (2 items)') && l.includes('735'))).toBe(true)
    expect(flat.some((l) => l.startsWith('December 2026 total (4 expenses)') && l.includes('75638.87'))).toBe(true)
    expect(flat.some((l) => l.includes('Wooden chopsticks & <tape>'))).toBe(true)
    expect(flat.some((l) => l.includes('VOID: typed twice'))).toBe(true)
  })
})
