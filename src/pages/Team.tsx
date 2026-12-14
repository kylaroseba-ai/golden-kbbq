import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { deviceNow, useNow, useRpc } from '../lib/hooks'
import { mutate, uuid } from '../lib/outbox'
import { manilaDate, mmss, time } from '../lib/format'
import { readXlsx, type Sheet } from '../lib/xlsx'
import { aliasKey, defaultBreak, matchStaff, parseShift, parseWeeks, type Week } from '../lib/scheduleImport'
import { Avatar, Button, Card, CardTitle, Empty, ErrorBox, Field, Modal, PageHeader, Pill, Stat, Tabs, inputCls, useToast } from '../components/ui'

const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' })
const KIND: Record<string, string> = { in: 'Timed in', break_start: 'Break started', break_end: 'Back from break', out: 'Timed out' }

// ───── Time clock: every staff member times in and out here (after PIN sign-in on a shared device) ─────
export function TimeClock() {
  const auth = useAuth()
  const toast = useToast()
  const now = useNow()
  const me = useRpc<any>('get_my_time', { p_token: auth.token, p_branch: auth.branchId }, { refetchInterval: 30_000, cache: true })
  const att = useRpc<any[]>('get_my_attendance', { p_token: auth.token, p_branch: auth.branchId, p_days: 14 }, { cache: true })
  const [busy, setBusy] = useState(false)
  const boot = useRpc<any>('get_bootstrap', { p_branch: auth.branchId }, { enabled: !!auth.branchId, cache: true, staleTime: 60_000 })
  const d = me.data
  if (boot.data?.settings?.pin_clock_disabled) return (
    <div><PageHeader title="Time clock" />
      <Card><p className="text-lg">Time in, breaks and time out are on the <b>fingerprint scanner</b> at the restaurant.</p>
        <p className="text-sm text-silver mt-2">Your hours show up on the schedule once the scanner sends them.</p></Card></div>)
  if (!d) return <ErrorBox error={me.error ?? new Error('Loading…')} />
  const first = (d.user?.full_name ?? '').split(' ')[0]
  const since = d.since ? new Date(d.since) : null
  const today = d.schedule.find((s: any) => manilaDate(new Date(s.starts_at)) === d.business_date)
  const lastBreak = [...d.entries_today].reverse().find((e: any) => e.kind === 'break_start')

  const act = async (kind: string, label: string) => {
    setBusy(true)
    try {
      const r = await mutate('clock_event', { p_client_uuid: uuid(), p_token: auth.token, p_branch: auth.branchId, p_kind: kind, p_occurred_at: deviceNow().toISOString() },
        { queueable: true, label, branch_id: auth.branchId! })
      if (r.queued) toast(`${label} saved offline — will sync`, 'info')
      else if (r.result?.closed_yesterday) toast(r.result.message, 'info')
      else toast(r.result.late_minutes ? `${label} · ${r.result.late_minutes} min late` : label, r.result.late_minutes ? 'info' : 'ok')
      me.refetch()
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
  }

  return (
    <div className="max-w-xl mx-auto">
      <div className="label mb-1">{now.toLocaleDateString('en-PH', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'Asia/Manila' })}</div>
      <h1 className="font-display text-3xl font-bold mb-6">Hi, {first}</h1>
      <Card className="text-center !p-7 mb-4">
        {d.status === 'off' && d.away ? (
          <>
            <Pill tone={d.away.overdue ? 'away_overdue' : 'away'}>{d.away.overdue ? "Didn't come back from break" : 'Checked out · may be on break'} · since {time(d.away.since)}</Pill>
            <div className="font-display text-6xl font-bold my-5 tabular-nums">{mmss(now.getTime() - new Date(d.away.since).getTime())}</div>
            <p className="text-silver text-sm mb-5">{d.away.break_minutes ? `Your break today: ${d.away.break_minutes} min. ` : ''}Scan in on the time clock or tap below when you're back.</p>
            <Button variant="gold" big className="w-full text-lg" disabled={busy} onClick={() => act('in', 'Back from break')}>Back from break</Button>
          </>
        ) : d.status === 'off' ? (
          <>
            <Pill tone="off">Not timed in</Pill>
            <div className="font-display text-6xl font-bold my-5">{now.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' })}</div>
            <p className="text-silver text-sm mb-5">{today ? `Today's shift ${time(today.starts_at)} – ${time(today.ends_at)} · ${today.position ?? ''}` : 'No shift scheduled today.'}</p>
            <Button variant="gold" big className="w-full text-lg" disabled={busy} onClick={() => act('in', 'Timed in')}>Time in</Button>
          </>
        ) : (
          <>
            <Pill tone={d.status === 'on_break' ? 'on_break' : 'working'}>{d.status === 'on_break' ? `On break · since ${time(lastBreak?.occurred_at)}` : `Timed in · ${time(d.since)}`}</Pill>
            <div className="font-display text-6xl font-bold my-5 tabular-nums">{since ? mmss(now.getTime() - since.getTime()) : '—'}</div>
            <p className="text-silver text-sm mb-5">{today ? `Shift ${time(today.starts_at)} – ${time(today.ends_at)} · ` : ''}{Math.floor(d.worked_minutes_today / 60)} h {d.worked_minutes_today % 60} min worked today</p>
            <div className="grid grid-cols-2 gap-3">
              {d.status === 'on_break'
                ? <Button big className="!bg-info-bg !text-info !border-info/30" disabled={busy} onClick={() => act('break_end', 'Back from break')}>End break</Button>
                : <Button big className="!bg-info-bg !text-info !border-info/30" disabled={busy} onClick={() => act('break_start', 'Break started')}>Start break</Button>}
              <Button variant="gold" big disabled={busy} onClick={() => { if (confirm('Time out now?')) act('out', 'Timed out') }}>Time out</Button>
            </div>
          </>
        )}
      </Card>
      {d.entries_today.length > 0 && (
        <Card className="mb-4">
          <CardTitle>Today</CardTitle>
          {d.entries_today.map((e: any, i: number) => (
            <div key={i} className="flex justify-between py-2 border-b border-charcoal-800 last:border-0 text-sm">
              <span>{KIND[e.kind]}{e.late_minutes ? <span className="text-warn"> · {e.late_minutes} min late</span> : ''}</span><span className="text-silver">{time(e.occurred_at)}</span>
            </div>
          ))}
        </Card>
      )}
      <Card>
        <CardTitle right={<span className="text-xs text-silver">Next 7 days</span>}>My schedule</CardTitle>
        {d.schedule.length === 0 && <p className="text-sm text-silver">No shifts scheduled. Ask your manager.</p>}
        {d.schedule.map((s: any) => (
          <div key={s.id} className="flex flex-wrap items-baseline gap-x-4 py-2.5 border-b border-charcoal-800 last:border-0 text-sm">
            <span className="font-semibold w-24">{dayLabel(s.starts_at)}</span><span className="flex-1 whitespace-nowrap">{time(s.starts_at)} – {time(s.ends_at)}</span>
            <span className="text-silver text-xs">{s.position ?? ''} · break {s.break_minutes} min</span>
          </div>
        ))}
      </Card>
      <Card className="mt-4">
        <CardTitle right={<span className="text-xs text-silver">Last 14 days</span>}>My attendance</CardTitle>
        {(att.data ?? []).length === 0 && <p className="text-sm text-silver">No attendance yet.</p>}
        {(att.data ?? []).map((r: any) => (
          <div key={r.business_date} className="flex flex-wrap items-baseline gap-x-4 py-2.5 border-b border-charcoal-800 last:border-0 text-sm">
            <span className="font-semibold w-24">{dayLabel(r.business_date + 'T12:00:00+08:00')}</span>
            <span className="flex-1 whitespace-nowrap">{r.time_in ? `${time(r.time_in)} – ${r.time_out ? time(r.time_out) : '…'}` : <span className="text-bad">No time-in</span>}</span>
            <span className="text-xs">{r.late_minutes ? <span className="text-warn">{r.late_minutes} min late · </span> : ''}<span className="text-silver">{Math.floor(r.worked_minutes / 60)} h {r.worked_minutes % 60} min</span></span>
          </div>
        ))}
      </Card>
    </div>
  )
}

// ───── Staff & live shifts (manager / owner) ─────
export function ShiftsPage() {
  const [tab, setTab] = useState<'live' | 'day' | 'schedule'>('live')
  return (
    <div>
      <PageHeader eyebrow="Team" title="Staff & live shifts"><Tabs value={tab} onChange={setTab} items={[['live', 'Live today'], ['day', 'Day sheet'], ['schedule', 'Weekly schedule']]} /></PageHeader>
      {tab === 'live' ? <LiveShifts /> : tab === 'day' ? <DaySheet /> : <WeeklySchedule />}
    </div>
  )
}

const STATUS_LABEL: Record<string, string> = { working: 'Working', on_break: 'On break', away: 'May be on break', away_overdue: "Didn't come back from break", late: 'Late', absent: 'Absent', done: 'Timed out', scheduled: 'Scheduled', off: 'Off' }

function LiveShifts() {
  const auth = useAuth()
  const toast = useToast()
  const now = useNow(30_000)
  const live = useRpc<any>('get_live_shifts', { p_branch: auth.branchId }, { refetchInterval: 30_000 })
  const [fix, setFix] = useState<any>(null)
  const d = live.data
  // timeline from 9 AM (or the earliest shift) to 11 PM (or the latest)
  const range = useMemo(() => {
    if (!d) return null
    const day = d.business_date
    let from = new Date(`${day}T09:00:00+08:00`).getTime(), to = new Date(`${day}T23:00:00+08:00`).getTime()
    for (const s of d.staff) for (const sh of s.shifts) { from = Math.min(from, new Date(sh.starts_at).getTime()); to = Math.max(to, new Date(sh.ends_at).getTime()) }
    return { from, to }
  }, [d])
  if (!d || !range) return <ErrorBox error={live.error ?? new Error('Loading…')} />
  const pct = (t: number) => Math.max(0, Math.min(100, ((t - range.from) / (range.to - range.from)) * 100))
  const hours: number[] = []
  for (let t = Math.ceil(range.from / 7200_000) * 7200_000; t <= range.to; t += 7200_000) hours.push(t)
  const nowT = now && deviceNow().getTime()   // re-read the corrected clock on every render (useNow only triggers it)
  const nowPct = pct(nowT)

  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-4">
        <Stat label="Scheduled today" value={d.counts.scheduled} />
        <Stat label="Working now" value={d.counts.working} tone="ok" />
        <Stat label="On break" value={d.counts.on_break + (d.counts.away ?? 0)} tone="info" />
        <Stat label="Late today" value={d.counts.late} tone="warn" />
        <Stat label="Absent" value={d.counts.absent} tone="bad" />
      </div>
      <Card>
        <CardTitle right={<div className="flex flex-wrap gap-3 text-xs text-silver">
          <span><i className="inline-block size-2.5 rounded-sm bg-gold-400 mr-1" />Worked</span><span><i className="inline-block size-2.5 rounded-sm bg-gold-700 mr-1" />Scheduled</span>
          <span><i className="inline-block size-2.5 rounded-sm bg-info mr-1" />Break</span><span><i className="inline-block size-2.5 rounded-sm border border-dashed border-info bg-info/20 mr-1" />May be on break</span><span><i className="inline-block size-2.5 rounded-sm bg-warn mr-1" />Late</span></div>}>Live shift schedule</CardTitle>
        {d.staff.length === 0 && <Empty>No one is scheduled today. Add shifts in the weekly schedule.</Empty>}
        <div className="overflow-x-auto">
          <div className="min-w-[720px]">
            <div className="grid grid-cols-[180px_1fr] text-[11px] text-silver mb-2">
              <span />
              <div className="relative h-4">{hours.map((h) => <span key={h} className="absolute -translate-x-1/2" style={{ left: `${pct(h)}%` }}>{new Date(h).toLocaleTimeString('en-PH', { hour: 'numeric', timeZone: 'Asia/Manila' })}</span>)}</div>
            </div>
            {d.staff.map((s: any) => {
              // worked / break segments from the entries
              const segs: { a: number; b: number; kind: 'work' | 'break' }[] = []
              let cur: { t: number; kind: 'work' | 'break' } | null = null
              for (const e of s.entries) {
                const t = new Date(e.occurred_at).getTime()
                if (cur) segs.push({ a: cur.t, b: t, kind: cur.kind })
                cur = e.kind === 'in' || e.kind === 'break_end' ? { t, kind: 'work' } : e.kind === 'break_start' ? { t, kind: 'break' } : null
              }
              if (cur) segs.push({ a: cur.t, b: nowT, kind: cur.kind })
              const firstIn = s.entries.find((e: any) => e.kind === 'in')
              return (
                <div key={s.user_id} className="grid grid-cols-[180px_1fr] items-center py-2 border-t border-charcoal-800">
                  <button className="text-left pr-3" onClick={() => setFix(s)}>
                    <div className="font-semibold text-sm">{s.full_name}</div>
                    <div className="text-xs"><span className="text-silver capitalize">{s.shifts[0]?.position ?? s.role}</span>
                      {s.status !== 'working' && s.status !== 'scheduled' && <span className={s.status === 'absent' ? 'text-bad' : s.status === 'late' ? 'text-warn' : s.status === 'on_break' || s.status === 'away' ? 'text-info' : s.status === 'away_overdue' ? 'text-warn' : 'text-silver'}> · {STATUS_LABEL[s.status]}{s.late_minutes ? ` ${s.late_minutes} min` : ''}</span>}</div>
                  </button>
                  <div className={`relative h-7 rounded-lg ${s.status === 'absent' ? 'bg-bad-bg/40 border border-dashed border-bad/40' : 'bg-charcoal-800'}`}>
                    {s.shifts.map((sh: any) => <div key={sh.id} className="absolute inset-y-1 rounded-md bg-gold-700/70" style={{ left: `${pct(+new Date(sh.starts_at))}%`, width: `${pct(+new Date(sh.ends_at)) - pct(+new Date(sh.starts_at))}%` }} />)}
                    {firstIn?.late_minutes > 0 && s.shifts[0] && <div className="absolute inset-y-1 rounded-md bg-warn" style={{ left: `${pct(+new Date(s.shifts[0].starts_at))}%`, width: `${pct(+new Date(firstIn.occurred_at)) - pct(+new Date(s.shifts[0].starts_at))}%` }} />}
                    {s.away && <div className={`absolute inset-y-1 rounded-md border border-dashed ${s.away.overdue ? 'border-warn bg-warn/20' : 'border-info bg-info/20'}`} style={{ left: `${pct(+new Date(s.away.since))}%`, width: `${Math.max(0.4, pct(nowT) - pct(+new Date(s.away.since)))}%` }} title="Checked out · may be on break" />}
                    {segs.map((g, i) => <div key={i} className={`absolute inset-y-1 rounded-md ${g.kind === 'work' ? 'bg-gold-400' : 'bg-info'}`} style={{ left: `${pct(g.a)}%`, width: `${Math.max(0.4, pct(g.b) - pct(g.a))}%` }} />)}
                    {nowPct > 0 && nowPct < 100 && <div className="absolute -inset-y-1 w-0.5 bg-[#f3ecdd]" style={{ left: `${nowPct}%` }} />}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
        <p className="text-xs text-silver mt-3">Tap a name to add a missed time-in or time-out (saved with your name and a note).</p>
      </Card>
      {fix && <FixEntry staff={fix} onClose={() => { setFix(null); live.refetch() }} onError={(m) => toast(m, 'error')} />}
    </>
  )
}

function FixEntry({ staff, onClose, onError }: { staff: any; onClose: () => void; onError: (m: string) => void }) {
  const auth = useAuth()
  const [kind, setKind] = useState('out')
  const [at, setAt] = useState(new Date(deviceNow().getTime() + 8 * 3600_000).toISOString().slice(0, 16))
  const [note, setNote] = useState('')
  return (
    <Modal open onClose={onClose} title={`Correct time · ${staff.full_name}`}>
      {staff.entries.length > 0 && <div className="mb-4 text-sm text-silver">{staff.entries.map((e: any) => `${KIND[e.kind]} ${time(e.occurred_at)}`).join(' · ')}</div>}
      <Field label="Entry"><select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Time"><input type="datetime-local" className={inputCls} value={at} onChange={(e) => setAt(e.target.value)} /></Field>
      <Field label="Note (required)"><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. forgot to time out" /></Field>
      <Button variant="gold" className="w-full" disabled={!note} onClick={() => mutate('manager_time_entry', { p_token: auth.token, p_branch: auth.branchId, p_user_id: staff.user_id,
        p_kind: kind, p_at: new Date(`${at}:00+08:00`).toISOString(), p_note: note }).then(onClose).catch((e) => onError(e.message))}>Save correction</Button>
    </Modal>
  )
}

function WeeklySchedule() {
  const auth = useAuth()
  const toast = useToast()
  const [start, setStart] = useState(() => {
    const d = new Date(deviceNow().getTime() + 8 * 3600_000); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10)
  })
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(`${start}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10) })
  const staff = useRpc<any[]>('get_branch_staff', { p_branch: auth.branchId })
  const sched = useRpc<any[]>('get_schedule', { p_branch: auth.branchId, p_from: days[0], p_to: days[6] })
  const [edit, setEdit] = useState<any>(null)
  const [importing, setImporting] = useState(false)
  const shift = (n: number) => { const d = new Date(`${start}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); setStart(d.toISOString().slice(0, 10)) }
  return (
    <Card>
      <CardTitle right={<div className="flex gap-2"><Button onClick={() => setImporting(true)}>Import from Excel</Button><Button onClick={() => shift(-7)}>← Prev</Button><Button onClick={() => shift(7)}>Next →</Button></div>}>
        Week of {dayLabel(`${days[0]}T12:00:00+08:00`)}
      </CardTitle>
      <ErrorBox error={staff.error ?? sched.error} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-sm border-separate border-spacing-1">
          <thead><tr><th className="text-left label p-2">Staff</th>{days.map((d) => <th key={d} className="label p-2 text-left">{dayLabel(`${d}T12:00:00+08:00`)}</th>)}</tr></thead>
          <tbody>{(staff.data ?? []).map((p) => (
            <tr key={p.id}>
              <td className="p-2"><div className="flex items-center gap-2"><Avatar name={p.full_name} className="!size-8" /><div><div className="font-semibold">{p.full_name}</div><div className="text-xs text-silver capitalize">{p.role}</div></div></div></td>
              {days.map((d) => {
                const list = (sched.data ?? []).filter((s) => s.user_id === p.id && s.business_date === d)
                return (
                  <td key={d} className="align-top">
                    {list.map((s) => (
                      <button key={s.id} onClick={() => setEdit({ ...s, date: d, start: time(s.starts_at), startT: toHHMM(s.starts_at), endT: toHHMM(s.ends_at) })}
                        className="w-full mb-1 rounded-lg bg-gold-700/40 border border-gold-600/40 px-2 py-1.5 text-left hover:border-gold-400">
                        <div className="font-semibold text-gold-200 text-xs">{time(s.starts_at)} – {time(s.ends_at)}</div><div className="text-[11px] text-silver">{s.position ?? ''}</div>
                      </button>
                    ))}
                    <button onClick={() => setEdit({ user_id: p.id, date: d, startT: '15:00', endT: '23:00', break_minutes: 60, position: p.role === 'kitchen' ? 'Grill / kitchen' : p.role[0].toUpperCase() + p.role.slice(1) })}
                      className="w-full rounded-lg border border-dashed border-charcoal-700 text-silver/60 hover:text-gold-300 hover:border-gold-600 text-xs py-1.5">+</button>
                  </td>
                )
              })}
            </tr>
          ))}</tbody>
        </table>
      </div>
      {importing && <ImportSchedule staff={staff.data ?? []} current={start} onClose={(week) => { setImporting(false); if (week) setStart(week); sched.refetch() }} />}
      {edit && <Modal open onClose={() => setEdit(null)} title={edit.id ? 'Edit shift' : 'Add shift'}>
        <Field label="Staff"><select className={inputCls} value={edit.user_id} onChange={(e) => setEdit({ ...edit, user_id: e.target.value })}>{(staff.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Date"><input type="date" className={inputCls} value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value })} /></Field>
          <Field label="Start"><input type="time" className={inputCls} value={edit.startT} onChange={(e) => setEdit({ ...edit, startT: e.target.value })} /></Field>
          <Field label="End"><input type="time" className={inputCls} value={edit.endT} onChange={(e) => setEdit({ ...edit, endT: e.target.value })} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Position"><input className={inputCls} value={edit.position ?? ''} onChange={(e) => setEdit({ ...edit, position: e.target.value })} /></Field>
          <Field label="Break (minutes)"><input type="number" className={inputCls} value={edit.break_minutes ?? 60} onChange={(e) => setEdit({ ...edit, break_minutes: Number(e.target.value) })} /></Field>
        </div>
        <div className="flex gap-2">
          <Button variant="gold" className="flex-1" onClick={() => {
            // JD-7: a day starts at 4 AM, so 12:00 AM would land on the day before — almost always meant 12:00 PM
            if (edit.startT < '04:00') { toast(`Starts at ${edit.startT === '00:00' ? '12:00 AM' : edit.startT} (after midnight) — did you mean ${edit.startT === '00:00' ? '12:00 PM' : 'a PM time'}? Change the start time.`, 'error'); return }
            const startsAt = new Date(`${edit.date}T${edit.startT}:00+08:00`)
            const endsAt = new Date(`${edit.date}T${edit.endT}:00+08:00`)
            if (endsAt <= startsAt) endsAt.setUTCDate(endsAt.getUTCDate() + 1)   // ends after midnight
            mutate('upsert_shift', { p_token: auth.token, p_branch: auth.branchId, p_row: { id: edit.id, user_id: edit.user_id, starts_at: startsAt.toISOString(),
              ends_at: endsAt.toISOString(), break_minutes: edit.break_minutes, position: edit.position } })
              .then(() => { setEdit(null); sched.refetch() }).catch((e) => toast(e.message, 'error'))
          }}>Save shift</Button>
          {edit.id && <Button variant="danger" onClick={() => mutate('delete_shift', { p_token: auth.token, p_shift_id: edit.id }).then(() => { setEdit(null); sched.refetch() }).catch((e) => toast(e.message, 'error'))}>Delete</Button>}
        </div>
      </Modal>}
    </Card>
  )
}

// ATT-PAY-1a: one day per person — hours, late, undertime, overtime (approve the same day), night differential
const hm = (m: number | null | undefined) => (m == null ? '—' : `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}`)
const dec = (m: number | null | undefined) => (m == null ? '' : (m / 60).toFixed(2))
function DaySheet() {
  const auth = useAuth()
  const toast = useToast()
  const [date, setDate] = useState(() => manilaDate(new Date(deviceNow().getTime() - 4 * 3600_000)))
  const d = useRpc<any>('get_day_sheet', { p_branch: auth.branchId, p_date: date }, { refetchInterval: 60_000 })
  const [ot, setOt] = useState<any>(null)
  const staff: any[] = d.data?.staff ?? []
  const shiftDay = (n: number) => { const x = new Date(`${date}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); setDate(x.toISOString().slice(0, 10)) }
  const decide = async (row: any, status: 'approved' | 'rejected', minutes?: number, reason?: string) => {
    try { await mutate('decide_ot', { p_branch: auth.branchId, p_user: row.user_id, p_date: date, p_status: status, p_minutes: minutes ?? null, p_reason: reason ?? null }); setOt(null); d.refetch() }
    catch (e: any) { toast(e.message, 'error') }
  }
  const pending = staff.filter((s) => s.ot_minutes > 0 && !s.ot_approval).length
  return (
    <Card>
      <CardTitle right={<div className="flex gap-2 items-center"><Button onClick={() => shiftDay(-1)}>←</Button>
        <input type="date" className={`${inputCls} !w-auto`} value={date} onChange={(e) => setDate(e.target.value)} /><Button onClick={() => shiftDay(1)}>→</Button></div>}>
        Day sheet · {dayLabel(`${date}T12:00:00+08:00`)}{pending ? <span className="ml-2 text-sm text-warn">{pending} OT to approve</span> : ''}
      </CardTitle>
      <ErrorBox error={d.error} />
      {staff.length === 0 && <Empty>No shifts or time-ins on this day.</Empty>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-sm">
          <thead><tr className="text-left label">
            <th className="p-2">Staff</th><th className="p-2">Shift</th><th className="p-2">In</th><th className="p-2">Breaks</th><th className="p-2">Out</th>
            <th className="p-2">Worked</th><th className="p-2">Late</th><th className="p-2">Undertime</th><th className="p-2">Night diff.</th><th className="p-2">Overtime</th></tr></thead>
          <tbody>{staff.map((s) => (
            <tr key={s.user_id} className="border-t border-charcoal-800 align-top">
              <td className="p-2"><div className="font-semibold">{s.full_name}</div><div className="text-xs text-silver capitalize">{s.position ?? s.role}</div></td>
              <td className="p-2 whitespace-nowrap">{s.shift_start ? `${time(s.shift_start)}–${time(s.shift_end)}` : <span className="text-silver">No shift</span>}
                {s.scheduled_break != null && <div className="text-xs text-silver">{s.scheduled_break / 60} h break</div>}</td>
              <td className="p-2 whitespace-nowrap">{s.first_in ? time(s.first_in) : '—'}</td>
              <td className="p-2 text-xs">{s.entries.filter((e: any) => e.kind === 'break_start').map((e: any) => {
                const end = s.entries.find((x: any) => x.kind === 'break_end' && x.occurred_at > e.occurred_at)
                return <div key={e.occurred_at}>{time(e.occurred_at)}–{end ? time(end.occurred_at) : '…'}</div>
              })}{s.break_minutes ? <div className="text-silver">{hm(s.break_minutes)} total</div> : ''}</td>
              <td className="p-2 whitespace-nowrap">{s.last_out ? time(s.last_out) : s.open ? <span className="text-ok">Working</span> : '—'}
                {s.entries.some((e: any) => e.note?.startsWith('No time out')) && <div className="text-xs text-warn">set by system</div>}</td>
              <td className="p-2">{hm(s.worked_minutes)}<div className="text-xs text-silver">{dec(s.worked_minutes)} h</div></td>
              <td className={`p-2 ${s.late_minutes ? 'text-warn' : ''}`}>{s.late_minutes == null ? '—' : s.late_minutes ? <>{s.late_minutes} min<div className="text-xs">{dec(s.late_minutes)} h</div></> : '0'}</td>
              <td className={`p-2 ${s.undertime_minutes ? 'text-warn' : ''}`}>{s.undertime_minutes == null ? '—' : s.undertime_minutes ? <>{s.undertime_minutes} min<div className="text-xs">{dec(s.undertime_minutes)} h</div></> : '0'}</td>
              <td className="p-2">{s.night_minutes ? <>{hm(s.night_minutes)}<div className="text-xs text-silver">{dec(s.night_minutes)} h</div></> : '0'}</td>
              <td className="p-2">{s.ot_minutes == null ? <span className="text-silver">—</span> : s.ot_minutes === 0 ? '0' : <>
                <div>{hm(s.ot_minutes)} <span className="text-xs text-silver">({s.ot_after_shift ? `${s.ot_after_shift} min after shift` : ''}{s.ot_after_shift && s.ot_unused_break ? ' + ' : ''}{s.ot_unused_break ? `${s.ot_unused_break} min unused break` : ''})</span></div>
                {s.ot_approval ? <div className={`text-xs ${s.ot_approval.status === 'approved' ? 'text-ok' : 'text-bad'}`}>{s.ot_approval.status === 'approved' ? `Approved ${hm(s.ot_approval.approved_minutes)}` : 'Rejected'}{s.ot_approval.reason ? ` · ${s.ot_approval.reason}` : ''}
                    <button className="ml-1 underline text-silver" onClick={() => setOt({ row: s, minutes: s.ot_approval.approved_minutes, reason: s.ot_approval.reason ?? '' })}>change</button></div>
                  : <div className="flex gap-1 mt-1"><Button className="!min-h-8 !px-2 !text-xs" variant="gold" onClick={() => decide(s, 'approved')}>Approve</Button>
                      <Button className="!min-h-8 !px-2 !text-xs" onClick={() => setOt({ row: s, minutes: s.ot_minutes, reason: '' })}>Adjust / reject</Button></div>}
              </>}</td>
            </tr>))}</tbody>
        </table>
      </div>
      <p className="text-xs text-silver mt-3">Overtime = time after the shift end + unused scheduled break, each counted in full 30-minute blocks (45 min → 30 min, 60 min → 1 h); it counts once the person has timed out. Breaks are unpaid; no grace period for late. Hours only — rates are applied in payroll. Correct a missing time on the Live today board.</p>
      {ot && <Modal open onClose={() => setOt(null)} title={`Overtime · ${ot.row.full_name}`}>
        <p className="text-sm text-silver mb-3">Worked out: {hm(ot.row.ot_minutes)} ({ot.row.ot_minutes} min).</p>
        <Field label="Minutes to approve"><input type="number" className={inputCls} value={ot.minutes} onChange={(e) => setOt({ ...ot, minutes: Number(e.target.value) })} /></Field>
        <Field label="Reason (needed when changing or rejecting)"><input className={inputCls} value={ot.reason} onChange={(e) => setOt({ ...ot, reason: e.target.value })} /></Field>
        <div className="flex gap-2"><Button variant="gold" className="flex-1" onClick={() => decide(ot.row, 'approved', ot.minutes, ot.reason)}>Approve {hm(ot.minutes)}</Button>
          <Button variant="danger" onClick={() => decide(ot.row, 'rejected', 0, ot.reason)}>Reject</Button></div>
      </Modal>}
    </Card>
  )
}

// SCHED-1: import a week from Taft's "GB Staff Schedule" Excel (same layout: NAME | POSITION | MON … SUN).
const ALIAS_KEY = 'gkb-sched-alias'
function ImportSchedule({ staff, current, onClose }: { staff: any[]; current: string; onClose: (week?: string) => void }) {
  const auth = useAuth()
  const toast = useToast()
  const [sheets, setSheets] = useState<Sheet[] | null>(null)
  const [sheetIx, setSheetIx] = useState(0)
  const [weekIx, setWeekIx] = useState(-1)
  const [alias, setAlias] = useState<Record<string, string>>(() => JSON.parse(localStorage.getItem(ALIAS_KEY) ?? '{}'))
  const [busy, setBusy] = useState(false)
  const today = manilaDate(deviceNow())
  const people = useMemo(() => { const m = new Map<string, any>(); for (const p of staff) m.set(p.id, p); return [...m.values()] }, [staff])
  const weeks: Week[] = useMemo(() => (sheets ? parseWeeks(sheets[sheetIx]?.rows ?? [], today).filter((w) => w.monday) : []), [sheets, sheetIx, today])
  const wi = weekIx >= 0 ? weekIx : Math.max(0, weeks.findIndex((w) => w.monday === current) >= 0 ? weeks.findIndex((w) => w.monday === current) : weeks.length - 1)
  const week = weeks[wi]
  const dates = week ? Array.from({ length: 7 }, (_, i) => { const d = new Date(`${week.monday}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10) }) : []
  const rows = (week?.people ?? []).map((p) => ({ ...p, user_id: matchStaff(p.name, people, alias) }))
  const shifts = rows.flatMap((r) => !r.user_id ? [] : r.cells.flatMap((c, i) => {
    const s = parseShift(c)
    if (!s) return []
    const from = new Date(`${dates[i]}T${s.start}:00+08:00`), to = new Date(`${dates[i]}T${s.end}:00+08:00`)
    if (s.overnight || to <= from) to.setUTCDate(to.getUTCDate() + 1)
    return [{ user_id: r.user_id, starts_at: from.toISOString(), ends_at: to.toISOString(), break_minutes: defaultBreak(s.hours), position: r.position }]
  }))
  const pick = (name: string, id: string) => { const a = { ...alias, [aliasKey(name)]: id }; setAlias(a); localStorage.setItem(ALIAS_KEY, JSON.stringify(a)) }

  const load = async (f: File | undefined) => {
    if (!f) return
    try { setSheets(await readXlsx(await f.arrayBuffer())); setSheetIx(0); setWeekIx(-1) } catch (e: any) { toast(e.message ?? 'Could not read the file.', 'error') }
  }
  const save = async () => {
    if (!week || !confirm(`Replace all shifts in the week of ${dayLabel(`${week.monday}T12:00:00+08:00`)} with ${shifts.length} shifts from the Excel?`)) return
    setBusy(true)
    try {
      const r = (await mutate('import_schedule_week', { p_token: auth.token, p_branch: auth.branchId, p_week_start: week.monday, p_rows: shifts, p_replace: true })).result
      toast(`Imported ${r.imported} shifts${r.skipped.length ? ` · ${r.skipped.length} skipped` : ''}`, r.skipped.length ? 'info' : 'ok')
      onClose(week.monday)
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
  }

  return (
    <Modal open wide onClose={() => onClose()} title="Import the week from Excel">
      <div className="min-w-0">
        <Field label="Schedule file (.xlsx)"><input type="file" accept=".xlsx" className={inputCls} onChange={(e) => load(e.target.files?.[0])} /></Field>
        {sheets && <div className="grid grid-cols-2 gap-3">
          <Field label="Sheet"><select className={inputCls} value={sheetIx} onChange={(e) => { setSheetIx(Number(e.target.value)); setWeekIx(-1) }}>{sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}</select></Field>
          <Field label="Week"><select className={inputCls} value={wi} onChange={(e) => setWeekIx(Number(e.target.value))}>
            {weeks.map((w, i) => <option key={i} value={i}>Week of {dayLabel(`${w.monday}T12:00:00+08:00`)}{w.monthLabel ? ` (sheet says ${w.monthLabel} ${w.dayNums[0]})` : ''}</option>)}</select></Field>
        </div>}
        {sheets && !weeks.length && <Empty>No week found. The sheet needs a row "NAME | POSITION | MON … SUN" with the day numbers under it.</Empty>}
        {week && <>
          <div className="overflow-x-auto mb-3">
            <table className="w-full min-w-[760px] text-xs border-separate border-spacing-0.5">
              <thead><tr><th className="text-left label p-1">In the Excel</th><th className="text-left label p-1">Staff</th>{dates.map((d) => <th key={d} className="label p-1 text-left">{dayLabel(`${d}T12:00:00+08:00`)}</th>)}</tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.name} className={r.user_id ? '' : 'opacity-60'}>
                  <td className="p-1"><div className="font-semibold">{r.name}</div><div className="text-silver">{r.position}</div></td>
                  <td className="p-1"><select className={`${inputCls} !py-1 !text-xs`} value={r.user_id ?? ''} onChange={(e) => pick(r.name, e.target.value)}>
                    <option value="">— skip —</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></td>
                  {r.cells.map((c, i) => { const s = parseShift(c); return (
                    <td key={i} className={`p-1 rounded ${s ? 'bg-gold-700/30' : c ? 'bg-warn-bg text-warn' : ''}`} title={c}>
                      {s ? <>{time(new Date(`${dates[i]}T${s.start}:00+08:00`).toISOString())}–{time(new Date(`${dates[i]}T${s.end}:00+08:00`).toISOString())}<div className="text-silver">{defaultBreak(s.hours) / 60} h break</div></> : c ? `? ${c}` : 'Off'}
                    </td>) })}
                </tr>))}</tbody>
            </table>
          </div>
          <p className="text-xs text-silver mb-3">Names are matched to staff automatically; pick the person once for nicknames (e.g. ELBE) and it's remembered on this device. Breaks: 2 h for 10-hour shifts (opening, mid), 1 h otherwise — edit a shift afterwards if needed. Cells marked "?" aren't read; add those by hand.</p>
          <Button variant="gold" className="w-full" disabled={busy || !shifts.length} onClick={save}>Replace the week of {dayLabel(`${week.monday}T12:00:00+08:00`)} with {shifts.length} shifts</Button>
        </>}
      </div>
    </Modal>
  )
}

const toHHMM = (iso: string) => new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString().slice(11, 16)
