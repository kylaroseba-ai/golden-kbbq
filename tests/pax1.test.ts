// PAX-1: change a table's guest count after opening.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => { t = await makeDb(); await t.clock(manila('2026-12-05 18:00')) })
const expectCode = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({ code })

async function open(pax: number) {
  const ben = await t.pin(ids.phone1, ids.server1)
  const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 order by label limit 1`, [ids.candon])).id
  const sid = uuid()
  await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid,
    p_table_ids: [tid], p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: pax }], p_override: null })
  return { ben, sid }
}
const change = (token: string, sid: string, count: number, reason = 'late guest', override: string | null = null) =>
  t.rpc(ids.phone1.auth, 'change_pax', { p_client_uuid: uuid(), p_token: token, p_session_id: sid, p_discount_type_id: ids.regular,
    p_pax_count: count, p_reason: reason, p_override: override })
const packageQty = async (sid: string) => Number((await t.one<any>(
  `select coalesce(sum(qty),0) q from order_lines where session_id = $1 and menu_item_id = $2 and status = 'active'`, [sid, ids.unliPork])).q)

describe('PAX-1 guest count', () => {
  it('a server adds and removes guests with their own PIN and a reason; the charge follows and it is logged', async () => {
    const item = (await t.one<any>(`select id from items where branch_id = $1 order by name limit 1`, [ids.candon])).id
    await t.db.query(`delete from portion_rules where menu_item_id = $1`, [ids.unliPork])
    await t.db.query(`insert into portion_rules(branch_id, menu_item_id, item_id, qty, basis) values ($1, $2, $3, 50, 'per_person')`, [ids.candon, ids.unliPork, item])
    const stock = async () => Number((await t.one<any>(`select coalesce(sum(qty_delta),0) q from stock_movements where item_id = $1`, [item])).q)
    const { ben, sid } = await open(4)
    const before = await stock()
    await expectCode(change(ben, sid, 6, ''), 'REASON_REQUIRED')
    const r = await change(ben, sid, 6)
    expect(r).toMatchObject({ pax_total: 6, from: 4, to: 6 })
    expect(await packageQty(sid)).toBe(6)
    const tk = await t.one<any>(`select title from kitchen_tickets where session_id = $1 and title like '+2 guests%'`, [sid])
    expect(tk.title).toContain('+2 guests')
    expect(await stock()).toBe(before - 100)       // 2 more × 50 g
    await change(ben, sid, 3, 'two left before eating')
    expect(await stock()).toBe(before + 50)        // back to 3 guests' worth (4 at open − 1)
    expect(await packageQty(sid)).toBe(3)
    expect(Number((await t.one<any>(`select sum(pax_count) n from session_pax where session_id = $1`, [sid])).n)).toBe(3)
    const log = await t.one<any>(`select count(*)::int n, string_agg(from_count || '>' || to_count, ',' order by created_at) c from pax_changes where session_id = $1`, [sid])
    expect(log).toMatchObject({ n: 2, c: '4>6,6>3' })
    await expectCode(change(ben, sid, 0), 'BAD_INPUT')   // at least 1 guest
  })

  it('after the bill is printed a manager PIN is needed', async () => {
    const { ben, sid } = await open(2)
    await t.rpc(ids.phone1.auth, 'preview_bill', { p_session_id: sid })
    await expectCode(change(ben, sid, 1), 'NEEDS_MANAGER')
    const mgr = await t.pin(ids.phone1, ids.manager, 'override')
    const r = await change(ben, sid, 1, 'one guest left', mgr)
    expect(r.to).toBe(1)
    expect((await t.one<any>(`select override_by from pax_changes where session_id = $1`, [sid])).override_by).toBe(ids.manager.id)
  })
})
