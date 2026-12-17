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

import { readAreaSheet, isAreaSheet, readCountSheet } from '../src/lib/countImport'
describe('INV-SHEET4-1 area sheet', () => {
  it('reads areas, adds (+DISPATCH) and the same item counted in two areas', () => {
    const rows: any[][] = [
      [null, ' ', 'Golden Baboy Taft Inventory Sheet'],
      ['KITCHEN', 'FROZEN MEAT'],
      ['KITCHEN', 'FROZEN MEATS ', 'GRAMS', 'OPENING ', 'NEW DELIVERY', null, 'CLOSING ', 'DAILY USAGE', 'TRIMMINGS'],
      ['KITCHEN', 'PORK SHOULDER ', null, null, null, null, 39526, -39526, 1200],
      [null, 'SAUCES'], [null, 'SAUCES ', null, 'OPENING ', 'NEW PRODUCE', null, 'CLOSING ', 'DAILY USAGE'],
      ['KITCHEN', 'HOT DIP SAUCE', null, null, null, null, 5584, -5584],
      [null, 'DISPATCH INVENTORY '], ['DISPATCH ', ' (READY FOR SERVING)'],
      ['DISPATCH ', 'MEATS ', 'GRAMS', 'OPENING ', 'KITCHEN BACK UP', '(+DISPATCH)', 'CLOSING ', 'DAILY USAGE'],
      ['DISPATCH ', 'SAMGYUPSAL ', null, null, null, 696, 2118, -2118],
      [null, 'SAUCES'], [null, 'SAUCES ', null, 'OPENING ', 'NEW PRODUCE', null, 'CLOSING ', 'DAILY USAGE'],
      ['DISPATCH ', 'HOT DIP SAUCE', null, null, null, null, 2254, -2254],
      [null, "CASHIER'S / ASSITANT MANAGERS INVENTORY "], [null, 'BEVERAGE'], [null, null, null, 'OPENING ', 'NEW ARRIVAL/STOCK', null, 'CLOSING ', 'DAILY USAGE'],
      [null, 'COKE CAN', null, null, null, null, 22, -22],
    ]
    const ws = { name: 'Sheet4', rows }
    expect(isAreaSheet(ws)).toBe(true)
    const r = readAreaSheet(ws)
    expect(Object.fromEntries(r.counts.get('Pork Shoulder (frozen)')!)).toEqual({ kitchen: 39526 })
    expect(Object.fromEntries(r.counts.get('Hot Dip Sauce')!)).toEqual({ kitchen: 5584, dispatch: 2254 })
    expect(Object.fromEntries(r.counts.get('Samgyupsal')!)).toEqual({ kitchen: 2118, dispatch: 696 })
    expect(Object.fromEntries(r.counts.get('Coke (can)')!)).toEqual({ cashier: 22 })
    expect(r.unmatched).toEqual([])
  })
})


describe('day tab with DISPATCH and KITCHEN columns (Dec 16)', () => {
  it('takes CLOSING as the total, matches Trimmings, Cornstarch, Ketchup, Ice Cream Cone', () => {
    const r = readCountSheet({ name: 'DEC 16', rows: [
      ['FROZEN MEATS ', 'GRAMS', 'OPENING ', 'NEW DELIVERY', null, null, 'CLOSING '],
      ['PORK BELLY', null, '2720', 45940, null, null, 40185],
      ['TRIMMINGS', null, 0, null, null, null, 1200],
      ['MEATS ', 'GRAMS', 'OPENING ', 'NEW PREP/MARINATED', ' DISPATCH ', 'KITCHEN', 'CLOSING '],
      ['SAMGYUPSAL ', null, '2814', 2660, 744, 2660, 3404],
      ['ENOKI ', null, '2994', 2028, 864, null, 864],
      ['LOCAL INGREDIENT', null, null, null, null, null, null],
      [null, null, 'OPENING ', 'NEW ARRIVAL/STOCK', null, null, 'CLOSING '],
      ['ICE CREAM CONE', null, '0', null, null, null, 0],
      ['CORNSTARCH', null, '1588', null, null, null, 1588],
      ['KETCHUP', null, '3728', null, null, null, 1786],
    ] } as any)
    expect(r.unmatched).toEqual([])
    expect(r.counts.get('Samgyupsal')).toBe(3404)
    expect(r.counts.get('Enoki')).toBe(864)
    expect(r.counts.get('Trimmings (Meatballs)')).toBe(1200)
    expect(r.counts.get('Ketchup')).toBe(1786)
    expect(r.counts.get('Ice Cream Cone')).toBe(0)
    expect(r.areas.get('Samgyupsal')).toEqual(new Map([['dispatch', 744], ['kitchen', 2660]]))
    expect(r.areas.get('Enoki')).toEqual(new Map([['dispatch', 864], ['kitchen', 0]]))
  })
})
