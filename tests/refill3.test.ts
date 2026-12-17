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
    // ROUND-LINES-1: the table screen lists the soup on that round instead of an empty round
    const s = await t.rpc(ids.manager.auth, 'get_session', { p_session_id: sid })
    expect(s.rounds[0].lines).toEqual([expect.objectContaining({ name: 'Kimchi Soup', plates: 1 })])
  })
})

describe('JD-6 skip an out-of-stock line', () => {
  it('a skipped refill plate gets its stock back and the rest of the ticket can be served', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 order by label limit 1`, [ids.candon])).id
    const sid = uuid()
    await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid,
      p_table_ids: [tid], p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: 2 }], p_override: null })
    const refill = await t.db.query<any>(`select id from items where branch_id = $1 and is_refillable and is_active order by name limit 2`, [ids.candon])
    const [a, b] = refill.rows.map((r: any) => r.id)
    await t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ item_id: a, plates: 1 }, { item_id: b, plates: 1 }] })
    const lines = (await t.db.query<any>(`select l.id, l.item_id, l.ticket_id from kitchen_ticket_lines l join kitchen_tickets k on k.id = l.ticket_id where k.source = 'refill_round'`)).rows
    const la = lines.find((l: any) => l.item_id === a), lb = lines.find((l: any) => l.item_id === b)
    const stock = async () => Number((await t.one<any>(`select coalesce(sum(qty_delta),0) q from stock_movements where item_id = $1`, [a])).q)
    const before = await stock()
    await t.rpc(ids.phone1.auth, 'skip_ticket_line', { p_token: ben, p_line_id: la.id })
    expect(await stock()).toBeGreaterThan(before)
    expect((await t.one<any>(`select voided, skipped_reason from kitchen_ticket_lines where id = $1`, [la.id]))).toMatchObject({ voided: true, skipped_reason: 'Out of stock' })
    await t.rpc(ids.phone1.auth, 'mark_ticket_served', { p_token: ben, p_ticket_id: lb.ticket_id, p_line_ids: [lb.id] })
    expect((await t.one<any>(`select status from refill_rounds where session_id = $1`, [sid])).status).toBe('served')
  })
})
