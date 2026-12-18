// EXPENSES-1: the monthly expenses sheet — GCash/bank expenses on their own, cash ones from the drawer linked to the shift.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => { t = await makeDb(); await t.clock(manila('2026-12-05 15:00')) })
const expectCode = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({ code })

describe('EXPENSES-1', () => {
  it('records, edits and voids a GCash expense; a cash one from the drawer is also on the shift', async () => {
    const carlo = await t.pin(ids.counter, ids.cashier)
    const shift = await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0 })
    const save = (e: object, o: string | null = null) => t.rpc(ids.counter.auth, 'save_expense', { p_client_uuid: uuid(), p_token: carlo, p_branch: ids.candon, p_e: e, p_override: o })
    await expectCode(save({ pay_method: 'gcash' }), 'BAD_INPUT')                                                  // only the amount is required
    const bare = await save({ amount: 120, pay_method: 'cash' })                                                   // EXPENSES-1b: nothing else needed
    expect(bare).toMatchObject({ category: 'other', particulars: '' })
    const g = await save({ particulars: '1 box vanilla ice cream', place: 'Top Creamery', voucher_no: '43469', pay_method: 'gcash', category: 'supplies', amount: 5000, vat: 535.71, or_no: 'OR-1' })
    expect(g).toMatchObject({ pay_method: 'gcash', category: 'supplies', shift: false })
    const e2 = await save({ id: g.id, particulars: '1 box vanilla ice cream', place: 'Top Creamery', voucher_no: '43469', pay_method: 'gcash', category: 'ingredients', amount: 5000 })
    expect(e2.category).toBe('ingredients')
    // cash from the drawer: a cashier needs a manager PIN, like the shift's Expense button
    await expectCode(save({ particulars: 'Staff meal', pay_method: 'cash', category: 'meal_allowance', amount: 245, shift_id: shift.id }), 'NEEDS_MANAGER')
    const mgr = await t.pin(ids.counter, ids.manager, 'override')
    const c = await save({ particulars: 'Staff meal', place: 'Monumento', voucher_no: '43470', pay_method: 'cash', category: 'meal_allowance', amount: 245, shift_id: shift.id }, mgr)
    expect(c.shift).toBe(true)
    const mv = await t.one<any>(`select kind, amount from cash_moves where id = $1`, [c.cash_move_id])
    expect(mv).toMatchObject({ kind: 'expense' }); expect(Number(mv.amount)).toBe(245)
    // a drawer expense can't change amount here, and can't be voided here
    await expectCode(save({ id: c.id, particulars: 'Staff meal', pay_method: 'cash', category: 'meal_allowance', amount: 300 }), 'BAD_INPUT')
    await expectCode(t.rpc(ids.counter.auth, 'void_expense', { p_token: carlo, p_id: c.id, p_reason: 'wrong' }), 'BAD_INPUT')
    const v = await t.rpc(ids.counter.auth, 'void_expense', { p_token: carlo, p_id: g.id, p_reason: 'typed twice' })
    expect(v.void_reason).toBe('typed twice')
    const list = await t.rpc(ids.counter.auth, 'list_expenses', { p_branch: ids.candon, p_from: '2026-12-01', p_to: '2026-12-31' }, carlo)
    expect(list.map((x: any) => x.voucher_no)).toEqual(['43469', '43470', null])
  })
})
