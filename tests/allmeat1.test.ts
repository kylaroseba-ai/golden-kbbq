// ALLMEAT-1: an "All meats" refill is one ticket line group; each meat still deducts at its own plate weight.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => { t = await makeDb(); await t.clock(manila('2026-12-05 18:00')) })
const expectCode = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({ code })

async function openTable() {
  const ben = await t.pin(ids.phone1, ids.server1)
  const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and label = '3'`, [ids.candon])).id
  const sid = uuid()
  await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid,
    p_table_ids: [tid], p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: 2 }], p_override: null })
  await t.db.query(`update branches set settings = settings || '{"max_meat_plates_per_round": 0, "require_prev_round_served": false}'::jsonb where id = $1`, [ids.candon])
  return { ben, sid }
}

describe('ALLMEAT-1 All meats refill', () => {
  it('sends grouped meats plus a single extra; dispatch gets plate_group All meats on the grouped lines only', async () => {
    const { ben, sid } = await openTable()
    const meats = (await t.db.query<any>(`select id, name, grams_per_plate from items where branch_id = $1 and is_meat and is_refillable and is_active order by name limit 3`, [ids.candon])).rows
    expect(meats.length).toBeGreaterThanOrEqual(2)
    const before = Number((await t.one<any>(`select coalesce(sum(qty_delta), 0) s from stock_movements where item_id = $1`, [meats[0].id])).s)
    await t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid,
      p_lines: [...meats.map((m: any) => ({ item_id: m.id, plates: 2, group: 'All meats' })), { item_id: meats[0].id, plates: 1 }] })
    const after = Number((await t.one<any>(`select coalesce(sum(qty_delta), 0) s from stock_movements where item_id = $1`, [meats[0].id])).s)
    const gpp = Number((await t.one<any>(`select grams_per_plate_at_time g from refill_lines where item_id = $1 limit 1`, [meats[0].id])).g)
    expect(Math.round((before - after) * 10) / 10).toBe(Math.round(3 * gpp * 10) / 10)   // 2 grouped + 1 single plate
    const q = await t.rpc(ids.counter.auth, 'get_station_queue', { p_branch: ids.candon, p_station: 'dispatch' })
    const lines = q.tickets.flatMap((tk: any) => tk.lines).filter((l: any) => meats.some((m: any) => m.id === l.item_id))
    expect(lines.filter((l: any) => l.plate_group === 'All meats').length).toBe(meats.length)
    expect(lines.filter((l: any) => l.plate_group === null && l.item_id === meats[0].id).map((l: any) => Number(l.qty))).toEqual([1])
  })

  it('refuses a side dish or an unknown group name', async () => {
    const { ben, sid } = await openTable()
    const side = await t.one<any>(`select id from items where branch_id = $1 and is_refillable and is_active and not is_meat order by name limit 1`, [ids.candon])
    const meat = await t.one<any>(`select id from items where branch_id = $1 and is_meat and is_refillable and is_active order by name limit 1`, [ids.candon])
    await expectCode(t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ item_id: side.id, plates: 1, group: 'All meats' }] }), 'BAD_INPUT')
    await expectCode(t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ item_id: meat.id, plates: 1, group: 'Free stuff' }] }), 'BAD_INPUT')
  })
})
