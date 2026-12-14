// BRIDGE-1: 80 mm printouts stay within 48 characters and keep the receipt wording.
import { describe, expect, it } from 'vitest'
import { WIDTH, lr, receiptPayload } from '../src/lib/printLayout'

describe('80 mm print layout', () => {
  it('puts left and right text on one line, wrapping long names', () => {
    expect(lr('Subtotal', '1,298.00')[0].t).toHaveLength(WIDTH)
    const long = lr('Unlimited Korean Grill (Senior Citizen) with a very long name x2 @649.00', '1,298.00')
    expect(long.length).toBeGreaterThan(1)
    expect(long.every((l) => l.t.length <= WIDTH)).toBe(true)
    expect(long[long.length - 1].t.endsWith('1,298.00')).toBe(true)
  })
  it('receipt: no logo, NOT AN OFFICIAL RECEIPT, reprint marked, every line fits', () => {
    const d = { bill_no: 'T-000123', table_label: '7', pax: 2, server: 'Ben', cashier: 'Carlo', branch: { name: 'Golden Korean BBQ — Taft' },
      invoice: { issued_at: '2026-12-07T11:00:00Z', total: 1298, status: 'issued', vatable_sales: 1158.93, vat_amount: 139.07, vat_exempt_sales: 0 },
      lines: [{ status: 'active', name: 'Unlimited Korean Grill', qty: 2, unit_price: 649, gross_amount: 1298, discount_amount: 0 }],
      payments: [{ method: 'cash', amount: 1298, tendered: 1500, change: 202 }] }
    const p = receiptPayload(d, true)
    const text = p.lines.map((l) => l.t)
    expect(text[0]).toBe('*** REPRINT ***')
    expect(text).toContain('*** NOT AN OFFICIAL RECEIPT ***')
    expect(text.some((t) => t.includes('GOLDEN KOREAN BBQ - TAFT'))).toBe(true)
    expect(text.every((t) => t.length <= WIDTH)).toBe(true)
    expect(text.some((t) => t.startsWith('Change') && t.endsWith('202.00'))).toBe(true)
    // RCPT-VAT-1
    expect(text.some((t) => t.includes('VAT 12% (included)') && t.endsWith('139.07'))).toBe(true)
    expect(text.some((t) => t.includes('VATable sales') && t.endsWith('1,158.93'))).toBe(true)
  })
})
