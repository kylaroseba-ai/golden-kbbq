// TAKEOUT-1: take-out orders without a table.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => {
  t = await makeDb(); await t.clock(manila('2026-12-05 15:30'))
  await t.db.query(`insert into menu_items(branch_id, name, item_type, price, is_active) values ($1, 'Take-out container', 'fee', 15, true)`, [ids.candon])
})

describe('TAKEOUT-1', () => {
  it('opens a take-out with the container, bills it, frees the slot, and reports it as take-out', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const sid = uuid()
    const r = await t.rpc(ids.phone1.auth, 'open_takeout', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid, p_name: 'Ana' })
    expect(r.label).toBe('Take-out 1')
    const lines = await t.one<any>(`select string_agg(m.name, ',') n, sum(o.net_amount) amt from order_lines o join menu_items m on m.id = o.menu_item_id where o.session_id = $1`, [sid])
    expect(lines).toMatchObject({ n: 'Take-out container' }); expect(Number(lines.amt)).toBe(15)
    const floor = await t.rpc(ids.phone1.auth, 'get_floor', { p_branch: ids.candon })
    const slot = floor.tables.find((x: any) => x.is_takeout)
    expect(slot.session).toMatchObject({ customer: 'Ana', sales_channel: 'take_out' })
    // a second one gets its own slot
    const r2 = await t.rpc(ids.phone1.auth, 'open_takeout', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: uuid(), p_name: null })
    expect(r2.label).toBe('Take-out 2')
    const carlo = await t.pin(ids.counter, ids.cashier)
    await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0 })
    await t.rpc(ids.counter.auth, 'settle_bill', { p_client_uuid: uuid(), p_token: carlo, p_session_id: sid, p_terminal_id: ids.terminal, p_payments: [{ method: 'cash', amount: 15 }] })
    expect((await t.one<any>(`select status from dining_tables where label = 'Take-out 1'`)).status).toBe('free')
    const r3 = await t.rpc(ids.phone1.auth, 'open_takeout', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: uuid() })
    expect(r3.label).toBe('Take-out 1')   // reused
    const rep = await t.rpc(ids.manager.auth, 'report_sales_summary', { p_branch: ids.candon, p_from: '2026-12-05', p_to: '2026-12-05' })
    expect(rep.by_channel.take_out).toMatchObject({ bills: 1 })
    expect(Number(rep.by_channel.take_out.net)).toBe(15)
  })
})
