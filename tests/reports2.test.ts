// REPORTS-2: extra numbers for the redesigned report screens.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => {
  t = await makeDb(); await t.clock(manila('2026-12-05 18:00'))
  const carlo = await t.pin(ids.counter, ids.cashier)
  await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0 })
})
const expectCode = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({ code })

async function settle(method: string, table: string, pax = 2) {
  const ben = await t.pin(ids.phone1, ids.server1)
  const carlo = await t.pin(ids.counter, ids.cashier)
  const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and label = $2`, [ids.candon, table])).id
  const sid = uuid()
  await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid,
    p_table_ids: [tid], p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: pax }], p_override: null })
  const item = (await t.one<{ id: string }>(`select id from items where branch_id = $1 and is_refillable and is_active order by name limit 1`, [ids.candon])).id
  const rr = await t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ item_id: item, plates: 3 }] })
  await t.db.query(`update refill_rounds set status = 'served' where id = $1`, [rr.round_id])
  await t.rpc(ids.counter.auth, 'settle_bill', { p_client_uuid: uuid(), p_token: carlo, p_session_id: sid, p_terminal_id: ids.terminal,
    p_payments: [method === 'cash' ? { method: 'cash', amount: 2000 } : { method, amount: 499 * pax, reference_no: '123456' }] })
}
const x = (kind: string) => t.rpc(ids.manager.auth, 'report_extras', { p_branch: ids.candon, p_report: kind, p_from: '2026-12-05', p_to: '2026-12-05' })

describe('REPORTS-2 report extras', () => {
  it('sales: receipts per method and the busiest-hours grid', async () => {
    await settle('cash', '1'); await settle('cash', '2'); await settle('gcash', '3', 4)
    const s = await x('sales')
    expect(s.payment_counts).toEqual({ cash: 2, gcash: 1 })
    expect(s.heatmap).toEqual([expect.objectContaining({ dow: 6, hour: 18, guests: 2 })])   // 8 guests over 4 weeks, Saturday 6 PM
  })
  it('refills: rounds, grams, plates per day and per table', async () => {
    await settle('cash', '1'); await settle('cash', '2', 3)
    const r = await x('refills')
    expect(r.rounds).toBe(2)
    expect(r.by_day).toEqual([expect.objectContaining({ plates: 6, guests: 5 })])
    expect(r.per_table.map((p: any) => p.plates)).toEqual([3, 3])
  })
  it('waste, variance and average cost return their parts; staff can\'t read them', async () => {
    expect(await x('waste')).toMatchObject({ prep_runs: 0, yield: [] })
    expect(await x('variance')).toMatchObject({ counted_lines: 0, counts: [] })
    expect(await x('avg_cost')).toMatchObject({ deliveries: 0, weekly: [] })
    await expectCode(x('nope'), 'BAD_INPUT')
    const ben = await t.pin(ids.phone1, ids.server1)
    await expect(t.rpc(ids.phone1.auth, 'report_extras', { p_branch: ids.candon, p_report: 'sales', p_from: '2026-12-05', p_to: '2026-12-05' }, ben)).rejects.toBeTruthy()
  })
})
