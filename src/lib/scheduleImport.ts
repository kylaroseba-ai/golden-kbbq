// SCHED-1: read Taft's weekly schedule blocks from the "GB Staff Schedule" workbook.
// Each week: a row "NAME | POSITION | MON … SUN", a row with the month and the day numbers,
// then one row per person with shifts like "10AM - 8PM", "12PM-10PM", "2PM-11PM" (blank = day off).
import type { Cell } from './xlsx'

export type Week = { monday: string; monthLabel: string; dayNums: number[]; people: { name: string; position: string; cells: string[] }[] }
export type ParsedShift = { start: string; end: string; overnight: boolean; hours: number }

const str = (c: Cell | undefined) => (c == null ? '' : String(c)).replace(/\s+/g, ' ').trim()
const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']
const SKIP = /^(JD|CASHIER|DISPATCH|ABSENT|NAME)$/i

/** "10AM - 8PM" → 10:00–20:00; "3PM-12AM" ends after midnight. Anything else (blank, OFF, ALL) → null. */
export function parseShift(text: string): ParsedShift | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?\s*(?:-|–|to)\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i.exec(text.replace(/\s+/g, ' ').trim())
  if (!m) return null
  const to24 = (h: number, ap: string) => (ap.toUpperCase() === 'AM' ? (h === 12 ? 0 : h) : h === 12 ? 12 : h + 12)
  const endAp = m[6], startAp = m[3] ?? endAp
  const sh = to24(Number(m[1]), startAp), eh = to24(Number(m[4]), endAp)
  const s = sh * 60 + Number(m[2] ?? 0), e0 = eh * 60 + Number(m[5] ?? 0)
  const e = e0 <= s ? e0 + 1440 : e0
  const hhmm = (x: number) => `${String(Math.floor((x % 1440) / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`
  return { start: hhmm(s), end: hhmm(e), overnight: e >= 1440, hours: (e - s) / 60 }
}

/** Breaks at Taft: opening and mid shifts (10 h) get 2 hours, closing (9 h) 1 hour. */
export const defaultBreak = (hours: number) => (hours >= 10 ? 120 : 60)

/** The Monday whose date matches the day numbers, closest to `today` (the month label is sometimes wrong). */
export function guessMonday(dayNums: number[], today: string): string | null {
  const first = dayNums[0]
  if (!first) return null
  const t = new Date(`${today}T00:00:00Z`)
  let best: Date | null = null
  for (let k = -3; k <= 3; k++) {
    const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + k, first))
    if (d.getUTCDate() !== first || d.getUTCDay() !== 1) continue
    if (!best || Math.abs(+d - +t) < Math.abs(+best - +t)) best = d
  }
  return best ? best.toISOString().slice(0, 10) : null
}

/** All week blocks on a sheet, newest last. */
export function parseWeeks(rows: Cell[][], today: string): Week[] {
  const weeks: Week[] = []
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] ?? []
    const monCol = r.findIndex((c) => str(c).toUpperCase() === 'MON')
    if (monCol < 0 || !r.some((c) => str(c).toUpperCase() === 'NAME') || DAYS.some((d, k) => str(r[monCol + k]).toUpperCase() !== d)) continue
    const nameCol = r.findIndex((c) => str(c).toUpperCase() === 'NAME')
    const dates = rows[i + 1] ?? []
    const dayNums = DAYS.map((_, k) => Number(dates[monCol + k]) || 0)
    const people: Week['people'] = []
    for (let j = i + 2; j < rows.length; j++) {
      const p = rows[j] ?? []
      if (p.some((c) => str(c).toUpperCase() === 'NAME')) break
      const name = str(p[nameCol])
      if (!name || SKIP.test(name)) continue
      people.push({ name, position: str(p[nameCol + 1]), cells: DAYS.map((_, k) => str(p[monCol + k])) })
    }
    weeks.push({ monday: guessMonday(dayNums, today) ?? '', monthLabel: str(dates[nameCol + 1]), dayNums, people })
  }
  return weeks
}

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z ]/g, '').replace(/\s+/g, ' ').trim()
/** Match a schedule name ("ROBIN", "JESSIE DAYAWON") to a staff member: saved choice, full name, then first name. */
export function matchStaff(name: string, staff: { id: string; full_name: string }[], saved: Record<string, string>): string | null {
  const n = norm(name)
  if (saved[n] !== undefined) return saved[n] || null
  const full = staff.find((s) => norm(s.full_name) === n)
  if (full) return full.id
  const first = n.split(' ')[0]
  const byFirst = staff.filter((s) => { const f = norm(s.full_name).split(' ')[0]; return f === first || (first.length >= 4 && f.startsWith(first)) })
  return byFirst.length === 1 ? byFirst[0].id : null
}
export const aliasKey = norm
