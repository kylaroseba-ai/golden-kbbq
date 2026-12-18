// PUSH-1: a phone saves its push subscription with the alert kinds it wants, and can remove it.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb } from './harness'

const expectCode = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({ code })

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => { t = await makeDb() })

describe('PUSH-1', () => {
  it('saves the subscription with its kinds, updates them, rejects a bad address, and removes it', async () => {
    const sub = { p_token: null, p_branch: ids.candon, p_endpoint: 'https://push.example.com/abc', p_keys: { p256dh: 'k', auth: 'a' } }
    await t.rpc(ids.manager.auth, 'set_push_subscription', { ...sub, p_kinds: ['reservation_new', 'stock_out'] })
    let row = await t.one<any>(`select kinds, user_id from push_subscriptions where endpoint = $1`, [sub.p_endpoint])
    expect(row.kinds).toEqual(['reservation_new', 'stock_out'])
    expect(row.user_id).toBeTruthy()
    await t.rpc(ids.manager.auth, 'set_push_subscription', { ...sub, p_kinds: ['staff_late'] })
    row = await t.one<any>(`select kinds, (select count(*) from push_subscriptions) n from push_subscriptions where endpoint = $1`, [sub.p_endpoint])
    expect(row.kinds).toEqual(['staff_late']); expect(Number(row.n)).toBe(1)
    await expectCode(t.rpc(ids.manager.auth, 'set_push_subscription', { ...sub, p_endpoint: 'http://bad', p_kinds: null }), 'BAD_INPUT')
    await t.rpc(ids.manager.auth, 'remove_push_subscription', { p_endpoint: sub.p_endpoint })
    expect(Number((await t.one<any>(`select count(*) n from push_subscriptions`)).n)).toBe(0)
  })
})
