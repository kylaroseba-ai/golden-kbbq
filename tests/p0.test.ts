// P0 fixes from Kyla's TEST feedback (B1–B9).
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => { t = await makeDb(); await t.clock(manila('2026-12-05 12:00')) })
const expectCode = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({ code })

describe('B9 booking messages', () => {
  it('a booking is saved even when its messages fail, and a cashier can retry a failed message', async () => {
    const r = await t.rpc(null, 'create_public_reservation', { p_branch_code: 'CANDON', p_booking: { date: '2026-12-06', time: '18:00',
      party_size: 4, package_interest: 'unli_pork', customer_name: 'Ana', phone: '09171234567', consent_privacy: true } })
    const res = (await t.one<{ id: string }>('select id from reservations where code = $1', [r.code])).id
    expect(res).toBeTruthy()
    await t.rpc(ids.manager.auth, 'confirm_reservation', { p_reservation_id: res })
    // what send-messages does when SMS isn't set up yet
    await t.db.query(`update outbound_messages set status = 'failed', error = 'Not sent: SMS is not set up yet' where reservation_id = $1`, [res])
    const list = await t.rpc(ids.manager.auth, 'get_reservations', { p_branch: ids.candon, p_from: '2026-12-06', p_to: '2026-12-06' })
    const msg = list.find((x: any) => x.id === res).messages.find((m: any) => m.event === 'confirmed')
    expect(msg.status).toBe('failed')
    expect(msg.id).toBeTruthy()
    const carlo = await t.pin(ids.counter, ids.cashier)
    await t.rpc(ids.counter.auth, 'retry_message', { p_token: carlo, p_message_id: msg.id }, carlo)
    expect((await t.one<{ status: string }>('select status from outbound_messages where id = $1', [msg.id])).status).toBe('queued')
    await expectCode(t.rpc(ids.counter.auth, 'retry_message', { p_token: carlo, p_message_id: msg.id }, carlo), 'BAD_INPUT')
  })
})

describe('B1 cashier shift', () => {
  it('opens and closes on the cashier station; other devices and missing stations get a clear error', async () => {
    const carlo = await t.pin(ids.counter, ids.cashier)
    await expectCode(t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: uuid(), p_opening_float: 2000 }, carlo), 'NO_TERMINAL')
    const s = await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 2000 }, carlo)
    const closed = await t.rpc(ids.counter.auth, 'close_cash_shift', { p_token: carlo, p_shift_id: s.id, p_counted_cash: 2000 }, carlo)
    expect(closed.shift_id).toBe(s.id)
    const report = await t.rpc(ids.counter.auth, 'get_shift_report', { p_shift_id: s.id }, carlo)
    expect(Number(report.cash_drawer.difference)).toBe(0)
    // a server phone is not the cashier station
    const mara = await t.pin(ids.phone1, ids.manager)
    await expectCode(t.rpc(ids.phone1.auth, 'open_cash_shift', { p_token: mara, p_terminal_id: ids.terminal, p_opening_float: 2000 }, mara), 'WRONG_DEVICE')
    // a manager on a personal login may open it
    await t.rpc(ids.manager.auth, 'open_cash_shift', { p_terminal_id: ids.terminal, p_opening_float: 1000 })
  })
})

