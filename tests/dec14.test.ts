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
    expect(Number(row.waste)).toBe(0)
    // COUNT-LAYOUT-1: waste logged today shows in the WASTE column
    const k = await t.pin(ids.counter, ids.cashier)
    await t.rpc(ids.counter.auth, 'log_waste', { p_client_uuid: uuid(), p_token: k, p_branch: ids.candon, p_item_id: m.id, p_qty: 25, p_reason: 'dropped_damaged' })
    const s2 = await t.rpc(ids.counter.auth, 'get_count_sheet', { p_branch: ids.candon })
    expect(Number(s2.items.find((x: any) => x.item_id === m.id).waste)).toBe(25)
    // COUNT-OPEN-1: a count approved during the day becomes the starting point (Opening = counted − today's other movements)
    const before = s2.items.find((x: any) => x.item_id === m.id)
    const used = Number(before.opening) - Number(before.now)     // refill + waste so far
    const c = await t.rpc(ids.manager.auth, 'submit_count', { p_client_uuid: uuid(), p_branch: ids.candon, p_count_type: 'closing',
      p_lines: [{ item_id: m.id, counted: 9, reason: 'Last night count' }] })
    await t.rpc(ids.manager.auth, 'approve_count', { p_count_id: c.id })
    const s3 = (await t.rpc(ids.counter.auth, 'get_count_sheet', { p_branch: ids.candon })).items.find((x: any) => x.item_id === m.id)
    expect(Number(s3.now)).toBe(9000)
    expect(Number(s3.opening)).toBeCloseTo(9000 + used, 3)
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

describe('DISC-SWAP-1 guest type at bill-out', () => {
  it('moves a Regular guest to Senior: re-priced, same total guests, no kitchen ticket, stock unchanged', async () => {
    const { sid } = await openTable('5')
    const carlo = await t.pin(ids.counter, ids.cashier)
    const net0 = Number((await t.one<any>(`select sum(net_amount) n from order_lines where session_id = $1 and status = 'active'`, [sid])).n)
    const stock0 = Number((await t.one<any>(`select coalesce(sum(qty_on_hand), 0) q from item_stock_levels where branch_id = $1`, [ids.candon])).q)
    const tickets0 = Number((await t.one<any>(`select count(*) n from kitchen_tickets where session_id = $1`, [sid])).n)
    await t.rpc(ids.counter.auth, 'swap_guest_type', { p_client_uuid: uuid(), p_token: carlo, p_session_id: sid, p_from: ids.regular, p_to: ids.senior, p_count: 1 })
    const pax = (await t.db.query<any>(`select discount_type_id d, pax_count n from session_pax where session_id = $1 order by pax_count desc`, [sid])).rows
    expect(pax.map((p: any) => [p.d, Number(p.n)])).toEqual([[ids.regular, 1], [ids.senior, 1]])
    const net1 = Number((await t.one<any>(`select sum(net_amount) n from order_lines where session_id = $1 and status = 'active'`, [sid])).n)
    expect(net1).toBeLessThan(net0)
    expect(Number((await t.one<any>(`select coalesce(sum(qty_on_hand), 0) q from item_stock_levels where branch_id = $1`, [ids.candon])).q)).toBeCloseTo(stock0, 3)
    expect(Number((await t.one<any>(`select count(*) n from kitchen_tickets where session_id = $1`, [sid])).n)).toBe(tickets0)
    // and back
    await t.rpc(ids.counter.auth, 'swap_guest_type', { p_client_uuid: uuid(), p_token: carlo, p_session_id: sid, p_from: ids.senior, p_to: ids.regular, p_count: 1 })
    expect(Number((await t.one<any>(`select sum(net_amount) n from order_lines where session_id = $1 and status = 'active'`, [sid])).n)).toBeCloseTo(net0, 2)
    await expectCode(t.rpc(ids.counter.auth, 'swap_guest_type', { p_client_uuid: uuid(), p_token: carlo, p_session_id: sid, p_from: ids.senior, p_to: ids.regular, p_count: 1 }), 'BAD_INPUT')
  })
})

