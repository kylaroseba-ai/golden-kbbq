// P1 items and the go-live adjustments from Kyla's answers (Nov 30).
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => { t = await makeDb(); await t.clock(manila('2026-12-05 12:00')) })
const expectCode = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({ code })

describe('F10 access', () => {
  it('servers see only Low / Out, not quantities; Live stock and the Waste log stay with kitchen and managers', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const s = await t.rpc(ids.phone1.auth, 'get_live_stock', { p_branch: ids.candon }, ben)
    expect(s.length).toBeGreaterThan(0)
    expect(s.every((x: any) => x.qty === undefined && x.avg_unit_cost === undefined && x.status)).toBe(true)
    expect(await t.rpc(ids.phone1.auth, 'get_near_expiry', { p_branch: ids.candon }, ben)).toEqual([])
    const rico = await t.pin(ids.kitchenTab, ids.kitchen)
    const k = await t.rpc(ids.kitchenTab.auth, 'get_live_stock', { p_branch: ids.candon }, rico)
    expect(k[0].qty).not.toBeUndefined()
    // leftover waste from a table is still allowed for a server
    const item = s.find((x: any) => x.stage === 'prepared')
    await t.rpc(ids.phone1.auth, 'log_waste', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_item_id: item.item_id, p_qty: 50, p_reason: 'plate_waste' }, ben)
  })

  it('My attendance lists the person’s own days', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    await t.rpc(ids.phone1.auth, 'clock_event', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_kind: 'in' }, ben)
    await t.clock(manila('2026-12-05 20:00'))
    await t.rpc(ids.phone1.auth, 'clock_event', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_kind: 'out' }, ben)
    const a = await t.rpc(ids.phone1.auth, 'get_my_attendance', { p_token: ben, p_branch: ids.candon }, ben)
    expect(a[0].business_date).toBe('2026-12-05')
    expect(Number(a[0].worked_minutes)).toBe(480)
  })
})