const openTable = async (token: string, device: { auth: string }, label: string, pax: number, pkg = ids.unliPork) => {
  const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and label = $2`, [ids.candon, label])).id
  const sid = uuid()
  await t.rpc(device.auth, 'open_session', { p_client_uuid: uuid(), p_token: token, p_branch: ids.candon, p_session_id: sid,
    p_table_ids: [tid], p_package_id: pkg, p_pax: [{ discount_type_id: ids.regular, pax_count: pax }] }, token)
  return sid
}

describe('B4 kitchen partial serve', () => {
  it('serving 4 of 6 lines leaves 2 open, and the next round waits until every line is served', async () => {
    await t.clock(manila('2026-12-05 18:00'))
    const ben = await t.pin(ids.phone1, ids.server1)
    const sid = await openTable(ben, ids.phone1, '3', 4)
    const refill = async () => {
      const meats = await t.db.query<{ id: string }>(`select i.id from items i join package_refill_items p on p.item_id = i.id
        where p.package_id = $1 and i.is_meat and i.is_active order by i.name limit 3`, [ids.unliPork])
      const sides = await t.db.query<{ id: string }>(`select i.id from items i join package_refill_items p on p.item_id = i.id
        where p.package_id = $1 and not i.is_meat and i.is_active order by i.name limit 3`, [ids.unliPork])
      return t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid,
        p_lines: [...meats.rows, ...sides.rows].map((r) => ({ item_id: r.id, plates: 1 })) }, ben)
    }
    const r1 = await refill()
    const lines = (await t.db.query<{ id: string; is_meat: boolean }>(`select id, is_meat from kitchen_ticket_lines where ticket_id = $1 order by is_meat desc`, [r1.ticket_id])).rows
    expect(lines.length).toBe(6)
    const kim = await t.pin(ids.kitchenTab, ids.kitchen)
    // all 3 meat lines + 1 side served
    await t.rpc(ids.kitchenTab.auth, 'mark_ticket_served', { p_token: kim, p_ticket_id: r1.ticket_id, p_line_ids: lines.slice(0, 4).map((l) => l.id) }, kim)
    const open = await t.one<{ n: number }>(`select count(*)::int n from kitchen_ticket_lines where ticket_id = $1 and served_at is null`, [r1.ticket_id])
    expect(open.n).toBe(2)
    expect((await t.one<{ status: string }>('select status from kitchen_tickets where id = $1', [r1.ticket_id])).status).toBe('partially_served')
    await expectCode(refill(), 'PREV_NOT_SERVED')
    await t.rpc(ids.kitchenTab.auth, 'mark_ticket_served', { p_token: kim, p_ticket_id: r1.ticket_id, p_line_ids: lines.slice(4).map((l) => l.id) }, kim)
    expect((await t.one<{ status: string }>('select status from refill_rounds where id = $1', [r1.round_id])).status).toBe('served')
    await refill()
  })
})

describe('B6 admin across branches', () => {
  it('admin reaches every branch (and new ones); managers stay in their own branch', async () => {
    const who = await t.rpc(ids.admin.auth, 'whoami')
    expect(who.branches.map((b: any) => b.code).sort()).toEqual(['CANDON', 'TAFT'])
    expect((await t.rpc(ids.admin.auth, 'get_dashboard', { p_branch: ids.taft })).business_date).toBeTruthy()
    // same dashboard data as the owner
    const a = await t.rpc(ids.admin.auth, 'get_dashboard', { p_branch: ids.candon })
    const o = await t.rpc(ids.owner.auth, 'get_dashboard', { p_branch: ids.candon })
    expect(a).toEqual(o)
    // other roles stay limited
    await expectCode(t.rpc(ids.manager.auth, 'get_dashboard', { p_branch: ids.taft }), 'FORBIDDEN')
    await expectCode(t.rpc(ids.manager.auth, 'get_live_stock', { p_branch: ids.taft }), 'FORBIDDEN')
    await expectCode(t.rpc(ids.taftManager.auth, 'get_live_stock', { p_branch: ids.candon }), 'FORBIDDEN')
    // row-level security: the Candon manager's readable branches
    await t.db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [ids.manager.auth])
    const mine = await t.db.query<{ b: string }>('select app.my_branches() b')
    expect(mine.rows.map((r) => r.b)).toEqual([ids.candon])
    // a new branch reaches admins automatically
    await t.db.query(`insert into branches(organization_id, code, name) select organization_id, 'NEW', 'New branch' from branches limit 1`)
    const who2 = await t.rpc(ids.admin.auth, 'whoami')
    expect(who2.branches.map((b: any) => b.code)).toContain('NEW')
  })
})

describe('B5 waste log list', () => {
  it('waste from Live Stock (expired batch) and from the form both appear in one list', async () => {
    const batch = await t.one<{ id: string; item_id: string }>(`select b.id, b.item_id from stock_batches b where b.branch_id = $1 and b.qty_remaining > 0 limit 1`, [ids.candon])
    await t.rpc(ids.admin.auth, 'waste_expired_batch', { p_client_uuid: uuid(), p_batch_id: batch.id })
    await t.rpc(ids.admin.auth, 'log_waste', { p_client_uuid: uuid(), p_branch: ids.candon, p_item_id: batch.item_id, p_qty: 10, p_reason: 'plate_waste' })
    const list = await t.rpc(ids.admin.auth, 'list_waste', { p_branch: ids.candon, p_from: '2026-12-01', p_to: '2026-12-31' })
    expect(list.map((w: any) => w.reason).sort()).toEqual(['expired', 'plate_waste'])
    expect(list.find((w: any) => w.reason === 'expired').logged_by).toBe('Kyla (Admin)')
    // servers see the list without peso values
    const ben = await t.pin(ids.phone1, ids.server1)
    const s = await t.rpc(ids.phone1.auth, 'list_waste', { p_branch: ids.candon, p_from: '2026-12-01', p_to: '2026-12-31' }, ben)
    expect(s[0].value).toBeNull()
  })
})

describe('B3 add to reorder', () => {
  it('adds an item to the draft list once, with a suggested quantity', async () => {
    const it = await t.one<{ id: string; par_level: string }>(`select id, par_level from items where branch_id = $1 and stage = 'raw' and par_level > 0 limit 1`, [ids.candon])
    const a = await t.rpc(ids.owner.auth, 'add_to_reorder', { p_branch: ids.candon, p_item_id: it.id })
    expect(a.status).toBe('added')
    expect(Number(a.suggested_qty)).toBeGreaterThan(0)
    const b = await t.rpc(ids.manager.auth, 'add_to_reorder', { p_branch: ids.candon, p_item_id: it.id })
    expect(b.status).toBe('already')
    expect(b.list_id).toBe(a.list_id)
    const list = await t.rpc(ids.manager.auth, 'get_reorder_list', { p_list_id: a.list_id })
    expect(list.lines.filter((l: any) => l.item_id === it.id).length).toBe(1)
    const ben = await t.pin(ids.phone1, ids.server1)
    await expectCode(t.rpc(ids.phone1.auth, 'add_to_reorder', { p_token: ben, p_branch: ids.candon, p_item_id: it.id }, ben), 'FORBIDDEN')
  })
})

describe('B8 PIN rules', () => {
  it('PINs are exactly 4 digits', async () => {
    await expectCode(t.rpc(ids.manager.auth, 'set_pin', { p_branch: ids.candon, p_user_id: ids.server1.id, p_pin: '12345' }), 'BAD_PIN')
    await t.rpc(ids.manager.auth, 'set_pin', { p_branch: ids.candon, p_user_id: ids.server1.id, p_pin: '4321' })
  })

  it('10 wrong PINs on one device within 10 minutes lock the whole device; a manager can unlock it', async () => {
    await t.clock(manila('2026-12-05 18:00'))
    const people = [ids.cashier, ids.server1, ids.server2, ids.kitchen]
    let last: any
    for (let i = 0; i < 10; i++) {
      last = await t.rpc(ids.phone1.auth, 'verify_pin', { p_device_id: ids.phone1.id, p_user_id: people[i % 4].id, p_pin: '0000', p_purpose: 'session' })
    }
    expect(last.error).toBe('DEVICE_LOCKED')
    // even the right PIN of someone else is refused now
    await expectCode(t.pin(ids.phone1, ids.manager), 'DEVICE_LOCKED')
    // other devices are unaffected
    await t.pin(ids.phone2, ids.server1)
    const dev = (await t.rpc(ids.manager.auth, 'list_devices', { p_branch: ids.candon })).find((d: any) => d.id === ids.phone1.id)
    expect(dev.pin_locked_until).toBeTruthy()
    await t.rpc(ids.manager.auth, 'unlock_device', { p_device_id: ids.phone1.id })
    await t.pin(ids.phone1, ids.manager)
  })
})

describe('B2 new table ticket and first serving', () => {
  const level = async (name: string) => Number((await t.one<{ q: string }>(`select l.qty_on_hand q from item_stock_levels l join items i on i.id = l.item_id
    where i.branch_id = $1 and i.name = $2`, [ids.candon, name])).q)
  const itemId = async (name: string) => (await t.one<{ id: string }>(`select id from items where branch_id = $1 and name = $2`, [ids.candon, name])).id

  it('with no rules yet, opening a table still sends a "New table" ticket to Dispatch', async () => {
    await t.clock(manila('2026-12-05 18:00'))
    const ben = await t.pin(ids.phone1, ids.server1)
    await openTable(ben, ids.phone1, '1', 4)
    const kim = await t.pin(ids.kitchenTab, ids.kitchen)
    const q = await t.rpc(ids.kitchenTab.auth, 'get_station_queue', { p_branch: ids.candon, p_station: 'dispatch' }, kim)
    const tk = q.tickets.find((x: any) => x.title.startsWith('New table'))
    expect(tk.title).toContain('4 pax')
    expect(tk.lines.map((l: any) => l.label)).toEqual(['Prepare first serving'])
  })

  it('first-serving rules deduct per person or per table and list on the ticket', async () => {
    await t.clock(manila('2026-12-05 18:00'))
    const sam = await itemId('Samgyupsal'), kim = await itemId('Kimchi (served side dish)')
    await expectCode(t.rpc(ids.manager.auth, 'set_first_serving', { p_package_id: ids.unliPork, p_rules: [{ item_id: sam, qty: 80, basis: 'per_unit' }] }), 'BAD_INPUT')
    const rules = await t.rpc(ids.manager.auth, 'set_first_serving', { p_package_id: ids.unliPork,
      p_rules: [{ item_id: sam, qty: 80, basis: 'per_person' }, { item_id: kim, qty: 200, basis: 'per_table' }] })
    expect(rules.length).toBe(2)
    const sam0 = await level('Samgyupsal'), kim0 = await level('Kimchi (served side dish)')
    const ben = await t.pin(ids.phone1, ids.server1)
    // 3 regular + 1 kid: per-person counts every guest, per-table counts once
    const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and label = '2'`, [ids.candon])).id
    const sid = uuid()
    await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid, p_table_ids: [tid],
      p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: 3 }, { discount_type_id: ids.kids, pax_count: 1 }] }, ben)
    expect(sam0 - await level('Samgyupsal')).toBe(320)
    expect(kim0 - await level('Kimchi (served side dish)')).toBe(200)
    const tk = await t.one<{ id: string; title: string }>(`select id, title from kitchen_tickets where session_id = $1 and source = 'table_open'`, [sid])
    const lines = (await t.db.query<{ label: string; qty: string }>(`select label, qty from kitchen_ticket_lines where ticket_id = $1 order by is_meat desc`, [tk.id])).rows
    expect(lines.map((l) => [l.label, Number(l.qty)])).toEqual([['Samgyupsal 80 g each', 4], ['Kimchi (served side dish) 200 g (table)', 1]])
    // the first serving doesn't block refill Round 1
    await t.rpc(ids.phone1.auth, 'post_refill_round', { p_client_uuid: uuid(), p_token: ben, p_session_id: sid, p_lines: [{ item_id: sam, plates: 1 }] }, ben)
  })
})