describe('RETURN-1 returned portions', () => {
  it('a returned first-serving portion goes back into stock; never more than was sent', async () => {
    const m0 = await meatItem()
    await t.db.query(`delete from portion_rules where menu_item_id = $1 and item_id = $2`, [ids.unliPork, m0.id])
    await t.db.query(`insert into portion_rules(branch_id, menu_item_id, item_id, qty, basis) values ($1, $2, $3, 67, 'per_person')`, [ids.candon, ids.unliPork, m0.id])
    const { sid } = await openTable('5')
    const l = await t.one<any>(`select l.id, l.item_id, l.qty from kitchen_ticket_lines l join kitchen_tickets k on k.id = l.ticket_id
       where k.session_id = $1 and k.source = 'table_open' and l.item_id is not null and l.label like '% each' order by l.is_meat desc limit 1`, [sid])
    const g = Number((await t.one<any>(`select pr.qty from portion_rules pr where pr.menu_item_id = $1 and pr.item_id = $2 and pr.basis = 'per_person'`, [ids.unliPork, l.item_id])).qty)
    const on = async () => Number((await t.one<any>(`select qty_on_hand q from item_stock_levels where item_id = $1`, [l.item_id])).q)
    const q0 = await on()
    const rico = await t.pin(ids.kitchenTab, ids.kitchen)
    await t.rpc(ids.kitchenTab.auth, 'return_ticket_line', { p_token: rico, p_line_id: l.id, p_count: 1 })
    expect(await on()).toBeCloseTo(q0 + g, 3)
    expect(Number((await t.one<any>(`select returned_qty from kitchen_ticket_lines where id = $1`, [l.id])).returned_qty)).toBe(1)
    await expectCode(t.rpc(ids.kitchenTab.auth, 'return_ticket_line', { p_token: rico, p_line_id: l.id, p_count: Number(l.qty) }), 'BAD_INPUT')
  })
})

describe('CLOCK-HIDE-1 and BILL-SLIP-2', () => {
  it('with the scanner as the only clock, app clock-in is refused; servers can change guest types', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    await t.db.query(`update branches set settings = settings || '{"pin_clock_disabled": true}'::jsonb where id = $1`, [ids.candon])
    await expectCode(t.rpc(ids.phone1.auth, 'clock_event', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_kind: 'in' }), 'USE_SCANNER')
    const { sid } = await openTable('5')
    await t.rpc(ids.phone1.auth, 'swap_guest_type', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_from: ids.regular, p_to: ids.senior, p_count: 1 })
    expect(Number((await t.one<any>(`select pax_count from session_pax where session_id = $1 and discount_type_id = $2`, [sid, ids.senior])).pax_count)).toBe(1)
  })
})

describe('TAKEOUT-DISC-1 discount per item', () => {
  it('re-prices one item with a discount; the unlimited package line is refused', async () => {
    const { ben, sid } = await openTable('5')
    const addon = await t.one<any>(`select id from menu_items where branch_id = $1 and is_active and item_type not in ('unli_package','fee') and coalesce(choice_grams, 0) = 0 and price > 0 and not lunch_only order by price desc limit 1`, [ids.candon])
    await t.rpc(ids.phone1.auth, 'post_order_lines', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ menu_item_id: addon.id, qty: 1 }] })
    const l = await t.one<any>(`select id, net_amount from order_lines where session_id = $1 and menu_item_id = $2 and status = 'active'`, [sid, addon.id])
    await t.rpc(ids.phone1.auth, 'set_line_discount', { p_client_uuid: uuid(), p_token: ben, p_line_id: l.id, p_discount_type_id: ids.senior })
    const l2 = await t.one<any>(`select net_amount, discount_type_id from order_lines where id = $1`, [l.id])
    expect(l2.discount_type_id).toBe(ids.senior)
    expect(Number(l2.net_amount)).toBeLessThan(Number(l.net_amount))
    const pkg = await t.one<any>(`select id from order_lines where session_id = $1 and menu_item_id = $2 and status = 'active'`, [sid, ids.unliPork])
    await expectCode(t.rpc(ids.phone1.auth, 'set_line_discount', { p_client_uuid: uuid(), p_token: ben, p_line_id: pkg.id, p_discount_type_id: ids.senior }), 'BAD_INPUT')
  })
})

