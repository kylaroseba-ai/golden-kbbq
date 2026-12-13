// RES-TABLE-1: tables held for a booking.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => { t = await makeDb(); await t.clock(manila('2026-12-05 17:00')) })

async function booking(name: string, at: string, pax: number) {
  return (await t.one<any>(`insert into reservations(branch_id, code, customer_name, email, party_size, reserved_for, package_interest, source, status, consent_privacy)
    values ($1, $2, $3, 'x@example.com', $4, $5, 'unli', 'phone', 'confirmed', true) returning id`, [ids.candon, 'R' + Math.random().toString(36).slice(2, 7), name, pax, manila(at)])).id
}
const tableIds = async (n: number) => (await t.db.query<any>(`select id from dining_tables where branch_id = $1 and not is_takeout order by sort_order, label limit $2`, [ids.candon, n])).rows.map((r: any) => r.id)

describe('RES-TABLE-1', () => {
  it('holds several tables, blocks a clash, shows on the floor, and seats them merged', async () => {
    const carlo = await t.pin(ids.counter, ids.cashier)
    const [a, b, c] = await tableIds(3)
    const santos = await booking('Santos', '2026-12-05 19:00', 10)
    await t.rpc(ids.counter.auth, 'hold_tables', { p_token: carlo, p_reservation_id: santos, p_table_ids: [a, b] })
    const other = await booking('Reyes', '2026-12-05 20:00', 4)
    await expect(t.rpc(ids.counter.auth, 'hold_tables', { p_token: carlo, p_reservation_id: other, p_table_ids: [b, c] })).rejects.toMatchObject({ code: 'CONFLICT' })
    const floor = await t.rpc(ids.counter.auth, 'get_floor', { p_branch: ids.candon })
    expect(floor.tables.find((x: any) => x.id === b).reservation).toMatchObject({ customer_name: 'Santos', table_ids: [a, b] })
    // a walk-in on a held table during the hold needs a manager
    const ben = await t.pin(ids.phone1, ids.server1)
    const open = (tables: string[], resv: string | null, ovr: string | null = null) => t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon,
      p_session_id: uuid(), p_table_ids: tables, p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: 2 }], p_reservation_id: resv, p_override: ovr })
    await expect(open([a], null)).rejects.toMatchObject({ code: 'HELD' })
    // seating the booking itself works, merged
    await t.clock(manila('2026-12-05 18:55'))
    await open([a, b], santos)
    expect((await t.one<any>(`select status, table_ids from reservations where id = $1`, [santos]))).toMatchObject({ status: 'seated', table_ids: [a, b] })
  })
})

describe('DASH-2 sales overview', () => {
  it('returns today / previous totals, an hourly series and top items', async () => {
    const r = await t.rpc(ids.manager.auth, 'get_sales_overview', { p_branch: ids.candon, p_range: 'today' })
    expect(r.series.length).toBe(14)
    expect(r.now).toHaveProperty('bills'); expect(r.prev).toHaveProperty('net')
    const w = await t.rpc(ids.manager.auth, 'get_sales_overview', { p_branch: ids.candon, p_range: 'week' })
    expect(w.series.length).toBe(7)
  })
})

describe('DASH-3 dashboard', () => {
  it('compares with the previous open day and returns hourly activity and occupancy', async () => {
    await t.db.query(`update branches set settings = settings || '{"closed_weekdays": [0]}'::jsonb where id = $1`, [ids.candon])
    await t.clock(manila('2026-12-07 15:00'))   // a Monday
    const d = await t.rpc(ids.manager.auth, 'get_dashboard_v2', { p_branch: ids.candon })
    expect(d.prev_day).toBe('2026-12-05')       // Saturday, skipping closed Sunday
    expect(d.hourly.length).toBe(14)
    expect(d.occupancy.total).toBeGreaterThan(0)
    expect(Array.isArray(d.activity)).toBe(true)
  })
})
