// Dec 14 go-live fixes: NOLIMIT-1, ENOKI-PCS-1, DRAWER-CLOSE-1, DAYSUM-1, COUNT-2.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => { t = await makeDb(); await t.clock(manila('2026-12-05 18:00')) })
const expectCode = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({ code })
const slip = { width: 48, lines: [{ t: 'DAILY SALES SUMMARY', a: 'c', b: true }] }

async function openTable(label = '3') {
  const ben = await t.pin(ids.phone1, ids.server1)
  const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and label = $2`, [ids.candon, label])).id
  const sid = uuid()
  await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid,
    p_table_ids: [tid], p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: 2 }], p_override: null })
  return { ben, sid }
}
const meatItem = async () => (await t.one<any>(`select id, name from items where branch_id = $1 and is_meat and is_refillable and is_active order by name limit 1`, [ids.candon]))

describe('NOLIMIT-1 and ENOKI-PCS-1', () => {
  it('with the limit set to 0 any number of meat plates go through; a by-the-piece item deducts per piece', async () => {
    const { ben, sid } = await openTable()
    const m = await meatItem()
    await expectCode(t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ item_id: m.id, plates: 9 }] }), 'PLATE_LIMIT')
    await t.db.query(`update branches set settings = settings || '{"max_meat_plates_per_round": 0}'::jsonb where id = $1`, [ids.candon])
    await t.db.query(`update items set refill_unit = 'pc', grams_per_plate = 17.4 where id = $1`, [m.id])
    const before = Number((await t.one<any>(`select coalesce(sum(qty_delta), 0) s from stock_movements where item_id = $1`, [m.id])).s)
    await t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ item_id: m.id, plates: 20 }] })
    const after = Number((await t.one<any>(`select coalesce(sum(qty_delta), 0) s from stock_movements where item_id = $1`, [m.id])).s)
    expect(Math.round((before - after) * 10) / 10).toBe(348)   // 20 pieces × 17.4 g
    const l = await t.one<any>(`select l.label, l.qty from kitchen_ticket_lines l join kitchen_tickets k on k.id = l.ticket_id where k.source = 'refill_round'`)
    expect(l.label).toBe(`${m.name} (pcs)`); expect(Number(l.qty)).toBe(20)
  })
})

describe('DRAWER-CLOSE-1', () => {
  it('the cashier opens the drawer for the closing count without a manager PIN; logged; not for a closed shift', async () => {
    const carlo = await t.pin(ids.counter, ids.cashier)
    const sh = await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0 })
    const shiftId = sh.id ?? sh.shift_id ?? (await t.one<any>(`select id from cash_shifts where closed_at is null`)).id
    await t.rpc(ids.counter.auth, 'open_drawer_for_close', { p_token: carlo, p_shift_id: shiftId })
    const j = await t.one<any>(`select kind, open_drawer, reason, shift_id from print_jobs where kind = 'drawer'`)
    expect(j).toMatchObject({ kind: 'drawer', open_drawer: true, reason: 'Opened for closing count', shift_id: shiftId })
    const ben = await t.pin(ids.phone1, ids.server1)
    await expectCode(t.rpc(ids.phone1.auth, 'open_drawer_for_close', { p_token: ben, p_shift_id: shiftId }), 'FORBIDDEN')
    await t.db.query(`update cash_shifts set closed_at = now() where id = $1`, [shiftId])
    await expectCode(t.rpc(ids.counter.auth, 'open_drawer_for_close', { p_token: carlo, p_shift_id: shiftId }), 'NOT_FOUND')
  })
})

describe('DAYSUM-1 and COUNT-2', () => {
  it('the day summary prints (no drawer); the count sheet gives opening and new for today', async () => {
    const carlo = await t.pin(ids.counter, ids.cashier)
    const j = await t.rpc(ids.counter.auth, 'enqueue_print', { p_token: carlo, p_branch: ids.candon, p_kind: 'day_summary', p_ref_id: uuid(), p_payload: slip })
    expect(j.open_drawer).toBe(false)
    const ben = await t.pin(ids.phone1, ids.server1)
    await expectCode(t.rpc(ids.phone1.auth, 'enqueue_print', { p_token: ben, p_branch: ids.candon, p_kind: 'day_summary', p_ref_id: uuid(), p_payload: slip }), 'FORBIDDEN')
    const { ben: b2, sid } = await openTable('5')
    const m = await meatItem()
    await t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: b2, p_session_id: sid, p_lines: [{ item_id: m.id, plates: 1 }] })
    const sheet = await t.rpc(ids.counter.auth, 'get_count_sheet', { p_branch: ids.candon })
    const row = sheet.items.find((x: any) => x.item_id === m.id)
    expect(Number(row.opening) - Number(row.now)).toBeGreaterThan(0)   // used today
    expect(Number(row.new)).toBe(0)
  })
})

describe('NOCUTOFF-1', () => {
  it('with the cutoff turned off a refill after the cutoff goes through without a manager PIN', async () => {
    const { ben, sid } = await openTable()
    const m = await meatItem()
    await t.db.query(`update table_sessions set refill_cutoff_at = app.now() - interval '5 minutes' where id = $1`, [sid])
    await expectCode(t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ item_id: m.id, plates: 1 }] }), 'REFILL_CUTOFF')
    await t.db.query(`update branches set settings = settings || '{"refill_cutoff_enforced": false}'::jsonb where id = $1`, [ids.candon])
    const r = await t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ item_id: m.id, plates: 1 }] })
    expect(r.round_no).toBe(1)
  })
})
