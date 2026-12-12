// SCHED-1: reading the schedule Excel and importing a week.
import { deflateRawSync } from 'node:zlib'
import { beforeEach, describe, expect, it } from 'vitest'
import { ids, makeDb, manila } from './harness'
import { readXlsx } from '../src/lib/xlsx'
import { defaultBreak, guessMonday, matchStaff, parseShift, parseWeeks } from '../src/lib/scheduleImport'

// a minimal .xlsx (zip) with one sheet, built here so no real schedule file is needed
function zip(files: Record<string, string>): ArrayBuffer {
  const parts: Buffer[] = [], central: Buffer[] = []
  let off = 0
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text)), nb = Buffer.from(name)
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt16LE(nb.length, 26)
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42)
    parts.push(lh, nb, data); central.push(ch, nb); off += 30 + nb.length + data.length
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16)
  const b = Buffer.concat([...parts, cd, end]); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
}
const cell = (r: string, v: string | number) => typeof v === 'number' ? `<c r="${r}"><v>${v}</v></c>` : `<c r="${r}" t="inlineStr"><is><t>${v}</t></is></c>`
const row = (n: number, vals: (string | number)[]) => `<row r="${n}">${vals.map((v, i) => v === '' ? '' : cell(String.fromCharCode(65 + i) + n, v)).join('')}</row>`

describe('SCHED-1 schedule Excel', () => {
  it('reads shifts, dates and breaks from a week block', async () => {
    expect(parseShift('10AM - 8PM')).toMatchObject({ start: '10:00', end: '20:00', hours: 10 })
    expect(parseShift('3PM-12AM')).toMatchObject({ start: '15:00', end: '00:00', overnight: true, hours: 9 })
    expect(parseShift('ALL')).toBeNull()
    expect(defaultBreak(10)).toBe(120); expect(defaultBreak(9)).toBe(60)
    expect(guessMonday([7, 8, 9, 10, 11, 12, 13], '2026-12-12', 'NOV')).toBe('2026-12-07')   // label said NOV (Nov 7 isn't a Monday)
    expect(guessMonday([14, 15, 16, 17, 18, 19, 20], '2026-12-12', 'SEPT')).toBe('2026-09-14')   // an old September block stays September
    expect(guessMonday([14, 15, 16, 17, 18, 19, 20], '2026-12-12', 'DEC')).toBe('2026-12-14')
    const sheet = `<worksheet><sheetData>${row(1, ['NAME', 'POSITION', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'])}${row(2, ['', 'NOV', 14, 15, 16, 17, 18, 19, 20])}
      ${row(3, ['ROBIN', 'ONCALL', '12PM-10PM', '', '2PM-11PM', '', '', '', ''])}${row(4, ['JD', '', '', '', '', '', '', '', 'ALL'])}</sheetData></worksheet>`
    const buf = zip({ 'xl/workbook.xml': '<workbook><sheets><sheet name="2026" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/worksheets/sheet1.xml': sheet })
    const [s] = await readXlsx(buf)
    const [w] = parseWeeks(s.rows, '2026-12-12')
    expect(w.monday).toBe('2026-12-14')
    expect(w.people).toEqual([{ name: 'ROBIN', position: 'ONCALL', cells: ['12PM-10PM', '', '2PM-11PM', '', '', '', ''] }])
    const staff = [{ id: 'a', full_name: 'Robinson Perez' }, { id: 'b', full_name: 'Loubert Buensalido' }]
    expect(matchStaff('ROBIN', staff, {})).toBe('a')
    expect(matchStaff('ELBE', staff, {})).toBeNull()
    expect(matchStaff('ELBE', staff, { ELBE: 'b' })).toBe('b')
  })
})

describe('SCHED-1 import', () => {
  let t: Awaited<ReturnType<typeof makeDb>>
  beforeEach(async () => { t = await makeDb(); await t.db.query('delete from shift_schedules'); await t.clock(manila('2026-12-12 12:00')) })
  it('replaces the week and skips overlaps', async () => {
    const mgr = await t.pin(ids.phone1, ids.manager)
    const row = (d: string, s: string, e: string) => ({ user_id: ids.server1.id, starts_at: manila(`2026-12-${d} ${s}`), ends_at: manila(`2026-12-${d} ${e}`), break_minutes: 120, position: 'Server' })
    await t.rpc(ids.phone1.auth, 'upsert_shift', { p_token: mgr, p_branch: ids.candon, p_row: row('15', '09:00', '17:00') })
    const r = await t.rpc(ids.phone1.auth, 'import_schedule_week', { p_token: mgr, p_branch: ids.candon, p_week_start: '2026-12-14',
      p_rows: [row('14', '10:00', '20:00'), row('15', '12:00', '22:00'), row('15', '13:00', '14:00'), row('21', '10:00', '20:00')] })
    expect(r).toMatchObject({ deleted: 1, imported: 2 })
    expect(r.skipped.map((x: any) => x.why)).toEqual(['Already has a shift then', 'Outside the week'])
    await expect(t.rpc(ids.phone1.auth, 'import_schedule_week', { p_token: mgr, p_branch: ids.candon, p_week_start: '2026-12-15', p_rows: [] })).rejects.toMatchObject({ code: 'BAD_INPUT' })
  })
})
