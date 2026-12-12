// DISC-3: Senior/PWD rounding as on Taft's discount sheet.
import { describe, expect, it } from 'vitest'
import { ids, makeDb } from './harness'

describe('DISC-3 Senior/PWD price', () => {
  it('uses 28.57% off rounded to the centavo when the branch has the sheet rate; the legal formula otherwise', async () => {
    const t = await makeDb()
    const price = async (p: number) => t.one<any>(`select net, discount, vat, exempt from app.price_line($1, $2, 1, $3, false)`, [ids.candon, p, ids.senior])
    expect(Number((await price(649)).net)).toBe(463.57)
    await t.db.query(`update branches set settings = settings || '{"sc_pwd_discount_rate": 0.2857}'::jsonb where id = $1`, [ids.candon])
    const a = await price(649), b = await price(749)
    expect([Number(a.net), Number(a.discount), Number(a.vat), Number(a.exempt)]).toEqual([463.58, 185.42, 0, 463.58])
    expect([Number(b.net), Number(b.discount)]).toEqual([535.01, 213.99])
  })
})