describe('OPEN-RACE-1', () => {
  it('a second open on the same table is refused', async () => {
    const { ben } = await openTable('5')
    const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and label = '5'`, [ids.candon])).id
    await expectCode(t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: uuid(),
      p_table_ids: [tid], p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: 3 }], p_override: null }), 'TABLE_BUSY')
  })
})

describe('SLIP-2 and DAYREP-1', () => {
  it('expenses past the ₱1,000 petty cash come from sales; the day shift report adds the shifts', async () => {
    const carlo = await t.pin(ids.counter, ids.cashier)
    await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0 })
    const sh = await t.one<any>(`select id from cash_shifts where closed_at is null`)
    await t.db.query(`insert into user_branch_roles(user_id, branch_id, role) values ($1, $2, 'supervisor')`, [ids.cashier.id, ids.candon])
    const ov = async () => (await t.rpc(ids.counter.auth, 'verify_pin', { p_device_id: ids.counter.id, p_user_id: ids.cashier.id, p_pin: ids.cashier.pin, p_purpose: 'override' })).token
    await t.rpc(ids.counter.auth, 'cash_move', { p_token: carlo, p_shift_id: sh.id, p_kind: 'expense', p_amount: 800, p_purpose: 'ice and water', p_override: await ov() })
    // EXPENSE-2: past the ₱1,000 petty cash, the rest comes out of sales (no block)
    const x = await t.rpc(ids.counter.auth, 'cash_move', { p_token: carlo, p_shift_id: sh.id, p_kind: 'expense', p_amount: 300, p_purpose: 'charcoal', p_override: await ov() })
    expect([Number(x.from_petty), Number(x.from_sales)]).toEqual([200, 100])
    expect(Number((await t.one<any>(`select cash_out from cash_shifts where id = $1`, [sh.id])).cash_out)).toBe(100)
    const e = await t.rpc(ids.counter.auth, 'get_cash_endorsement', { p_shift_id: sh.id }, carlo)
    expect(Number(e.replenish_petty)).toBe(1100)   // less replenish = all expenses
    expect(Number(e.replenish_take)).toBe(1000)    // taken from the drawer to refill petty cash
    expect(Number(e.petty_left)).toBe(0)
    const day = await t.one<any>(`select app.business_date($1) d`, [ids.candon])
    const rep = await t.rpc(ids.counter.auth, 'get_day_shift_report', { p_branch: ids.candon, p_date: day.d }, carlo)
    expect(rep.shifts.length).toBe(1)
    expect(rep.cash_drawer).toBeTruthy()
    expect(Number(rep.open_shifts)).toBe(1)
  })
})

describe('REPLENISH-1', () => {
  it('a replenish already taken out of the drawer is not a short', async () => {
    const carlo = await t.pin(ids.counter, ids.cashier)
    await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 1000 })
    const sh = await t.one<any>(`select id from cash_shifts where closed_at is null`)
    await t.db.query(`insert into user_branch_roles(user_id, branch_id, role) values ($1, $2, 'supervisor')`, [ids.cashier.id, ids.candon])
    const ov = (await t.rpc(ids.counter.auth, 'verify_pin', { p_device_id: ids.counter.id, p_user_id: ids.cashier.id, p_pin: ids.cashier.pin, p_purpose: 'override' })).token
    await t.rpc(ids.counter.auth, 'cash_move', { p_token: carlo, p_shift_id: sh.id, p_kind: 'expense', p_amount: 394, p_purpose: 'ice and charcoal', p_override: ov })
    // drawer had 1,000; 394 taken out to refill petty cash before counting → 606 counted
    await t.rpc(ids.counter.auth, 'close_cash_shift', { p_token: carlo, p_shift_id: sh.id, p_counted_cash: 606, p_replenished: true })
    const c = await t.one<any>(`select over_short, counted_cash, replenished_out from cash_shifts where id = $1`, [sh.id])
    expect(Number(c.over_short)).toBe(0); expect(Number(c.counted_cash)).toBe(1000); expect(c.replenished_out).toBe(true)
  })
})

describe('CASH-4 close preview', () => {
  it('shows the replenish and warns only when the count is short by about the replenish; never returns expected cash', async () => {
    const carlo = await t.pin(ids.counter, ids.cashier)
    await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 1000 })
    const sh = await t.one<any>(`select id from cash_shifts where closed_at is null`)
    await t.db.query(`insert into user_branch_roles(user_id, branch_id, role) values ($1, $2, 'supervisor')`, [ids.cashier.id, ids.candon])
    const ov = (await t.rpc(ids.counter.auth, 'verify_pin', { p_device_id: ids.counter.id, p_user_id: ids.cashier.id, p_pin: ids.cashier.pin, p_purpose: 'override' })).token
    await t.rpc(ids.counter.auth, 'cash_move', { p_token: carlo, p_shift_id: sh.id, p_kind: 'expense', p_amount: 560, p_purpose: 'Water refill', p_override: ov })
    const p0 = await t.rpc(ids.counter.auth, 'close_preview', { p_token: carlo, p_shift_id: sh.id })
    expect(Number(p0.replenish)).toBe(560); expect(p0.items[0].purpose).toBe('Water refill'); expect(p0.expected).toBeUndefined()
    // full drawer counted (1,000): no warning; replenish taken out first (440): warning; a different short (900): no warning
    expect((await t.rpc(ids.counter.auth, 'close_preview', { p_token: carlo, p_shift_id: sh.id, p_counted: 1000 })).looks_taken_out).toBe(false)
    expect((await t.rpc(ids.counter.auth, 'close_preview', { p_token: carlo, p_shift_id: sh.id, p_counted: 440 })).looks_taken_out).toBe(true)
    expect((await t.rpc(ids.counter.auth, 'close_preview', { p_token: carlo, p_shift_id: sh.id, p_counted: 443 })).looks_taken_out).toBe(true)
    expect((await t.rpc(ids.counter.auth, 'close_preview', { p_token: carlo, p_shift_id: sh.id, p_counted: 900 })).looks_taken_out).toBe(false)
    const e = await t.rpc(ids.counter.auth, 'close_cash_shift', { p_token: carlo, p_shift_id: sh.id, p_counted_cash: 1000 })
    expect(e).toBeTruthy()
    const slip = await t.rpc(ids.counter.auth, 'get_cash_endorsement', { p_shift_id: sh.id }, carlo)
    expect(Number(slip.counted_cash)).toBe(1000); expect(Number(slip.replenish_take)).toBe(560); expect(Number(slip.cash_to_turn_over)).toBe(1000 - 1000 - 560)   // total − starting float − replenish
  })
})

describe('ROUND-RULE-1 per-station rounds', () => {
  it('a kitchen order still cooking does not block dispatch items; a second kitchen order waits', async () => {
    const { ben, sid } = await openTable('5')
    const [egg, side] = (await t.db.query<any>(`select id from items where branch_id = $1 and is_refillable and is_active and not is_meat order by name limit 2`, [ids.candon])).rows
    await t.db.query(`update items set station = 'kitchen' where id = $1`, [egg.id])
    await t.db.query(`update items set station = 'dispatch' where id = $1`, [side.id])
    const send = (id: string) => t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ item_id: id, plates: 1 }] })
    await send(egg.id)                                  // round 1 → kitchen, not served
    const r2 = await send(side.id)                      // round 2 → dispatch: allowed
    expect(r2.round_no).toBe(2)
    await expectCode(send(egg.id), 'PREV_NOT_SERVED')   // another kitchen order waits
    await expectCode(send(side.id), 'PREV_NOT_SERVED')  // dispatch now busy too
    const sess = await t.rpc(ids.phone1.auth, 'get_session', { p_session_id: sid })
    expect(sess.pending_stations.map((p: any) => p.station).sort()).toEqual(['dispatch', 'kitchen'])
  })
})

describe('SETPAX-1', () => {
  it('a sets table opens with no headcount; its guests are the sets ordered', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and label = '5'`, [ids.candon])).id
    const sid = uuid()
    await t.clock(manila('2026-12-05 12:00'))
    await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid,
      p_table_ids: [tid], p_package_id: null, p_pax: [], p_override: null })
    const set = await t.one<any>(`select id from menu_items where branch_id = $1 and item_type = 'set_meal' and is_active and coalesce(choice_grams, 0) = 0 limit 1`, [ids.candon]).catch(() => null)
    if (!set) return
    await t.rpc(ids.phone1.auth, 'post_order_lines', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ menu_item_id: set.id, qty: 3 }] })
    const s = await t.rpc(ids.phone1.auth, 'get_session', { p_session_id: sid })
    expect(Number(s.pax_total)).toBe(3)
  })
})

