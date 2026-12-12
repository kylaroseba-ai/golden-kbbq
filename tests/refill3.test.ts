// REFILL-3: Kimchi Soup refills are ticket only; Enoki counts as meat but isn't a set choice.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => { t = await makeDb(); await t.clock(manila('2026-12-05 18:00')) })

describe('REFILL-3', () => {
  it('a Kimchi Soup refill goes to the kitchen and takes nothing off stock', async () => {
    await t.db.query(`insert into portion_rules(branch_id, menu_item_id, item_id, qty, basis, label, station) values ($1, $2, null, 1, 'per_table', 'Kimchi Soup', 'kitchen')`, [ids.candon, ids.unliPork])
    const ben = await t.pin(ids.phone1, ids.server1)
    const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 order by label limit 1`, [ids.candon])).id
    const sid = uuid()
    await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid,
      p_table_ids: [tid], p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: 2 }], p_override: null })
    await expect(t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ label: 'Soju', plates: 1 }] }))
      .rejects.toMatchObject({ code: 'BAD_INPUT' })
    const before = Number((await t.one<any>(`select count(*) n from stock_movements`)).n)
    const r = await t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ label: 'Kimchi Soup', plates: 1 }] })
    expect(r.round_no).toBe(1)
    const l = await t.one<any>(`select l.label, l.station, l.qty from kitchen_ticket_lines l join kitchen_tickets k on k.id = l.ticket_id where k.source = 'refill_round'`)
    expect(l).toMatchObject({ label: 'Kimchi Soup', station: 'kitchen' })
    expect(Number((await t.one<any>(`select count(*) n from stock_movements`)).n)).toBe(before)
  })
})