describe('F1 solo price', () => {
  it('a manager edits the solo price; a 1-guest table pays it', async () => {
    const m = await t.one<any>(`select * from menu_items where id = $1`, [ids.unliBeef])
    await t.rpc(ids.manager.auth, 'upsert_menu_item', { p_branch: ids.candon, p_row: { ...m, solo_price: '650' } })
    const ben = await t.pin(ids.phone1, ids.server1)
    const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and label = '1'`, [ids.candon])).id
    const sid = uuid()
    await t.clock(manila('2026-12-05 18:00'))
    await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid,
      p_table_ids: [tid], p_package_id: ids.unliBeef, p_pax: [{ discount_type_id: ids.regular, pax_count: 1 }], p_override: null }, ben)
    expect(Number((await t.rpc(ids.phone1.auth, 'preview_bill', { p_session_id: sid })).total)).toBe(650)
    // leaving the price out keeps it; an empty value clears it
    const { solo_price: _drop, ...noSolo } = m
    await t.rpc(ids.manager.auth, 'upsert_menu_item', { p_branch: ids.candon, p_row: noSolo })
    expect(Number((await t.one<any>(`select solo_price from menu_items where id = $1`, [ids.unliBeef])).solo_price)).toBe(650)
    await t.rpc(ids.manager.auth, 'upsert_menu_item', { p_branch: ids.candon, p_row: { ...m, solo_price: '' } })
    expect((await t.one<any>(`select solo_price from menu_items where id = $1`, [ids.unliBeef])).solo_price).toBeNull()
  })
})

describe('F5 booking per branch', () => {
  it('lists each branch with its own packages; a Taft booking lands in Taft with its package', async () => {
    const br = await t.rpc(null, 'public_branches', {})
    const taft = br.find((b: any) => b.code === 'TAFT'), candon = br.find((b: any) => b.code === 'CANDON')
    expect(taft && candon).toBeTruthy()
    const unli = candon.packages.find((p: any) => p.interest === 'unli')
    expect(unli).toBeTruthy()
    // a package from another branch is refused
    const tp = taft.packages[0]
    if (tp) await expectCode(t.rpc(null, 'create_public_reservation', { p_branch_code: 'CANDON', p_booking: { date: '2026-12-07', time: '18:00',
      party_size: 2, package_menu_item_id: tp.id, customer_name: 'Ana', phone: '09171234567', email: 'ana1@example.com', consent_privacy: true } }), 'BAD_INPUT')
    const r = await t.rpc(null, 'create_public_reservation', { p_branch_code: 'CANDON', p_booking: { date: '2026-12-07', time: '18:00',
      party_size: 2, package_menu_item_id: unli.id, customer_name: 'Ana', phone: '09171234567', email: 'ana2@example.com', consent_privacy: true } })
    const row = await t.one<any>('select package_interest, package_menu_item_id from reservations where code = $1', [r.code])
    expect(row.package_interest).toBe('unli')
    expect(row.package_menu_item_id).toBe(unli.id)
    const list = await t.rpc(ids.manager.auth, 'get_reservations', { p_branch: ids.candon, p_from: '2026-12-07', p_to: '2026-12-07' })
    expect(list.find((x: any) => x.code === r.code).package_name).toBe(unli.name)
    // unli hours still apply to the new value
    await expectCode(t.rpc(null, 'create_public_reservation', { p_branch_code: 'CANDON', p_booking: { date: '2026-12-07', time: '21:30',
      party_size: 2, package_menu_item_id: unli.id, customer_name: 'Ana', phone: '09181234567', email: 'ana3@example.com', consent_privacy: true } }), 'SLOT_UNAVAILABLE')
  })
})

describe('F9 stock log', () => {
  it('shows the first serving, refills and deliveries with what caused them; servers cannot open it', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and label = '3'`, [ids.candon])).id
    await t.clock(manila('2026-12-05 18:00'))
    await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: uuid(),
      p_table_ids: [tid], p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: 2 }], p_override: null }, ben)
    const log = await t.rpc(ids.manager.auth, 'list_stock_movements', { p_branch: ids.candon, p_from: '2026-12-01', p_to: '2026-12-31' })
    const fs = log.filter((x: any) => x.type === 'first_serving')
    const rules = await t.one<{ n: number }>(`select count(*)::int n from portion_rules where menu_item_id = $1`, [ids.unliPork])
    if (rules.n > 0) {
      expect(fs.length).toBeGreaterThan(0)
      expect(fs[0].reference).toContain('Table 3')
      expect(Number(fs[0].qty_delta)).toBeLessThan(0)
    }
    const only = await t.rpc(ids.manager.auth, 'list_stock_movements', { p_branch: ids.candon, p_from: '2026-12-01', p_to: '2026-12-31', p_type: 'first_serving' })
    expect(only.length).toBe(fs.length)
    await expectCode(t.rpc(ids.phone1.auth, 'list_stock_movements', { p_branch: ids.candon, p_from: '2026-12-01', p_to: '2026-12-31' }, ben), 'FORBIDDEN')
  })
})

describe('F8 deliveries', () => {
  it('saves several suppliers together, in grams, or nothing if one line is wrong', async () => {
    const rico = await t.pin(ids.kitchenTab, ids.kitchen)
    const raw = (await t.db.query<any>(`select id, name, tracks_expiry, count_unit_factor from items where branch_id = $1 and stage = 'raw' and base_unit = 'g' and is_active order by tracks_expiry, name limit 2`, [ids.candon])).rows
    const sup = (await t.db.query<any>(`select id from suppliers where branch_id = $1 limit 2`, [ids.candon])).rows
    const before = async (id: string) => Number((await t.one<any>(`select coalesce((select qty_on_hand from item_stock_levels where item_id = $1), 0) q`, [id])).q)
    const q0 = await before(raw[0].id)
    const line = (it: any, qty: number) => ({ item_id: it.id, qty, unit_price: 100, expiry_date: it.tracks_expiry ? '2026-12-20' : null })
    const bad = [{ supplier_id: sup[0]?.id ?? null, lines: [line(raw[0], 2)] }, { supplier_id: sup[1]?.id ?? null, lines: [{ item_id: raw[1].id, qty: 0, unit_price: 1 }] }]
    await expectCode(t.rpc(ids.kitchenTab.auth, 'receive_deliveries', { p_client_uuid: uuid(), p_token: rico, p_branch: ids.candon, p_deliveries: bad }, rico), 'BAD_INPUT')
    expect(await before(raw[0].id)).toBe(q0)
    const r = await t.rpc(ids.kitchenTab.auth, 'receive_deliveries', { p_client_uuid: uuid(), p_token: rico, p_branch: ids.candon,
      p_deliveries: [{ supplier_id: sup[0]?.id ?? null, received_at: '2026-12-05T08:00:00+08:00', lines: [line(raw[0], 2.5)] },
                     { supplier_id: sup[1]?.id ?? null, lines: [line(raw[1], 1)] }] }, rico)
    expect(r.count).toBe(2)
    expect(await before(raw[0].id)).toBe(q0 + 2.5 * Number(raw[0].count_unit_factor))
  })
})

