// Time clock and shift schedule.
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila, uuid } from './harness'

let t: Awaited<ReturnType<typeof makeDb>>
beforeEach(async () => {
  t = await makeDb()
  await t.db.query('delete from shift_schedules')   // seed has a schedule relative to the real date
  await t.clock(manila('2026-12-05 09:00'))
})
const clock = (token: string, kind: string) =>
  t.rpc(ids.phone1.auth, 'clock_event', { p_client_uuid: uuid(), p_token: token, p_branch: ids.candon, p_kind: kind })

describe('time clock', () => {
  it('records late time-in, breaks and worked hours; live board shows status', async () => {
    const mgr = await t.pin(ids.phone1, ids.manager)
    for (const [u, s, e] of [[ids.server1.id, '14:00', '23:00'], [ids.server2.id, '15:00', '23:00'], [ids.cashier.id, '13:00', '22:00']]) {
      await t.rpc(ids.phone1.auth, 'upsert_shift', { p_token: mgr, p_branch: ids.candon,
        p_row: { user_id: u, starts_at: manila(`2026-12-05 ${s}`), ends_at: manila(`2026-12-05 ${e}`), position: 'Server' } })
    }
    const ben = await t.pin(ids.phone1, ids.server1)
    await t.clock(manila('2026-12-05 14:22'))
    const r = await clock(ben, 'in')
    expect(r.late_minutes).toBe(22)
    await expect(clock(ben, 'in')).rejects.toMatchObject({ code: 'ALREADY_IN' })
    await t.clock(manila('2026-12-05 17:30')); await clock(ben, 'break_start')
    await t.clock(manila('2026-12-05 18:00')); await clock(ben, 'break_end')
    await t.clock(manila('2026-12-05 20:22'))
    const live = await t.rpc(ids.manager.auth, 'get_live_shifts', { p_branch: ids.candon, p_date: '2026-12-05' })
    const b = live.staff.find((s: any) => s.user_id === ids.server1.id)
    expect(b.status).toBe('late')
    expect(Number(b.worked_minutes)).toBe(6 * 60 - 30)
    // Liza scheduled 15:00, never timed in → absent; Carlo too
    expect(live.staff.find((s: any) => s.user_id === ids.server2.id).status).toBe('absent')
    expect(live.counts.working).toBe(1)
    expect(live.counts.absent).toBe(2)
    expect(Number((await t.one<{ n: string }>(`select count(*) n from notifications where kind = 'staff_late'`)).n)).toBe(1)
    // time out from a break closes the break first
    await clock(ben, 'break_start')
    await t.clock(manila('2026-12-05 20:52')); await clock(ben, 'out')
    const me = await t.rpc(ids.phone1.auth, 'get_my_time', { p_token: ben, p_branch: ids.candon })
    expect(me.status).toBe('off')
    expect(me.entries_today.map((e: any) => e.kind)).toEqual(['in', 'break_start', 'break_end', 'break_start', 'break_end', 'out'])
    const rep = await t.rpc(ids.manager.auth, 'report_attendance', { p_branch: ids.candon, p_from: '2026-12-05', p_to: '2026-12-05' })
    const row = rep.find((x: any) => x.staff === 'Ben Ramos')
    expect(Number(row.worked_hours)).toBe(5.5)
    expect(Number(row.scheduled_hours)).toBe(8)
    expect(row.times_late).toBe(1)
  })

  it('only managers edit schedules; overlapping shifts are refused', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    const row = { user_id: ids.server1.id, starts_at: manila('2026-12-06 14:00'), ends_at: manila('2026-12-06 23:00') }
    await expect(t.rpc(ids.phone1.auth, 'upsert_shift', { p_token: ben, p_branch: ids.candon, p_row: row })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await t.rpc(ids.manager.auth, 'upsert_shift', { p_branch: ids.candon, p_row: row })
    await expect(t.rpc(ids.manager.auth, 'upsert_shift', { p_branch: ids.candon,
      p_row: { ...row, starts_at: manila('2026-12-06 20:00'), ends_at: manila('2026-12-07 01:00') } })).rejects.toMatchObject({ code: 'OVERLAP' })
  })

  it('a missed time-out is corrected by a manager with a note', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    await clock(ben, 'in')
    await expect(t.rpc(ids.manager.auth, 'manager_time_entry', { p_branch: ids.candon, p_user_id: ids.server1.id, p_kind: 'out',
      p_at: manila('2026-12-05 17:00'), p_note: '' })).rejects.toMatchObject({ code: 'REASON_REQUIRED' })
    await t.rpc(ids.manager.auth, 'manager_time_entry', { p_branch: ids.candon, p_user_id: ids.server1.id, p_kind: 'out',
      p_at: manila('2026-12-05 17:00'), p_note: 'Forgot to time out' })
    expect((await t.rpc(ids.phone1.auth, 'get_my_time', { p_token: ben, p_branch: ids.candon })).status).toBe('off')
  })
})

