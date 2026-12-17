// BRIDGE-1: print queue, cash drawer rules, Bridge calls and ZKTeco scan import.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
const bridge = { id: '30000000-0000-0000-0000-000000000099', auth: 'd0000000-0000-0000-0000-000000000099' }
beforeEach(async () => {
  t = await makeDb()
  await t.clock(manila('2026-12-05 18:00'))
  await t.one(`insert into devices(id, branch_id, label, kind, auth_user_id) values ($1, $2, 'GKB Bridge', 'bridge', $3) returning id`,
    [bridge.id, ids.candon, bridge.auth])
})
const expectCode = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({ code })
const receipt = { width: 48, lines: [{ t: 'ORDER SUMMARY', a: 'c', b: true }] }

async function settle(method: string, table: string) {
  const ben = await t.pin(ids.phone1, ids.server1)
  const carlo = await t.pin(ids.counter, ids.cashier)
  const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and label = $2`, [ids.candon, table])).id
  const sid = uuid()
  await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid,
    p_table_ids: [tid], p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: 2 }], p_override: null })
  const r = await t.rpc(ids.counter.auth, 'settle_bill', { p_client_uuid: uuid(), p_token: carlo, p_session_id: sid, p_terminal_id: ids.terminal,
    p_payments: [method === 'cash' ? { method: 'cash', amount: 1000 } : { method, amount: 998, reference_no: '123456' }] })
  return { carlo, invoice: r.invoice_id as string }
}

describe('BRIDGE-1 receipts and the cash drawer', () => {
  it('a cash receipt opens the drawer once; reprints and GCash receipts never do', async () => {
    const carlo = await t.pin(ids.counter, ids.cashier)
    await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0 })
    const cash = await settle('cash', '1')
    const first = await t.rpc(ids.counter.auth, 'enqueue_print', { p_token: cash.carlo, p_branch: ids.candon, p_kind: 'receipt', p_ref_id: cash.invoice, p_payload: receipt })
    expect(first.open_drawer).toBe(true)
    const again = await t.rpc(ids.counter.auth, 'enqueue_print', { p_token: cash.carlo, p_branch: ids.candon, p_kind: 'receipt', p_ref_id: cash.invoice, p_payload: receipt })
    expect(again).toMatchObject({ open_drawer: false, reprint: true })
    const gcash = await settle('gcash', '2')
    const g = await t.rpc(ids.counter.auth, 'enqueue_print', { p_token: gcash.carlo, p_branch: ids.candon, p_kind: 'receipt', p_ref_id: gcash.invoice, p_payload: receipt })
    expect(g.open_drawer).toBe(false)

    // only the Bridge takes jobs; it gets them in order and reports back
    await expectCode(t.rpc(ids.counter.auth, 'bridge_next_jobs', {}), 'FORBIDDEN')
    const jobs = await t.rpc(bridge.auth, 'bridge_next_jobs', { p_limit: 10 })
    const rc = jobs.filter((j: any) => j.kind === 'receipt'), store = jobs.filter((j: any) => j.kind === 'store_copy')
    expect(rc.map((j: any) => j.open_drawer)).toEqual([true, false, false])
    // RCPT-2: a store copy for each first print (not for the reprint), never opening the drawer
    expect(store.length).toBe(2)
    expect(store.every((j: any) => !j.open_drawer && j.payload.lines[0].t === '*** STORE COPY ***')).toBe(true)
    await t.rpc(bridge.auth, 'bridge_job_done', { p_job_id: rc[0].id, p_ok: true, p_drawer_opened: true })
    await t.rpc(bridge.auth, 'bridge_job_done', { p_job_id: rc[1].id, p_ok: false, p_error: 'Paper out' })
    const st = await t.rpc(ids.counter.auth, 'get_print_status', { p_ref_id: cash.invoice }, cash.carlo)
    expect(st.map((x: any) => x.status).sort()).toEqual(['printed', 'queued'])   // the failed one waits to be tried again
    expect(st.find((x: any) => x.status === 'queued').error).toBe('Paper out')
  })

  it('a drawer kick that waited more than 2 minutes is dropped; the receipt still prints', async () => {
    const carlo = await t.pin(ids.counter, ids.cashier)
    await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0 })
    const cash = await settle('cash', '3')
    await t.rpc(ids.counter.auth, 'enqueue_print', { p_token: cash.carlo, p_branch: ids.candon, p_kind: 'receipt', p_ref_id: cash.invoice, p_payload: receipt })
    await t.clock(manila('2026-12-05 18:03'))
    const jobs = await t.rpc(bridge.auth, 'bridge_next_jobs', {})
    expect(jobs[0].open_drawer).toBe(false)
  })

  it('Open drawer needs a manager PIN and a reason, and shows on the shift report', async () => {
    const carlo = await t.pin(ids.counter, ids.cashier)
    const shift = await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo, p_terminal_id: ids.terminal, p_opening_float: 0 })
    await expectCode(t.rpc(ids.counter.auth, 'open_drawer', { p_token: carlo, p_branch: ids.candon, p_reason: 'Change for ₱1,000' }), 'NEEDS_MANAGER')
    const mgr = await t.pin(ids.counter, ids.manager, 'override')
    await expectCode(t.rpc(ids.counter.auth, 'open_drawer', { p_token: carlo, p_branch: ids.candon, p_reason: '', p_override: mgr }), 'REASON_REQUIRED')
    await t.rpc(ids.counter.auth, 'open_drawer', { p_token: carlo, p_branch: ids.candon, p_reason: 'Change for ₱1,000', p_override: mgr })
    const rep = await t.rpc(ids.counter.auth, 'get_shift_report', { p_shift_id: shift.id }, carlo)
    expect(rep.drawer_opens).toHaveLength(1)
    expect(rep.drawer_opens[0]).toMatchObject({ reason: 'Change for ₱1,000', approved_by: 'Mara Santos' })
    const jobs = await t.rpc(bridge.auth, 'bridge_next_jobs', {})
    expect(jobs[0]).toMatchObject({ kind: 'drawer', open_drawer: true })
  })

  it('the app sees whether the Bridge is online', async () => {
    await t.rpc(bridge.auth, 'bridge_heartbeat', { p_info: { printer: 'ok', zk: 'ok', version: '1.0' } })
    const s = await t.rpc(ids.manager.auth, 'get_bridge_status', { p_branch: ids.candon })
    expect(s).toMatchObject({ installed: true, online: true })
    expect(s.info.printer).toBe('ok')
    await t.clock(manila('2026-12-05 18:05'))
    expect((await t.rpc(ids.manager.auth, 'get_bridge_status', { p_branch: ids.candon })).online).toBe(false)
  })
})

describe('BRIDGE-1 ZKTeco scans', () => {
  it('maps numbers to people, reads scans by status (not the key), skips repeats', async () => {
    await t.rpc(ids.manager.auth, 'set_zk_number', { p_branch: ids.candon, p_user_id: ids.server1.id, p_number: 7 })
    await t.rpc(ids.manager.auth, 'set_zk_number', { p_branch: ids.candon, p_user_id: ids.admin.id, p_number: 1 })
    await expectCode(t.rpc(ids.manager.auth, 'set_zk_number', { p_branch: ids.candon, p_user_id: ids.server2.id, p_number: 7 }), 'TAKEN')
    await t.rpc(ids.manager.auth, 'set_zk_ignore', { p_branch: ids.candon, p_numbers: [2] })
    const at = (hm: string) => `2026-12-05T${hm}:00+08:00`
    const scans = [
      { zk_number: 7, scanned_at: at('10:00'), punch: 0 },     // in
      { zk_number: 7, scanned_at: at('10:01'), punch: 0 },     // pressed again
      { zk_number: 7, scanned_at: at('14:00'), punch: 0 },     // wrong key: working → read as out (break)
      { zk_number: 7, scanned_at: at('14:05'), punch: 1 },     // within 10 min → repeat
      { zk_number: 7, scanned_at: at('14:35'), punch: 4 },     // OT-In key: back the same day → end of break
      { zk_number: 1, scanned_at: at('10:02'), punch: 0 },     // admin
      { zk_number: 2, scanned_at: at('10:03'), punch: 0 },     // ignore list
      { zk_number: 99, scanned_at: at('10:04'), punch: 0 },    // unknown
    ]
    await t.clock(manila('2026-12-05 15:00'))
    const r = await t.rpc(bridge.auth, 'import_scans', { p_scans: scans, p_source: 'bridge' })
    expect(r).toMatchObject({ new: 8, recorded: 3, flagged: 0, unknown: 1 })
    const again = await t.rpc(bridge.auth, 'import_scans', { p_scans: scans, p_source: 'bridge' })
    expect(again.new).toBe(0)
    const log = await t.rpc(ids.manager.auth, 'get_zk_scans', { p_branch: ids.candon })
    const byNo = (n: number) => log.scans.filter((s: any) => s.zk_number === n).map((s: any) => s.result).sort()
    expect(byNo(7)).toEqual(['duplicate', 'duplicate', 'recorded', 'recorded', 'recorded'])
    expect(byNo(1)).toEqual(['not_timed'])
    expect(byNo(2)).toEqual(['ignored'])
    expect(byNo(99)).toEqual(['unknown'])
    const entries = await t.one<any>(`select string_agg(kind, ',' order by occurred_at) k from time_entries where user_id = $1`, [ids.server1.id])
    expect(entries.k).toBe('in,break_start,break_end')
    // a manager can bring in a USB file; the Bridge's rules apply the same way
    const usb = await t.rpc(ids.manager.auth, 'import_scans', { p_scans: [{ zk_number: 7, scanned_at: at('22:00'), punch: 1 }], p_source: 'usb', p_branch: ids.candon })
    expect(usb.recorded).toBe(1)
    await expectCode(t.rpc(ids.phone1.auth, 'import_scans', { p_scans: [], p_source: 'bridge' }), 'FORBIDDEN')
  })
})

describe('BRIDGE-1c scan start date', () => {
  it('skips scans before the start date (Bridge and USB); the Bridge learns the date with its heartbeat', async () => {
    await t.rpc(ids.manager.auth, 'set_zk_number', { p_branch: ids.candon, p_user_id: ids.server1.id, p_number: 7 })
    await t.rpc(ids.manager.auth, 'set_zk_start', { p_branch: ids.candon, p_date: '2026-12-05' })
    await t.clock(manila('2026-12-05 15:00'))
    const r = await t.rpc(bridge.auth, 'import_scans', { p_source: 'bridge', p_scans: [
      { zk_number: 7, scanned_at: '2026-09-01T10:00:00+08:00', punch: 0 },
      { zk_number: 7, scanned_at: '2026-12-04T23:59:00+08:00', punch: 1 },
      { zk_number: 7, scanned_at: '2026-12-05T10:00:00+08:00', punch: 0 }] })
    expect(r).toMatchObject({ new: 1, recorded: 1, old: 2 })
    expect(Number((await t.one<any>(`select count(*) n from zk_scans where branch_id = $1`, [ids.candon])).n)).toBe(1)
    const usb = await t.rpc(ids.manager.auth, 'import_scans', { p_source: 'usb', p_branch: ids.candon,
      p_scans: [{ zk_number: 7, scanned_at: '2026-11-30T10:00:00+08:00', punch: 0 }] })
    expect(usb.old).toBe(1)
    const hb = await t.rpc(bridge.auth, 'bridge_heartbeat', { p_info: {} })
    expect(new Date(hb.zk_import_from).toISOString()).toBe('2026-12-04T20:00:00.000Z')   // Dec 5, 4:00 AM Manila (start of the business day)
    await t.rpc(ids.manager.auth, 'set_zk_start', { p_branch: ids.candon, p_date: null })
    expect((await t.rpc(bridge.auth, 'bridge_heartbeat', { p_info: {} })).zk_import_from).toBeNull()
  })
})


describe('ZK-BREAK-1 breaks from Check-Out / Check-In', () => {
  const at = (hm: string) => manila(`2026-12-05 ${hm}`)
  const scan = (no: number, hm: string, punch: number) => t.rpc(bridge.auth, 'import_scans', { p_source: 'bridge', p_scans: [{ zk_number: no, scanned_at: at(hm), punch }] })
  const shift = async (user: string, s: string, e: string, brk: number) => {
    const mgr = await t.pin(ids.phone1, ids.manager)
    await t.rpc(ids.phone1.auth, 'upsert_shift', { p_token: mgr, p_branch: ids.candon,
      p_row: { user_id: user, starts_at: at(s), ends_at: at(e), position: 'Server', break_minutes: brk } })
  }
  const kinds = async (user: string) => (await t.one<any>(`select string_agg(kind, ',' order by occurred_at) k from time_entries where user_id = $1`, [user])).k
  const live = async (user: string) => (await t.rpc(ids.manager.auth, 'get_live_shifts', { p_branch: ids.candon })).staff.find((s: any) => s.user_id === user)

  beforeEach(async () => {
    await t.db.query('delete from shift_schedules')
    await t.rpc(ids.manager.auth, 'set_zk_number', { p_branch: ids.candon, p_user_id: ids.server1.id, p_number: 7 })
  })

  it('out then back the same day is a break; the return is never late; boards show "may be on break" meanwhile', async () => {
    await shift(ids.server1.id, '10:00', '20:00', 120)
    await t.clock(at('10:05')); await scan(7, '10:05', 0)
    expect((await t.one<any>(`select late_minutes from time_entries where user_id = $1 and kind = 'in'`, [ids.server1.id])).late_minutes).toBe(5)   // no grace period
    await t.clock(at('15:00')); await scan(7, '15:00', 1)
    await t.clock(at('15:30'))
    let s = await live(ids.server1.id)
    expect(s.status).toBe('away')
    expect(s.away.since).toBeTruthy()
    const mine = await t.rpc(ids.phone1.auth, 'get_my_time', { p_token: await t.pin(ids.phone1, ids.server1), p_branch: ids.candon })
    expect(mine.status).toBe('off'); expect(mine.away.break_minutes).toBe(120)
    await t.clock(at('17:11'))    // 2 h break + 10 min → overdue
    expect((await live(ids.server1.id)).status).toBe('away_overdue')
    await t.clock(at('17:15')); await scan(7, '17:15', 0)
    expect(await kinds(ids.server1.id)).toBe('in,break_start,break_end')
    expect((await t.one<any>(`select count(*)::int n from time_entries where user_id = $1 and late_minutes > 0`, [ids.server1.id])).n).toBe(1)
    await t.clock(at('20:02')); await scan(7, '20:02', 1)
    await t.clock(at('20:30'))
    s = await live(ids.server1.id)
    expect(s.status).toBe('done')            // end of shift = went home, not "may be on break"
    expect(s.away).toBeNull()
  })

  it('the tablet "Time in" after a same-day time-out is "Back from break"', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const clock = (kind: string) => t.rpc(ids.phone1.auth, 'clock_event', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_kind: kind })
    await t.clock(at('11:00')); await clock('in')
    await t.clock(at('14:00')); await clock('out')
    await t.clock(at('14:20')); expect((await live(ids.server1.id)).status).toBe('away')   // no schedule: may be on break until closing
    await t.clock(at('15:00')); const r = await clock('in')
    expect(r.status).toBe('working')
    expect(await kinds(ids.server1.id)).toBe('in,break_start,break_end')
  })

  it('a scan on the next business day is a new time in', async () => {
    await t.clock(at('22:00')); await scan(7, '22:00', 0)
    await t.clock(at('23:00')); await scan(7, '23:00', 1)
    await t.clock(manila('2026-12-06 10:00'))
    await t.rpc(bridge.auth, 'import_scans', { p_source: 'bridge', p_scans: [{ zk_number: 7, scanned_at: manila('2026-12-06 10:00'), punch: 0 }] })
    expect(await kinds(ids.server1.id)).toBe('in,out,in')
  })
})

describe('RECHECK-1 re-read flagged scans', () => {
  it('records flagged scans of a day with the current rules; leaves recorded ones alone', async () => {
    await t.rpc(ids.manager.auth, 'set_zk_number', { p_branch: ids.candon, p_user_id: ids.server1.id, p_number: 8 })
    const at = (hm: string) => manila(`2026-12-05 ${hm}`)
    // two scans flagged under the old rules (Check-Out pressed to time in)
    await t.db.query(`insert into zk_scans(branch_id, zk_number, scanned_at, punch, source, result, note) values
      ($1, 8, $2, 1, 'bridge', 'flagged', 'Check-out, but not timed in.'), ($1, 8, $3, 1, 'bridge', 'flagged', 'Check-out, but not timed in.')`,
      [ids.candon, at('11:49'), at('15:21')])
    await t.clock(at('16:00'))
    const r = await t.rpc(ids.manager.auth, 'recheck_scans', { p_branch: ids.candon, p_date: '2026-12-05' })
    expect(r).toMatchObject({ rechecked: 2, recorded: 2, flagged: 0 })
    const k = await t.one<any>(`select string_agg(kind, ',' order by occurred_at) k from time_entries where user_id = $1`, [ids.server1.id])
    expect(k.k).toBe('in,out')
    const again = await t.rpc(ids.manager.auth, 'recheck_scans', { p_branch: ids.candon, p_date: '2026-12-05' })
    expect(again.rechecked).toBe(0)
    await expect(t.rpc(ids.phone1.auth, 'recheck_scans', { p_branch: ids.candon, p_date: '2026-12-05' })).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' })
  })
})

describe('ZK-BREAK-1b forgotten time-out', () => {
  const at = (d: string, hm: string) => manila(`2026-12-${d} ${hm}`)
  const scan = (d: string, hm: string, punch: number) => t.rpc(bridge.auth, 'import_scans', { p_source: 'bridge', p_scans: [{ zk_number: 5, scanned_at: at(d, hm), punch }] })
  const kinds = async () => (await t.one<any>(`select string_agg(to_char(occurred_at at time zone 'Asia/Manila', 'DD HH24:MI') || ' ' || kind, ', ' order by occurred_at, created_at) k from time_entries where user_id = $1`, [ids.server1.id])).k
  beforeEach(async () => {
    await t.db.query('delete from shift_schedules')
    await t.rpc(ids.manager.auth, 'set_zk_number', { p_branch: ids.candon, p_user_id: ids.server1.id, p_number: 5 })
    const mgr = await t.pin(ids.phone1, ids.manager)
    for (const d of ['05', '06']) await t.rpc(ids.phone1.auth, 'upsert_shift', { p_token: mgr, p_branch: ids.candon,
      p_row: { user_id: ids.server1.id, starts_at: at(d, '10:00'), ends_at: at(d, '20:00'), position: 'Server', break_minutes: 120 } })
  })

  it('a next-day scan closes the open day at the shift end and starts a new day', async () => {
    await t.clock(at('05', '10:00')); await scan('05', '10:00', 0)
    await t.clock(at('06', '09:55')); await scan('06', '09:55', 0)
    expect(await kinds()).toBe('05 10:00 in, 05 20:00 out, 06 09:55 in')
    const n = await t.one<any>(`select title from notifications where kind = 'scan_flagged' order by created_at desc limit 1`)
    expect(n.title).toContain("didn't time out")
  })

  it('a re-check fills in a forgotten time-out and the next-day time-in in the right order', async () => {
    await t.clock(at('05', '10:00')); await scan('05', '10:00', 0)
    await t.clock(at('05', '14:09')); await scan('05', '14:09', 1)
    await t.clock(at('05', '16:01')); await scan('05', '16:01', 0)
    // flagged under the old rules: 20:27 (Check-In to leave) and the next morning's time-in
    await t.db.query(`insert into zk_scans(branch_id, zk_number, scanned_at, punch, source, result) values ($1, 5, $2, 0, 'bridge', 'flagged'), ($1, 5, $3, 0, 'bridge', 'flagged')`,
      [ids.candon, at('05', '20:27'), at('06', '09:55')])
    // the next day's break was recorded already
    await t.db.query(`insert into time_entries(branch_id, user_id, kind, occurred_at) values ($1, $2, 'break_start', $3), ($1, $2, 'break_end', $4)`,
      [ids.candon, ids.server1.id, at('06', '14:04'), at('06', '16:00')])
    await t.clock(at('06', '17:00'))
    expect((await t.rpc(ids.manager.auth, 'recheck_scans', { p_branch: ids.candon, p_date: '2026-12-05' })).recorded).toBe(1)
    expect((await t.rpc(ids.manager.auth, 'recheck_scans', { p_branch: ids.candon, p_date: '2026-12-06' })).recorded).toBe(1)
    expect(await kinds()).toBe('05 10:00 in, 05 14:09 break_start, 05 16:01 break_end, 05 20:27 out, 06 09:55 in, 06 14:04 break_start, 06 16:00 break_end')
  })

  it('a tablet tap the next day closes yesterday first', async () => {
    const clock = async (kind: string) => t.rpc(ids.phone1.auth, 'clock_event', { p_client_uuid: uuid(), p_token: await t.pin(ids.phone1, ids.server1), p_branch: ids.candon, p_kind: kind })
    await t.clock(at('05', '10:00')); await clock('in')
    await t.clock(at('06', '10:02'))
    const r = await clock('out')
    expect(r.closed_yesterday).toBe(true)
    await clock('in')
    expect(await kinds()).toBe('05 10:00 in, 05 20:00 out, 06 10:02 in')
  })
})

describe('ZK-BREAK-1b repeats', () => {
  it('a re-checked repeat right after a recorded scan is skipped, even when later scans exist', async () => {
    await t.rpc(ids.manager.auth, 'set_zk_number', { p_branch: ids.candon, p_user_id: ids.server1.id, p_number: 5 })
    const at = (hm: string) => manila(`2026-12-05 ${hm}`)
    await t.db.query(`insert into zk_scans(branch_id, zk_number, scanned_at, punch, source, result) values ($1, 5, $2, 0, 'bridge', 'flagged'), ($1, 5, $3, 0, 'bridge', 'flagged')`,
      [ids.candon, at('09:55'), at('09:56')])
    await t.db.query(`insert into time_entries(branch_id, user_id, kind, occurred_at) values ($1, $2, 'break_start', $3)`, [ids.candon, ids.server1.id, at('14:04')])
    await t.clock(at('17:00'))
    const r = await t.rpc(ids.manager.auth, 'recheck_scans', { p_branch: ids.candon, p_date: '2026-12-05' })
    expect(r).toMatchObject({ rechecked: 2, recorded: 1, flagged: 0 })
  })
})

describe('Dismiss a scan', () => {
  it('a manager dismisses a flagged scan with a reason', async () => {
    const at = manila('2026-12-05 16:01')
    await t.db.query(`insert into zk_scans(branch_id, zk_number, scanned_at, punch, source, result) values ($1, 4, $2, 0, 'bridge', 'flagged')`, [ids.candon, at])
    await expect(t.rpc(ids.manager.auth, 'dismiss_scan', { p_branch: ids.candon, p_zk_number: 4, p_scanned_at: at, p_reason: '' })).rejects.toMatchObject({ code: 'REASON_REQUIRED' })
    await t.rpc(ids.manager.auth, 'dismiss_scan', { p_branch: ids.candon, p_zk_number: 4, p_scanned_at: at, p_reason: 'pressed twice' })
    const s = await t.one<any>(`select result, note from zk_scans where zk_number = 4`)
    expect(s.result).toBe('ignored'); expect(s.note).toContain('pressed twice')
  })
})

describe('ZK-CLOSE-1', () => {
  const at = (d: string, hm: string) => manila(`2026-12-${d} ${hm}`)
  beforeEach(async () => {
    await t.db.query('delete from shift_schedules')
    await t.rpc(ids.manager.auth, 'set_zk_number', { p_branch: ids.candon, p_user_id: ids.server1.id, p_number: 4 })
    const mgr = await t.pin(ids.phone1, ids.manager)
    await t.rpc(ids.phone1.auth, 'upsert_shift', { p_token: mgr, p_branch: ids.candon,
      p_row: { user_id: ids.server1.id, starts_at: at('05', '14:00'), ends_at: at('05', '23:00'), position: 'Kitchen', break_minutes: 60 } })
  })
  const kinds = async () => (await t.one<any>(`select string_agg(to_char(occurred_at at time zone 'Asia/Manila', 'DD HH24:MI') || ' ' || kind, ', ' order by occurred_at, created_at) k from time_entries where user_id = $1`, [ids.server1.id])).k

  it('the nightly job closes a forgotten time-out at the shift end', async () => {
    await t.db.query(`insert into time_entries(branch_id, user_id, kind, occurred_at) values ($1, $2, 'in', $3)`, [ids.candon, ids.server1.id, at('05', '14:00')])
    await t.clock(at('06', '04:10'))
    expect((await t.one<any>(`select public.close_open_days() r`)).r.closed).toBe(1)
    expect(await kinds()).toBe('05 14:00 in, 05 23:00 out')
  })

  it("a scan after a manager's end-of-shift time-out is a repeat, not a break", async () => {
    await t.db.query(`insert into time_entries(branch_id, user_id, kind, occurred_at) values ($1, $2, 'in', $3), ($1, $2, 'out', $4)`,
      [ids.candon, ids.server1.id, at('05', '15:12'), at('05', '23:04')])
    await t.clock(at('06', '09:00'))
    await t.rpc(bridge.auth, 'import_scans', { p_source: 'bridge', p_scans: [{ zk_number: 4, scanned_at: at('05', '23:20'), punch: 1 }] })
    expect(await kinds()).toBe('05 15:12 in, 05 23:04 out')
    expect((await t.one<any>(`select result from zk_scans where zk_number = 4`)).result).toBe('duplicate')
  })
})

describe('BILL-SLIP-1 bill slip before bill-out', () => {
  it('a server or cashier prints the bill of an open table; no drawer, table stays open; not after payment', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const tid = (await t.one<{ id: string }>(`select id from dining_tables where branch_id = $1 and label = '5'`, [ids.candon])).id
    const sid = uuid()
    await t.rpc(ids.phone1.auth, 'open_session', { p_client_uuid: uuid(), p_token: ben, p_branch: ids.candon, p_session_id: sid,
      p_table_ids: [tid], p_package_id: ids.unliPork, p_pax: [{ discount_type_id: ids.regular, pax_count: 2 }], p_override: null })
    const j = await t.rpc(ids.phone1.auth, 'enqueue_print', { p_token: ben, p_branch: ids.candon, p_kind: 'bill', p_ref_id: sid, p_payload: receipt })
    expect(j.open_drawer).toBe(false)
    const carlo = await t.pin(ids.counter, ids.cashier)
    await t.rpc(ids.counter.auth, 'enqueue_print', { p_token: carlo, p_branch: ids.candon, p_kind: 'bill', p_ref_id: sid, p_payload: receipt })
    expect((await t.one<any>(`select count(*)::int n from print_jobs where kind = 'bill' and ref_id = $1 and not open_drawer`, [sid])).n).toBe(2)
    expect((await t.one<any>(`select status from table_sessions where id = $1`, [sid])).status).toBe('open')
    await t.one(`update table_sessions set status = 'closed' where id = $1 returning id`, [sid])   // paid
    await expectCode(t.rpc(ids.phone1.auth, 'enqueue_print', { p_token: ben, p_branch: ids.candon, p_kind: 'bill', p_ref_id: sid, p_payload: receipt }), 'NOT_FOUND')
    // servers still can't print receipts
    await expectCode(t.rpc(ids.phone1.auth, 'enqueue_print', { p_token: ben, p_branch: ids.candon, p_kind: 'test', p_ref_id: null, p_payload: receipt }), 'FORBIDDEN')
  })
})

describe('RCPT-3 store copy only', () => {
  it('with receipt_store_only, a paid bill prints one STORE COPY that opens the drawer; a reprint is the normal receipt', async () => {
    await t.db.query(`update branches set settings = settings || '{"receipt_store_only": true}'::jsonb where id = $1`, [ids.candon])
    const carlo0 = await t.pin(ids.counter, ids.cashier)
    await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo0, p_terminal_id: ids.terminal, p_opening_float: 0 })
    const { carlo, invoice } = await settle('cash', '3')
    await t.rpc(ids.counter.auth, 'enqueue_print', { p_token: carlo, p_branch: ids.candon, p_kind: 'receipt', p_ref_id: invoice, p_payload: receipt })
    const jobs = (await t.db.query<any>(`select kind, open_drawer, payload from print_jobs where ref_id = $1 order by created_at`, [invoice])).rows
    expect(jobs.length).toBe(1)
    expect(jobs[0].kind).toBe('receipt'); expect(jobs[0].open_drawer).toBe(true)
    expect(jobs[0].payload.lines[0].t).toBe('*** STORE COPY ***')
    await t.rpc(ids.counter.auth, 'enqueue_print', { p_token: carlo, p_branch: ids.candon, p_kind: 'receipt', p_ref_id: invoice, p_payload: receipt })
    const re = await t.one<any>(`select payload, open_drawer from print_jobs where ref_id = $1 and is_reprint`, [invoice])
    expect(re.payload.lines[0].t).not.toBe('*** STORE COPY ***'); expect(re.open_drawer).toBe(false)
  })
})

describe('PAYFIX-1 fix payment and void & re-bill', () => {
  it('cash → GCash moves the money between totals; void & re-bill reopens the table and a second payment gets a new receipt', async () => {
    const carlo0 = await t.pin(ids.counter, ids.cashier)
    await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo0, p_terminal_id: ids.terminal, p_opening_float: 0 })
    const { carlo, invoice } = await settle('cash', '3')
    const inv = await t.one<any>(`select total, bill_id from invoices where id = $1`, [invoice])
    await expect(t.rpc(ids.counter.auth, 'fix_payment', { p_token: carlo, p_invoice_id: invoice, p_reason: 'paid by gcash',
      p_payments: [{ method: 'gcash', amount: Number(inv.total), reference_no: '5885' }] })).rejects.toMatchObject({ code: 'NEEDS_MANAGER' })
    await t.db.query(`insert into user_branch_roles(user_id, branch_id, role) values ($1, $2, 'supervisor')`, [ids.cashier.id, ids.candon])
    const ov = async () => (await t.rpc(ids.counter.auth, 'verify_pin', { p_device_id: ids.counter.id, p_user_id: ids.cashier.id, p_pin: ids.cashier.pin, p_purpose: 'override' })).token
    await t.rpc(ids.counter.auth, 'fix_payment', { p_token: carlo, p_invoice_id: invoice, p_reason: 'paid by gcash', p_override: await ov(),
      p_payments: [{ method: 'gcash', amount: Number(inv.total), reference_no: '5885' }] })
    const p = await t.one<any>(`select method, reference_no from payments where bill_id = $1`, [inv.bill_id])
    expect(p).toMatchObject({ method: 'gcash', reference_no: '5885' })
    // void & re-bill
    const r = await t.rpc(ids.counter.auth, 'void_and_rebill', { p_token: carlo, p_invoice_id: invoice, p_reason: 'wrong discount', p_override: await ov() })
    expect((await t.one<any>(`select status from table_sessions where id = $1`, [r.session_id])).status).toBe('billing')
    expect(Number((await t.one<any>(`select count(*) n from payments where bill_id = $1`, [inv.bill_id])).n)).toBe(0)
    const again = await t.rpc(ids.counter.auth, 'settle_bill', { p_client_uuid: uuid(), p_token: carlo, p_session_id: r.session_id, p_terminal_id: ids.terminal,
      p_payments: [{ method: 'cash', amount: 1000 }] })
    expect(again.invoice_id).not.toBe(invoice)
    expect((await t.one<any>(`select status from invoices where id = $1`, [invoice])).status).toBe('voided')
    expect(Number((await t.one<any>(`select count(*) n from invoice_corrections`)).n)).toBe(2)
  })
})

describe('Dec 17: VAT on the bill, receipts list, expenses from the drawer', () => {
  it('VAT is 12/112 of the bill; the day list has the receipt; a drawer expense is not Paid out', async () => {
    const carlo0 = await t.pin(ids.counter, ids.cashier)
    const sh = await t.rpc(ids.counter.auth, 'open_cash_shift', { p_token: carlo0, p_terminal_id: ids.terminal, p_opening_float: 0 })
    const { invoice } = await settle('cash', '3')
    const inv = await t.one<any>(`select total, vat_amount, vatable_sales, business_date from invoices where id = $1`, [invoice])
    expect(Number(inv.vat_amount)).toBeCloseTo(Math.round(Number(inv.total) * 12 / 112 * 100) / 100, 2)
    expect(Number(inv.vat_amount) + Number(inv.vatable_sales)).toBeCloseTo(Number(inv.total), 2)
    const day = new Date(inv.business_date).toISOString().slice(0, 10)
    const list = await t.rpc(ids.counter.auth, 'list_receipts', { p_branch: ids.candon, p_date: day }, carlo0)
    expect(list.receipts.map((r: any) => r.id)).toContain(invoice)
    expect(Number(list.by_method.cash)).toBeGreaterThan(0)
    const shiftId = sh.shift_id ?? sh.id ?? (await t.one<any>(`select id from cash_shifts where closed_at is null order by opened_at desc limit 1`)).id
    await t.db.query(`insert into user_branch_roles(user_id, branch_id, role) values ($1, $2, 'supervisor') on conflict do nothing`, [ids.cashier.id, ids.candon])
    const ov = (await t.rpc(ids.counter.auth, 'verify_pin', { p_device_id: ids.counter.id, p_user_id: ids.cashier.id, p_pin: ids.cashier.pin, p_purpose: 'override' })).token
    await t.rpc(ids.counter.auth, 'cash_move', { p_token: carlo0, p_shift_id: shiftId, p_kind: 'expense', p_amount: 1004, p_purpose: 'Water refill', p_override: ov })
    const rep = await t.rpc(ids.counter.auth, 'get_shift_report', { p_shift_id: shiftId }, carlo0)
    expect(Number(rep.cash_drawer.paid_out)).toBe(0)
    expect(Number(rep.cash_drawer.expenses_from_drawer)).toBe(4)
  })
})
