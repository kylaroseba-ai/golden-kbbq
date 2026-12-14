// Dec 7 Taft answers: MENU-2 typed prices, PAY-1 reference, DISC-2 group discount, CASH-0 blind close, CASH-1 endorsement.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => { t = await makeDb(); await t.clock(manila('2026-12-05 18:00')) })
const expectCode = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({ code })

const open = async (token: string, table: string, pax: object[]) => {
  const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and label = $2`, [ids.candon, table])).id
  const sid = uuid()
  await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: token, p_branch: ids.candon, p_session_id: sid,
    p_table_ids: [tid], p_package_id: ids.unliPork, p_pax: pax, p_override: null })
  return sid
}

describe('MENU-2 typed price', () => {
  it('an EXTRA item needs the price typed at order and still takes its plate off stock', async () => {
    const kimchi = (await t.one<{ id: string }>(`select id from items where branch_id = $1 and name ilike 'kimchi%' and grams_per_plate is not null limit 1`, [ids.candon])).id
    const extra = (await t.one<{ id: string }>(`insert into menu_items(branch_id, name, item_type, price, open_price) values ($1, 'Extra Kimchi', 'add_on', 0, true) returning id`, [ids.candon])).id
    await t.one(`insert into portion_rules(branch_id, menu_item_id, item_id, qty, basis) values ($1, $2, $3, 43.7, 'per_unit') returning id`, [ids.candon, extra, kimchi])
    const ben = await t.pin(ids.phone1, ids.server1)
    const sid = await open(ben, '1', [{ discount_type_id: ids.regular, pax_count: 2 }])
    const post = (lines: object[]) => t.rpc(ids.phone1.auth, 'post_order_lines', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: lines })
    await expectCode(post([{ menu_item_id: extra, qty: 1 }]), 'PRICE_REQUIRED')
    const before = Number((await t.one<any>(`select coalesce(sum(qty_delta),0) q from stock_movements where item_id = $1`, [kimchi])).q)
    await post([{ menu_item_id: extra, qty: 2, price: '35' }])
    const line = await t.one<any>(`select * from order_lines where session_id = $1 and menu_item_id = $2`, [sid, extra])
    expect(Number(line.unit_price)).toBe(35)
    expect(Number(line.net_amount)).toBe(70)
    const after = Number((await t.one<any>(`select coalesce(sum(qty_delta),0) q from stock_movements where item_id = $1`, [kimchi])).q)
    expect(Math.round((before - after) * 10) / 10).toBe(87.4)
  })
})

describe('PAY-1 reference', () => {
  it('GCash needs at least the last 4 digits of the reference', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const carlo = await t.pin(ids.counter, ids.cashier)
    await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0 })
    const sid = await open(ben, '2', [{ discount_type_id: ids.regular, pax_count: 2 }])
    const pay = (ref: string) => t.rpc(ids.counter.auth, 'settle_bill', { p_client_uuid: uuid(), p_token: carlo, p_session_id: sid,
      p_terminal_id: ids.terminal, p_payments: [{ method: 'gcash', amount: 998, reference_no: ref }] })
    await expectCode(pay('123'), 'REFERENCE_REQUIRED')
    await pay('4821')
  })
})

describe('DISC-2 group discount', () => {
  it('counts only guests with no other discount; Senior/PWD keep theirs', async () => {
    for (const [n, pct, sort] of [[4, 0.05, 20], [6, 0.07, 21], [10, 0.10, 22]]) {
      await t.one(`insert into discount_types(branch_id, name, kind, value, group_min_pax, sort_order) values ($1, $2, 'percent', $3, $4, $5) returning id`,
        [ids.candon, `Group ${n}+`, pct, n, sort])
    }
    const ben = await t.pin(ids.phone1, ids.server1)
    const carlo = await t.pin(ids.counter, ids.cashier)
    const sid = await open(ben, '3', [{ discount_type_id: ids.regular, pax_count: 8 }, { discount_type_id: ids.senior, pax_count: 1 }])
    // GROUP-SLIP-1: servers can apply it too (before Print bill)
    await t.rpc(ids.phone1.auth, 'set_group_discount', { p_token: ben, p_session_id: sid, p_on: true })
    await t.rpc(ids.phone1.auth, 'set_group_discount', { p_token: ben, p_session_id: sid, p_on: false })
    const on = await t.rpc(ids.counter.auth, 'set_group_discount', { p_token: carlo, p_session_id: sid, p_on: true })
    expect(on.group_discount).toBe('Group 6+')                    // 9 guests, 1 senior → 8 count → 7%
    expect(Number(on.group_guests)).toBe(8)
    expect(Number(on.total)).toBe(8 * 464.07 + 356.43)            // 499 × 0.93 = 464.07; senior 356.43
    const off = await t.rpc(ids.counter.auth, 'set_group_discount', { p_token: carlo, p_session_id: sid, p_on: false })
    expect(Number(off.total)).toBe(8 * 499 + 356.43)
    const small = await open(ben, '4', [{ discount_type_id: ids.regular, pax_count: 3 }, { discount_type_id: ids.senior, pax_count: 1 }])
    await expectCode(t.rpc(ids.counter.auth, 'set_group_discount', { p_token: carlo, p_session_id: small, p_on: true }), 'GROUP_TOO_SMALL')
  })
})

describe('CASH-0 / CASH-1 cash shift', () => {
  it('blind count, reasons on cash moves, bill/coin count, endorsement and manager sign-off', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const carlo = await t.pin(ids.counter, ids.cashier)
    const shift = await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0,
      p_change_fund: 2100, p_petty_cash_fund: 1000 })
    const sid = await open(ben, '5', [{ discount_type_id: ids.regular, pax_count: 2 }])
    await t.rpc(ids.counter.auth, 'settle_bill', { p_client_uuid: uuid(), p_token: carlo, p_session_id: sid, p_terminal_id: ids.terminal,
      p_payments: [{ method: 'cash', amount: 1000 }] })                  // 998 cash sale, change 2
    // the cashier doesn't see cash sales while the shift is open
    const os = await t.rpc(ids.counter.auth, 'get_open_shift', { p_terminal_id: ids.terminal }, carlo)
    expect(os.cash_sales).toBeUndefined()
    expect(os.expected_cash).toBeUndefined()
    const move = (kind: string, amount: number, purpose: string, ovr?: string) =>
      t.rpc(ids.counter.auth, 'cash_move', { p_token: carlo, p_shift_id: shift.id, p_kind: kind, p_amount: amount, p_purpose: purpose, p_override: ovr ?? null })
    await expectCode(move('cash_in', 100, ''), 'PURPOSE_REQUIRED')
    await expectCode(move('cash_out', 100, 'Change for supplier'), 'NEEDS_MANAGER')
    await expectCode(move('expense', 245, 'Staff meal'), 'NEEDS_MANAGER')
    const mgr = await t.pin(ids.counter, ids.manager, 'override')
    await move('expense', 245, 'Staff meal', mgr)
    await move('cash_in', 100, 'Extra coins from manager')
    await expectCode(t.rpc(ids.counter.auth, 'approve_cash_shift', { p_token: carlo, p_shift_id: shift.id }), 'BAD_INPUT')   // still open
    // bill and coin count = 1,000 + 50 + 20 + 20 + 5 + 1 + 1 = 1,097 (expected 0 + 998 + 100 = 1,098 → short 1)
    await t.rpc(ids.counter.auth, 'close_cash_shift', { p_token: carlo, p_shift_id: shift.id,
      p_denominations: { '1000': 1, '50': 1, '20': 2, '5': 1, '1': 2 }, p_endorsed_to: ids.cashier.id, p_endorsed_change_fund: 2100,
      p_endorsed_petty_cash: 755, p_notes: 'ok' })
    await expectCode(t.rpc(ids.counter.auth, 'approve_cash_shift', { p_token: carlo, p_shift_id: shift.id }), 'NEEDS_MANAGER')
    const mgr2 = await t.pin(ids.counter, ids.manager, 'override')
    await t.rpc(ids.counter.auth, 'approve_cash_shift', { p_token: carlo, p_shift_id: shift.id, p_override: mgr2 })
    const recent = await t.rpc(ids.counter.auth, 'list_recent_shifts', { p_terminal_id: ids.terminal }, carlo)
    expect(recent[0].signed).toBe(true)
    const f = await t.rpc(ids.counter.auth, 'get_cash_endorsement', { p_shift_id: shift.id }, carlo)
    expect(Number(f.counted_cash)).toBe(1097)
    expect(Number(f.over_short)).toBe(-1)
    expect(Number(f.pos_sales)).toBe(998)
    expect(Number(f.cash_sales)).toBe(998)
    expect(Number(f.expenses_total)).toBe(245)
    expect(Number(f.replenish_petty)).toBe(245)
    expect(Number(f.change_fund)).toBe(2100)
    expect(f.moves.map((m: any) => m.kind)).toEqual(['expense', 'cash_in'])
    expect(f.moves[0].approved_by).toBeTruthy()
    expect(f.approved_by).toBeTruthy()
    expect(f.endorsed_to).toBeTruthy()
  })
})

describe('FS-2 / TICKET-2 first-serving kitchen ticket', () => {
  it('a ticket-only line reaches its station without touching stock; dips carry their plate group', async () => {
    const egg = (await t.one<{ id: string }>(`update items set station = 'kitchen' where branch_id = $1 and name = 'Steam Egg' returning id`, [ids.candon])).id
    const dips = await t.one<any>(`select array_agg(id) ids from items where branch_id = $1 and name in ('Samjang Dip Sauce','Bulgogi Dip Sauce','Hot Dip Sauce')`, [ids.candon])
    await t.one(`update items set plate_group = 'Dip plate' where id = any($1::uuid[]) returning 1`, [dips.ids])
    const rules = [{ item_id: egg, qty: 50, basis: 'per_table' }, { label: 'Kimchi Soup', station: 'kitchen', qty: 1, basis: 'per_table' },
      ...dips.ids.map((id: string) => ({ item_id: id, qty: 5.733, basis: 'per_table' }))]
    await expectCode(t.rpc(ids.manager.auth, 'set_first_serving', { p_package_id: ids.unliPork, p_rules: [{ label: 'Kimchi Soup', qty: 1, basis: 'per_table' }] }), 'BAD_INPUT')
    const fs = await t.rpc(ids.manager.auth, 'set_first_serving', { p_package_id: ids.unliPork, p_rules: rules })
    expect(fs.find((r: any) => r.name === 'Kimchi Soup').item_id).toBeNull()
    const before = Number((await t.one<any>(`select count(*) n from stock_movements`)).n)
    const ben = await t.pin(ids.phone1, ids.server1)
    await open(ben, '6', [{ discount_type_id: ids.regular, pax_count: 3 }, { discount_type_id: ids.senior, pax_count: 1 }])
    // egg + 3 dips deducted once for the table (not per pax line); soup deducts nothing
    expect(Number((await t.one<any>(`select count(*) n from stock_movements`)).n) - before).toBe(4)
    const k = await t.rpc(ids.manager.auth, 'get_station_queue', { p_branch: ids.candon, p_station: 'kitchen' })
    const labels = k.tickets[0].lines.map((l: any) => `${Number(l.qty)} ${l.label}`)
    expect(labels).toEqual(expect.arrayContaining(['1 Kimchi Soup (table)', '1 Steam Egg 50 g (table)']))
    const d = await t.rpc(ids.manager.auth, 'get_station_queue', { p_branch: ids.candon, p_station: 'dispatch' })
    expect(d.tickets[0].lines.filter((l: any) => l.plate_group === 'Dip plate').length).toBe(3)
  })
})

describe('CASH-2 day endorsement', () => {
  it('puts the opening and closing shifts on one form, with sales by item for cash vs online', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const carlo = await t.pin(ids.counter, ids.cashier)
    const pay = async (table: string, pax: object[], payments: object[]) => {
      const sid = await open(ben, table, pax)
      await t.rpc(ids.counter.auth, 'settle_bill', { p_client_uuid: uuid(), p_token: carlo, p_session_id: sid, p_terminal_id: ids.terminal, p_payments: payments,
        p_sc_pwd: [{ kind: 'sc', id_number: 'SC-9', full_name: 'Lolo' }] })
    }
    await t.clock(manila('2026-12-05 11:00'))
    const am = await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0,
      p_change_fund: 2100, p_petty_cash_fund: 1000, p_assisted_by: ids.server1.id })
    await t.clock(manila('2026-12-05 12:00'))
    await pay('1', [{ discount_type_id: ids.regular, pax_count: 2 }], [{ method: 'cash', amount: 998 }])
    await t.clock(manila('2026-12-05 14:00'))
    await t.rpc(ids.counter.auth, 'close_cash_shift', { p_token: carlo, p_shift_id: am.id, p_denominations: { '500': 1, '100': 4, '50': 1, '20': 2, '5': 1, '1': 3 },
      p_endorsed_to: ids.cashier.id, p_endorsed_change_fund: 2100, p_endorsed_petty_cash: 1000 })
    const pm = await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0, p_change_fund: 2100, p_petty_cash_fund: 1000 })
    await t.clock(manila('2026-12-05 19:00'))
    await pay('2', [{ discount_type_id: ids.regular, pax_count: 3 }, { discount_type_id: ids.senior, pax_count: 1 }], [{ method: 'gcash', amount: 1853.43, reference_no: '998877' }])
    await pay('3', [{ discount_type_id: ids.regular, pax_count: 2 }], [{ method: 'cash', amount: 500 }, { method: 'maya', amount: 498, reference_no: '5566' }])
    await t.clock(manila('2026-12-05 22:30'))
    await t.rpc(ids.counter.auth, 'close_cash_shift', { p_token: carlo, p_shift_id: pm.id, p_denominations: { '500': 1 } })
    const d = await t.rpc(ids.counter.auth, 'get_day_endorsement', { p_branch: ids.candon, p_date: '2026-12-05' }, carlo)
    expect(d.shifts).toHaveLength(2)
    expect(d.shifts[0]).toMatchObject({ assisted_by: 'Ben Ramos', endorsed_to: 'Carlo Cruz' })
    expect(Number(d.shifts[0].counted_cash)).toBe(998)
    expect(Number(d.shifts[1].pos_sales)).toBe(2851.43)
    const row = (label: string) => d.rows.filter((r: any) => r.label === label)
    expect(row('Unlimited').map((r: any) => [Number(r.cash_qty ?? 0), Number(r.online_qty ?? 0), Number(r.split_qty ?? 0)])).toEqual([[2, 3, 2]])
    expect(Number(row('Senior/PWD')[0].online_amount)).toBe(356.43)
  })
})

describe('RES-BADGE-1 reservations badge', () => {
  it('counts pending bookings from today on; past pending ones are listed and closed without a message', async () => {
    const sid = '10000000-0000-0000-0000-000000000001'
    const past = await t.one<any>(`insert into reservations(branch_id, code, customer_name, email, party_size, reserved_for, package_interest, source, status, consent_privacy)
      values ($1, 'GKB-OLD1', 'Old Test', 'old@example.com', 2, '2026-12-03 12:00+08', 'unli', 'web', 'pending', true) returning id`, [sid])
    await t.one(`insert into reservations(branch_id, code, customer_name, email, party_size, reserved_for, package_interest, source, status, consent_privacy)
      values ($1, 'GKB-NEW1', 'New Test', 'new@example.com', 2, '2026-12-06 19:00+08', 'unli', 'web', 'pending', true) returning id`, [sid])
    const before = Number((await t.rpc(ids.manager.auth, 'get_nav_counts', { p_branch: sid })).reservations)
    const list = await t.rpc(ids.manager.auth, 'list_past_pending', { p_branch: sid })
    expect(list.map((r: any) => r.code)).toContain('GKB-OLD1')
    expect(list.map((r: any) => r.code)).not.toContain('GKB-NEW1')
    const msgs = Number((await t.one<any>(`select count(*) n from outbound_messages`)).n)
    await t.rpc(ids.manager.auth, 'close_past_booking', { p_reservation_id: past.id, p_status: 'cancelled' })
    expect(Number((await t.one<any>(`select count(*) n from outbound_messages`)).n)).toBe(msgs)   // no email to the guest
    expect((await t.rpc(ids.manager.auth, 'list_past_pending', { p_branch: sid })).map((r: any) => r.code)).not.toContain('GKB-OLD1')
    // the badge never counted the past one
    expect(Number((await t.rpc(ids.manager.auth, 'get_nav_counts', { p_branch: sid })).reservations)).toBe(before)
    const fut = await t.one<any>(`select id from reservations where code = 'GKB-NEW1'`)
    await expectCode(t.rpc(ids.manager.auth, 'close_past_booking', { p_reservation_id: fut.id, p_status: 'no_show' }), 'BAD_STATE')
  })
})

describe('SHIFT-REQ-1 open shift before settling', () => {
  it('the cashier station needs an open shift to settle; opening tables does not', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const carlo = await t.pin(ids.counter, ids.cashier)
    const sid = await open(ben, '8', [{ discount_type_id: ids.regular, pax_count: 2 }])   // no shift needed to open a table
    const pay = () => t.rpc(ids.counter.auth, 'settle_bill', { p_client_uuid: uuid(), p_token: carlo, p_session_id: sid,
      p_terminal_id: ids.terminal, p_payments: [{ method: 'cash', amount: 998 }] })
    await expectCode(pay(), 'NO_SHIFT')
    await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0 })
    const r = await pay()
    expect(r.invoice_id).toBeTruthy()
  })
})

