// SPLIT-1: separate checks on one table.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => { t = await makeDb(); await t.clock(manila('2026-12-05 18:00')) })

describe('SPLIT-1', () => {
  it('34 regular + 1 PWD: split 2 guests to a cash check and the PWD to her own; each is paid and printed on its own', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and not is_takeout order by label limit 1`, [ids.candon])).id
    const pwd = (await t.one<any>(`select id from discount_types where branch_id = $1 and kind = 'sc_pwd_vat_exempt' order by name limit 1`, [ids.candon])).id
    const sid = uuid()
    await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid, p_table_ids: [tid],
      p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: 34 }, { discount_type_id: pwd, pax_count: 1 }], p_override: null })
    const total0 = Number((await t.one<any>(`select sum(net_amount) n from order_lines where session_id = $1 and status = 'active'`, [sid])).n)
    const reg = (await t.one<any>(`select id from order_lines where session_id = $1 and discount_type_id = $2`, [sid, ids.regular])).id
    const pw = (await t.one<any>(`select id from order_lines where session_id = $1 and discount_type_id = $2`, [sid, pwd])).id
    const carlo = await t.pin(ids.counter, ids.cashier)
    const b = uuid(), c = uuid()
    const rb = await t.rpc(ids.counter.auth, 'split_session', { p_client_uuid: uuid(), p_token: carlo, p_session_id: sid, p_new_session_id: b, p_label: null, p_lines: [{ line_id: reg, qty: 2 }] })
    expect(rb.label).toBe('B')
    await t.rpc(ids.counter.auth, 'split_session', { p_client_uuid: uuid(), p_token: carlo, p_session_id: sid, p_new_session_id: c, p_label: 'Ana (PWD)', p_lines: [{ line_id: pw }] })
    const tot = async (id: string) => Number((await t.one<any>(`select coalesce(sum(net_amount),0) n from order_lines where session_id = $1 and status = 'active'`, [id])).n)
    expect(Math.round((await tot(sid)) + (await tot(b)) + (await tot(c)))).toBe(Math.round(total0))   // nothing lost
    const pax = async (id: string) => Number((await t.one<any>(`select coalesce(sum(pax_count),0) n from session_pax where session_id = $1`, [id])).n)
    expect([await pax(sid), await pax(b), await pax(c)]).toEqual([32, 2, 1])
    const sess = await t.rpc(ids.counter.auth, 'get_session', { p_session_id: b }, carlo)
    expect(sess.checks.map((x: any) => x.label)).toEqual(['A', 'B', 'Ana (PWD)'])
    expect(sess.table_label).toContain('· B')
    // pay each check
    await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0 })
    const pay = (id: string, payments: any[], sc: any[] = []) => t.rpc(ids.counter.auth, 'settle_bill', { p_client_uuid: uuid(), p_token: carlo, p_session_id: id, p_terminal_id: ids.terminal, p_payments: payments, p_sc_pwd: sc })
    await pay(b, [{ method: 'cash', amount: await tot(b) }])
    expect((await t.one<any>(`select status from dining_tables where id = $1`, [tid])).status).not.toBe('dirty')   // others still open
    await pay(c, [{ method: 'cash', amount: await tot(c) }], [{ kind: 'pwd', full_name: 'Ana', id_number: 'PWD-1' }])
    await pay(sid, [{ method: 'gcash', amount: await tot(sid), reference_no: '123456' }])
    expect((await t.one<any>(`select status from dining_tables where id = $1`, [tid])).status).toBe('dirty')
    expect(Number((await t.one<any>(`select count(*) n from invoices i join bills b on b.id = i.bill_id where b.session_id in ($1, $2, $3)`, [sid, b, c])).n)).toBe(3)
    const rep = await t.rpc(ids.manager.auth, 'report_sales_summary', { p_branch: ids.candon, p_from: '2026-12-05', p_to: '2026-12-05' })
    expect(rep.days[0].sessions).toBe(1)          // one table
    expect(Number(rep.days[0].pax)).toBe(35)
  })

  it('an unpaid check can be merged back', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and not is_takeout order by label limit 1`, [ids.candon])).id
    const sid = uuid()
    await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid, p_table_ids: [tid],
      p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: 4 }], p_override: null })
    const reg = (await t.one<any>(`select id from order_lines where session_id = $1`, [sid])).id
    const carlo = await t.pin(ids.counter, ids.cashier)
    const b = uuid()
    await t.rpc(ids.counter.auth, 'split_session', { p_client_uuid: uuid(), p_token: carlo, p_session_id: sid, p_new_session_id: b, p_label: null, p_lines: [{ line_id: reg, qty: 1 }] })
    await t.rpc(ids.counter.auth, 'merge_check', { p_token: carlo, p_check_id: b })
    expect(Number((await t.one<any>(`select sum(pax_count) n from session_pax where session_id = $1`, [sid])).n)).toBe(4)
    expect(Number((await t.one<any>(`select sum(qty) n from order_lines where session_id = $1 and status = 'active'`, [sid])).n)).toBe(4)
    expect((await t.one<any>(`select status from table_sessions where id = $1`, [b])).status).toBe('voided')
  })
})