describe('F3 reorder workflow', () => {
  it('kitchen lists low items and submits; manager approval waits for every physical check; manager can approve for JD with a note', async () => {
    // make one bought item low, with no par level (it used to be skipped)
    const it = await t.one<any>(`select id, count_unit_factor from items where branch_id = $1 and stage = 'raw' and is_active order by name limit 1`, [ids.candon])
    await t.db.query(`update items set par_level = 0, reorder_level = 999999 where id = $1`, [it.id])
    const rico = await t.pin(ids.kitchenTab, ids.kitchen)
    const k = (name: string, args: object) => t.rpc(ids.kitchenTab.auth, name, { p_token: rico, ...args }, rico)
    const list = await k('generate_reorder_list', { p_branch: ids.candon })
    const line = list.lines.find((x: any) => x.item_id === it.id)
    expect(Number(line.suggested_qty)).toBeGreaterThan(0)
    // running it again adds nothing twice
    const again = await k('generate_reorder_list', { p_branch: ids.candon })
    expect(again.id).toBe(list.id)
    expect(again.lines.length).toBe(list.lines.length)
    expect((await k('add_to_reorder', { p_branch: ids.candon, p_item_id: it.id })).status).toBe('already')
    await k('submit_reorder', { p_list_id: list.id })
    const n = await t.rpc(ids.manager.auth, 'get_notifications', { p_branch: ids.candon })
    expect(n.some((x: any) => x.kind === 'reorder_submitted' && x.ref_id === list.id)).toBe(true)
    // manager can't approve until every line is checked
    await expectCode(t.rpc(ids.manager.auth, 'approve_reorder', { p_list_id: list.id, p_level: 'manager' }), 'NOT_CHECKED')
    for (const x of again.lines) await k('check_reorder_line', { p_list_id: list.id, p_item_id: x.item_id, p_counted_count: 1 })
    const checked = await t.rpc(ids.manager.auth, 'get_reorder_list', { p_list_id: list.id })
    expect(checked.lines.every((x: any) => x.checked_at && x.checked_by_name)).toBe(true)
    await t.rpc(ids.manager.auth, 'approve_reorder', { p_list_id: list.id, p_level: 'manager' })
    // kitchen can no longer change it; a manager approves for JD only with a note
    await expectCode(k('check_reorder_line', { p_list_id: list.id, p_item_id: it.id, p_counted_count: 2 }), 'LOCKED')
    await expectCode(t.rpc(ids.manager.auth, 'approve_reorder_for_owner', { p_list_id: list.id, p_note: ' ' }), 'REASON_REQUIRED')
    const done = await t.rpc(ids.manager.auth, 'approve_reorder_for_owner', { p_list_id: list.id, p_note: 'JD away until Dec 9' })
    expect(done.status).toBe('owner_approved')
    expect(done.owner_away_note).toBe('JD away until Dec 9')
    expect(done.owner_is_owner).toBe(false)
    // servers still can't open reorder lists
    const ben = await t.pin(ids.phone1, ids.server1)
    await expectCode(t.rpc(ids.phone1.auth, 'list_reorder_lists', { p_branch: ids.candon }, ben), 'FORBIDDEN')
  })
})

