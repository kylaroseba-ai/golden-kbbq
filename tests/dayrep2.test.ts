// DAYREP-2: cash the opening cashier leaves in the drawer is counted once in the whole-day shift report.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => { t = await makeDb(); await t.clock(manila('2026-12-22 10:16')) })

async function twoShifts(secondFloat: number, secondCount: number) {
  let carlo = await t.pin(ids.counter, ids.cashier)
  const open = async (f: number) => (await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: f, p_petty_cash_fund: 1000 })).id
  const close = (id: string, n: number) => t.rpc(ids.counter.auth, 'close_cash_shift', { p_token: carlo, p_shift_id: id, p_counted_cash: n })
  const a = await open(0); await close(a, 3894)
  await t.clock(manila('2026-12-22 14:03')); carlo = await t.pin(ids.counter, ids.cashier)
  const b = await open(secondFloat); await close(b, secondCount)
  const day = await t.rpc(ids.counter.auth, 'get_day_shift_report', { p_branch: ids.candon, p_date: '2026-12-22' }, carlo)
  const slip = await t.rpc(ids.counter.auth, 'get_cash_endorsement', { p_shift_id: b }, carlo)
  return { cd: day.cash_drawer, slip }
}

describe('DAYREP-2 cash passed between shifts', () => {
  it('counts it once for the day; the closing slip turns over the whole drawer', async () => {
    const { cd, slip } = await twoShifts(3894, 18622)
    expect(Number(cd.actual_cash)).toBe(18622); expect(Number(cd.starting_cash)).toBe(0)
    expect(Number(cd.actual_cash) - Number(cd.expected_cash)).toBeCloseTo(Number(cd.difference), 2)
    expect(Number(slip.cash_to_turn_over)).toBe(18622); expect(Number(slip.carried_in)).toBe(3894)
  })
  it('adds both counts when the first cash was collected, and treats extra starting cash as a float', async () => {
    const none = await twoShifts(0, 5000)
    expect(Number(none.cd.actual_cash)).toBe(8894); expect(Number(none.slip.carried_in)).toBe(0); expect(Number(none.slip.cash_to_turn_over)).toBe(5000)
  })
  it('only the previous count is carried; more starting cash than that stays a float', async () => {
    const more = await twoShifts(4894, 6000)
    expect(Number(more.slip.carried_in)).toBe(3894); expect(Number(more.slip.cash_to_turn_over)).toBe(5000)
    expect(Number(more.cd.starting_cash)).toBe(1000); expect(Number(more.cd.actual_cash)).toBe(6000)
  })
})