describe('SCHED-1b shifts added after a time-in', () => {
  it('links the time-in and works out late minutes; editing the start updates them', async () => {
    const ben = await t.pin(ids.phone1, ids.server1)
    await t.clock(manila('2026-12-05 15:12')); await clock(ben, 'in')
    const mgr = await t.pin(ids.phone1, ids.manager)
    const s = await t.rpc(ids.phone1.auth, 'upsert_shift', { p_token: mgr, p_branch: ids.candon,
      p_row: { user_id: ids.server1.id, starts_at: manila('2026-12-05 14:00'), ends_at: manila('2026-12-05 23:00'), position: 'Kitchen' } })
    const e = async () => t.one<any>(`select late_minutes, schedule_id from time_entries where user_id = $1 and kind = 'in'`, [ids.server1.id])
    expect(await e()).toMatchObject({ late_minutes: 72, schedule_id: s.id })
    await t.rpc(ids.phone1.auth, 'upsert_shift', { p_token: mgr, p_branch: ids.candon,
      p_row: { id: s.id, user_id: ids.server1.id, starts_at: manila('2026-12-05 15:30'), ends_at: manila('2026-12-05 23:00'), position: 'Kitchen' } })
    expect((await e()).late_minutes).toBe(0)
    expect(Number((await t.one<{ n: string }>(`select count(*) n from notifications where kind = 'staff_late'`)).n)).toBe(0)
  })
})

describe('ATT-PAY-1a day sheet', () => {
  const ins = (kind: string, hm: string, d = '05') => t.db.query(`insert into time_entries(branch_id, user_id, kind, occurred_at) values ($1, $2, $3, $4)`,
    [ids.candon, ids.server1.id, kind, manila(`2026-12-${d} ${hm}`)])
  const shift = async (s: string, e: string, brk: number) => {
    const mgr = await t.pin(ids.phone1, ids.manager)
    await t.rpc(ids.phone1.auth, 'upsert_shift', { p_token: mgr, p_branch: ids.candon,
      p_row: { user_id: ids.server1.id, starts_at: manila(`2026-12-05 ${s}`), ends_at: manila(`2026-12-05 ${e}`), position: 'Server', break_minutes: brk } })
  }
  const sheet = async () => (await t.rpc(ids.manager.auth, 'get_day_sheet', { p_branch: ids.candon, p_date: '2026-12-05' })).staff.find((x: any) => x.user_id === ids.server1.id)

  it('works out hours, late, OT from staying late and unused break, and the manager approves it', async () => {
    await shift('10:00', '20:00', 120)
    await ins('in', '10:05'); await ins('break_start', '15:00'); await ins('break_end', '16:00'); await ins('out', '20:30')
    await t.db.query(`update time_entries set late_minutes = 5 where kind = 'in'`)
    await t.clock(manila('2026-12-05 21:00'))
    const d = await sheet()
    expect(d).toMatchObject({ worked_minutes: 565, break_minutes: 60, late_minutes: 5, undertime_minutes: 0, ot_minutes: 90, ot_after_shift: 30, ot_unused_break: 60, night_minutes: 0 })
    await expect(t.rpc(ids.manager.auth, 'decide_ot', { p_branch: ids.candon, p_user: ids.server1.id, p_date: '2026-12-05', p_status: 'approved', p_minutes: 60 }))
      .rejects.toMatchObject({ code: 'REASON_REQUIRED' })
    await t.rpc(ids.manager.auth, 'decide_ot', { p_branch: ids.candon, p_user: ids.server1.id, p_date: '2026-12-05', p_status: 'approved', p_minutes: 60, p_reason: 'only 1 h asked' })
    expect((await sheet()).ot_approved_minutes).toBe(60)
  })

  it('counts night differential and undertime on a closing shift', async () => {
    await shift('14:00', '23:00', 60)
    await ins('in', '14:00'); await ins('break_start', '18:00'); await ins('break_end', '19:00'); await ins('out', '22:45')
    await t.clock(manila('2026-12-06 01:00'))
    const d = await sheet()
    expect(d).toMatchObject({ night_minutes: 45, undertime_minutes: 15, ot_minutes: 0, late_minutes: 0 })
  })
})

