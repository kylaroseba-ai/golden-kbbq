import { describe, expect, it } from 'vitest'
import { buildReport, fileName, toCsv, totals } from '../src/lib/reportExport'

const ctx = { branch: 'Taft', from: '2026-12-07', to: '2026-12-13', preparedBy: 'Test Manager', preparedAt: new Date('2026-12-13T14:00:00Z') }

describe('R-EXPORT report templates', () => {
  it('sales summary: plain headers, totals row, payment shares, BOM', () => {
    const doc = buildReport('report_sales_summary', {
      days: [{ business_date: '2026-12-07', sessions: 10, pax: 30, gross: '25000', discounts: '1000', net: '24000', vat: '2571.43' },
        { business_date: '2026-12-08', sessions: 5, pax: 12, gross: '10000', discounts: '0', net: '10000', vat: '1071.43' }],
      payments: { cash: 20000, gcash: 14000 }, pax_by_type: { Regular: 38, Senior: 4 }, items: [], refills: { rounds: 9, plates: 40 }, voids: 1,
      invoice_range: { first: '000101', last: '000140', booklet: 0 },
    }, ctx)
    const days = doc.sections[0]
    expect(days.cols.map((c) => c.label)).toEqual(['Date', 'Tables', 'Guests', 'Gross (₱)', 'Discounts (₱)', 'Net (₱)', 'VAT (₱)'])
    expect(totals(days)).toMatchObject({ day: 'TOTAL', tables: 15, guests: 42, net: 34000 })
    expect(doc.sections[1].rows).toEqual([{ method: 'Cash', amount: 20000, share: 58.8 }, { method: 'Gcash', amount: 14000, share: 41.2 }])
    expect(doc.summary.find((s) => s.label === 'Net sales')?.value).toBe('₱34,000.00')
    const csv = toCsv(doc)
    expect(csv.startsWith('﻿GOLDEN KOREAN BBQ\r\n')).toBe(true)
    expect(csv).toContain('Sales Summary — Taft')
    expect(csv).toContain('TOTAL,15,42,35000,1000,34000,3642.86')   // plain numbers so Excel can sum
    expect(csv).toContain('"₱34,000.00"')                          // summary keeps the formatted value, quoted
    expect(fileName(doc, 'pdf')).toBe('GKB-Taft-Sales-Summary-2026-12-07_to_2026-12-13.pdf')
  })

  it('usage: grams become kg, gap % and highlight', () => {
    const doc = buildReport('report_usage', [{ week: '2026-12-07', name: 'Pork Belly', base_unit: 'g', stock_in: 20000, theoretical: 10000, actual: 10800, gap: 800, gap_value: '320.00' }], ctx)
    const row = doc.sections[0].rows[0]
    expect(row).toMatchObject({ unit: 'kg', stock_in: 20, theoretical: 10, actual: 10.8, gap: 0.8, gap_pct: 8, gap_value: 320 })
    expect(doc.sections[0].highlight?.(row)).toBe(true)
  })

  it('avg cost: quantity per count unit, price change, hidden cost columns are dropped', () => {
    const doc = buildReport('report_avg_cost', [{ name: 'Pork Belly', count_unit: 'kg', count_unit_factor: 1000, supplier: 'Meat Co', deliveries: 2, qty: 15000, spent: 6000,
      simple_avg_per_count_unit: 400, weighted_avg_per_count_unit: 400, min_price: 380, max_price: 420, trend: [{ price: 380 }, { price: 420 }] }], ctx)
    expect(doc.sections[0].rows[0]).toMatchObject({ bought: 15, change: 10.5 })
    const noCost = buildReport('report_waste', { logged: [{ business_date: '2026-12-07', name: 'Lettuce', qty: 500, base_unit: 'g', reason: 'spoiled', by: 'Ana' }], prep_trim: [] }, ctx)
    expect(noCost.sections[0].cols.map((c) => c.key)).not.toContain('value')
    expect(noCost.sections[0].rows[0]).toMatchObject({ qty: 0.5, unit: 'kg', reason: 'Spoiled' })
  })

  it('attendance: over/under hours, totals, signature lines', () => {
    const doc = buildReport('report_attendance', [{ staff: 'Ana', role: 'server', shifts: 5, scheduled_hours: 40, worked_hours: 41.5, times_late: 1, late_minutes: 7, manager_corrections: 0 },
      { staff: 'Ben', role: 'kitchen', shifts: 4, scheduled_hours: 32, worked_hours: 30, times_late: 0, late_minutes: 0, manager_corrections: 1 }], ctx)
    expect(totals(doc.sections[0])).toMatchObject({ staff: 'TOTAL', worked: 71.5, scheduled: 72, diff: -0.5, fixes: 1 })
    expect(doc.signatures).toEqual(['Prepared by', 'Checked by', 'Approved by'])
    expect(doc.sections[0].highlight?.(doc.sections[0].rows[1])).toBe(true)
  })

  it('empty data still gives a readable file', () => {
    const csv = toCsv(buildReport('report_refills', { by_cut: [], by_hour: [], plates_per_pax: null }, ctx))
    expect(csv).toContain('PLATES BY CUT\r\nNo data.')
  })
})

describe('R-EXPORT CSV check column', () => {
  it('marks highlighted rows with CHECK and rewords the note', () => {
    const csv = toCsv(buildReport('report_attendance', [{ staff: 'Ben', role: 'kitchen', shifts: 1, scheduled_hours: 8, worked_hours: 8, times_late: 0, late_minutes: 0, manager_corrections: 2 }],
      { branch: 'Taft', from: '2026-12-07', to: '2026-12-07', preparedBy: 'M' }))
    expect(csv).toContain('Manager corrections,Check\r\n')
    expect(csv).toContain('Ben,Kitchen,1,8,8,0,0,0,2,CHECK\r\n')
    expect(csv).toContain('Rows marked CHECK have time entries')
  })
})
