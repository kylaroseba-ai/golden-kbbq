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