describe('JD-4 / JD-5', () => {
  it('overtime counts in full 30-minute blocks', async () => {
    const mgr = await t.pin(ids.phone1, ids.manager)
    await t.rpc(ids.phone1.auth, 'upsert_shift', { p_token: mgr, p_branch: ids.candon,
      p_row: { user_id: ids.server1.id, starts_at: manila('2026-12-05 10:00'), ends_at: manila('2026-12-05 20:00'), position: 'Server', break_minutes: 120 } })
    for (const [k, hm] of [['in', '10:00'], ['break_start', '15:00'], ['break_end', '16:00'], ['out', '20:45']])
      await t.db.query(`insert into time_entries(branch_id, user_id, kind, occurred_at) values ($1, $2, $3, $4)`, [ids.candon, ids.server1.id, k, manila(`2026-12-05 ${hm}`)])
    await t.clock(manila('2026-12-05 21:00'))
    const d = (await t.rpc(ids.manager.auth, 'get_day_sheet', { p_branch: ids.candon, p_date: '2026-12-05' })).staff.find((x: any) => x.user_id === ids.server1.id)
    expect(d).toMatchObject({ ot_after_shift: 45, ot_unused_break: 60, ot_minutes: 90 })   // 45 → 30, 60 → 60
  })

  it('the shift form error names the shift in the way', async () => {
    const mgr = await t.pin(ids.phone1, ids.manager)
    const row = { user_id: ids.server1.id, starts_at: manila('2026-12-05 12:00'), ends_at: manila('2026-12-05 22:00'), position: 'Server' }
    await t.rpc(ids.phone1.auth, 'upsert_shift', { p_token: mgr, p_branch: ids.candon, p_row: row })
    await expect(t.rpc(ids.phone1.auth, 'upsert_shift', { p_token: mgr, p_branch: ids.candon, p_row: row })).rejects.toMatchObject({ message: expect.stringContaining('Sat Dec 5, 12:00 PM') })
  })
})

describe('ATT-PAY-1b payroll hours', () => {
  it('adds up a pay period in Zion’s columns, with holiday days and OT to approve', async () => {
    const mgr = await t.pin(ids.phone1, ids.manager)
    const day = async (d: string, entries: [string, string][], shift?: [string, string, number]) => {
      if (shift) await t.rpc(ids.phone1.auth, 'upsert_shift', { p_token: mgr, p_branch: ids.candon,
        p_row: { user_id: ids.server1.id, starts_at: manila(`2026-12-${d} ${shift[0]}`), ends_at: manila(`2026-12-${d} ${shift[1]}`), position: 'Server', break_minutes: shift[2] } })
      for (const [k, hm] of entries) await t.db.query(`insert into time_entries(branch_id, user_id, kind, occurred_at) values ($1, $2, $3, $4)`, [ids.candon, ids.server1.id, k, manila(`2026-12-${d} ${hm}`)])
    }
    await day('07', [['in', '10:00'], ['break_start', '14:00'], ['break_end', '15:00'], ['out', '20:30']], ['10:00', '20:00', 120])   // OT 30 + 60
    await day('08', [['in', '14:10'], ['out', '23:00']], ['14:00', '23:00', 60])                                                   // special holiday, 10 min late, 1 h unused break, ND 60
    await t.db.query(`update time_entries set late_minutes = 10 where kind = 'in' and occurred_at = $1`, [manila('2026-12-08 14:10')])
    await t.clock(manila('2026-12-09 12:00'))
    await t.rpc(ids.manager.auth, 'decide_ot', { p_branch: ids.candon, p_user: ids.server1.id, p_date: '2026-12-07', p_status: 'approved' })
    const r = await t.rpc(ids.manager.auth, 'report_payroll_hours', { p_branch: ids.candon, p_from: '2026-12-01', p_to: '2026-12-15' })
    const ben = r.rows.find((x: any) => x.days > 0)
    expect(ben).toMatchObject({ days: 2, late_minutes: 10, ot_minutes: 90, ot_pending_minutes: 60, night_minutes: 60, special_days: 1, special_night_minutes: 60, regular_days: 0 })
    expect(r.holidays.map((h: any) => h.kind)).toEqual(['special'])
    expect(r.days.length).toBe(2)
  })
})