describe('BOOK-2 email required, mobile optional', () => {
  const book = (extra: object) => t.rpc(null, 'create_public_reservation', { p_branch_code: 'CANDON', p_booking: {
    date: '2026-12-07', time: '18:00', party_size: 2, package_interest: 'unli_pork', customer_name: 'Cora', consent_privacy: true, ...extra } })

  it('books with an email and no mobile; emails only, and the staff alert still has the contact', async () => {
    await t.db.query(`update branches set email = 'reservations@example.com' where id = $1`, [ids.candon])
    const r = await book({ email: ' Cora@Example.com ' })
    const row = await t.one<any>('select id, phone, email from reservations where code = $1', [r.code])
    expect(row.phone).toBeNull()
    expect(row.email).toBe('cora@example.com')
    const staff = await t.one<any>(`select body from outbound_messages where reservation_id = $1 and event = 'staff_new_booking'`, [row.id])
    expect(staff.body).toContain('cora@example.com')
    const cashier = await t.pin(ids.counter, ids.cashier)
    await t.rpc(ids.counter.auth, 'confirm_reservation', { p_token: cashier, p_reservation_id: row.id })
    const ch = (await t.db.query<{ channel: string }>(`select distinct channel from outbound_messages where reservation_id = $1 and event = 'confirmed'`, [row.id])).rows
    expect(ch.map((c) => c.channel)).toEqual(['email'])
  })

  it('needs a valid email; a mobile, when given, must be a PH mobile', async () => {
    await expectCode(book({ phone: '09171234567' }), 'BAD_EMAIL')
    await expectCode(book({ email: 'not-an-email' }), 'BAD_EMAIL')
    await expectCode(book({ email: 'cora@example.com', phone: '12345' }), 'BAD_PHONE')
    const r = await book({ email: 'cora2@example.com', phone: '0917 123 4567' })
    const row = await t.one<any>('select phone from reservations where code = $1', [r.code])
    expect(row.phone).toBe('639171234567')
  })

  it('limits each email to 3 bookings an hour', async () => {
    for (let i = 0; i < 3; i++) await book({ email: 'same@example.com' })
    await expectCode(book({ email: 'SAME@example.com' }), 'RATE_LIMIT')
  })
})

describe('LUNCH-1 set meals any time', () => {
  it('set meals and bowls are ordered and booked any time the branch is open; only lunch-only items keep 11–3', async () => {
    const server = await t.pin(ids.phone1, ids.server1)
    await t.clock(manila('2026-12-05 19:00'))
    const s = uuid()
    const tbl = await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 order by label limit 1 offset 7`, [ids.candon])
    const regular = await t.one<{ id: string }>(`select id from discount_types where branch_id = $1 and kind = 'none'`, [ids.candon])
    await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: server, p_branch: ids.candon, p_session_id: s,
      p_table_ids: [tbl.id], p_package_id: null, p_pax: [{ discount_type_id: regular.id, pax_count: 2 }], p_reservation_id: null,
      p_occurred_at: new Date().toISOString(), p_override: null })
    // a bowl at 7 PM is fine now
    await t.rpc(ids.phone1.auth, 'post_order_lines', { p_client_uuid: uuid(), p_token: server, p_session_id: s, p_lines: [{ menu_item_id: ids.bulgogiBowl, qty: 1 }] })
    // ticking "lunch only" brings the window back
    await t.db.query('update menu_items set lunch_only = true where id = $1', [ids.bulgogiBowl])
    await expectCode(t.rpc(ids.phone1.auth, 'post_order_lines', { p_client_uuid: uuid(), p_token: server, p_session_id: s,
      p_lines: [{ menu_item_id: ids.bulgogiBowl, qty: 1 }] }), 'TIME_WINDOW')

    // booking: set meals are 'set' (any open hour); the lunch-only bowl is 'lunch'
    await t.clock(manila('2026-12-05 12:00'))
    const pk = (await t.rpc(null, 'public_branches', {})).find((b: any) => b.code === 'CANDON').packages
    const bowl = pk.find((p: any) => p.id === ids.bulgogiBowl)
    const other = pk.find((p: any) => p.interest === 'set')
    expect(bowl.interest).toBe('lunch')
    expect(other).toBeTruthy()
    const book = (id: string, time: string, email: string) => t.rpc(null, 'create_public_reservation', { p_branch_code: 'CANDON', p_booking: {
      date: '2026-12-07', time, party_size: 2, package_menu_item_id: id, customer_name: 'Dee', email, consent_privacy: true } })
    const r = await book(other.id, '19:00', 'dee1@example.com')
    expect((await t.one<any>('select package_interest from reservations where code = $1', [r.code])).package_interest).toBe('set')
    await expectCode(book(bowl.id, '19:00', 'dee2@example.com'), 'SLOT_UNAVAILABLE')
    await book(bowl.id, '12:00', 'dee3@example.com')
  })
})