describe('TABLE-FIX-1 move and cancel', () => {
  it('moves an open bill to a free table; cancels an empty table freely and an ordered one only with a manager PIN', async () => {
    const { ben, sid } = await openTable('3')
    const t5 = (await t.one<any>(`select id from dining_tables where branch_id = $1 and label = '5'`, [ids.candon])).id
    const r = await t.rpc(ids.phone1.auth, 'move_session', { p_token: ben, p_session_id: sid, p_to_table: t5 })
    expect(r.table).toBe('5')
    expect((await t.one<any>(`select table_ids from table_sessions where id = $1`, [sid])).table_ids).toEqual([t5])
    // moving onto a busy table is refused
    const { sid: sid2 } = await openTable('3')
    await expectCode(t.rpc(ids.phone1.auth, 'move_session', { p_token: ben, p_session_id: sid2, p_to_table: t5 }), 'TABLE_BUSY')
    // the first serving alone isn't "ordered": cancel without PIN, stock back
    const stock0 = Number((await t.one<any>(`select coalesce(sum(qty_delta),0) s from stock_movements where branch_id = $1`, [ids.candon])).s)
    await t.rpc(ids.phone1.auth, 'cancel_session', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid2, p_reason: 'wrong table' })
    expect((await t.one<any>(`select status from table_sessions where id = $1`, [sid2])).status).toBe('voided')
    expect(Number((await t.one<any>(`select coalesce(sum(qty_delta),0) s from stock_movements where branch_id = $1`, [ids.candon])).s)).toBeGreaterThanOrEqual(stock0)
    // with a refill round, a manager PIN is needed
    const m = await meatItem()
    await t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ item_id: m.id, plates: 1 }] })
    await expectCode(t.rpc(ids.phone1.auth, 'cancel_session', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_reason: 'wrong table' }), 'NEEDS_MANAGER')
  })
})

describe('ADD-TABLE-1 add and remove a table', () => {
  it('joins a free table to an open check, refuses a busy one, and takes it off again as "to clean"', async () => {
    const { ben, sid } = await openTable('3')
    const lab = async (l: string) => (await t.one<any>(`select id from dining_tables where branch_id = $1 and label = $2`, [ids.candon, l])).id
    const t5 = await lab('5'), t3 = await lab('3')
    const r = await t.rpc(ids.phone1.auth, 'add_session_table', { p_token: ben, p_session_id: sid, p_table_id: t5 })
    expect(r.tables).toBe('3 & 5')
    expect((await t.one<any>(`select table_ids from table_sessions where id = $1`, [sid])).table_ids).toEqual([t3, t5])
    expect((await t.one<any>(`select status from dining_tables where id = $1`, [t5])).status).not.toBe('free')
    await expectCode(t.rpc(ids.phone1.auth, 'add_session_table', { p_token: ben, p_session_id: sid, p_table_id: t5 }), 'BAD_INPUT')   // already on it
    const { sid: other } = await openTable('6')
    await expectCode(t.rpc(ids.phone1.auth, 'add_session_table', { p_token: ben, p_session_id: other, p_table_id: t5 }), 'TABLE_BUSY')
    const x = await t.rpc(ids.phone1.auth, 'remove_session_table', { p_token: ben, p_session_id: sid, p_table_id: t5 })
    expect(x.tables).toBe('3')
    expect((await t.one<any>(`select status from dining_tables where id = $1`, [t5])).status).toBe('dirty')
    await expectCode(t.rpc(ids.phone1.auth, 'remove_session_table', { p_token: ben, p_session_id: sid, p_table_id: t3 }), 'BAD_INPUT')  // last table stays
  })
})
