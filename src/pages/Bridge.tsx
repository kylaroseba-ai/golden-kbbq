// BRIDGE-1: the GKB Bridge (Windows program on the Taft laptop) — status, setup, and the ZKTeco time clock.
import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { getBackend } from '../lib/backend'
import { useRpc } from '../lib/hooks'
import { mutate } from '../lib/outbox'
import { dateTime, manilaDate, time } from '../lib/format'
import { testPayload } from '../lib/printLayout'
import { Button, Card, ErrorBox, Field, inputCls, useToast } from '../components/ui'

/** Bridge status for this branch, refreshed every 30 s. */
export function useBridge() {
  const auth = useAuth()
  const q = useRpc<any>('get_bridge_status', { p_branch: auth.branchId }, { enabled: !!auth.branchId, refetchInterval: 30_000, cache: true })
  return { installed: !!q.data?.installed, online: !!q.data?.online, data: q.data, refetch: q.refetch }
}

/** Shown on billing and the shift page when the Bridge is installed but not answering. */
export function BridgeBanner() {
  const b = useBridge()
  if (b.installed && b.online && b.data?.info?.printer === 'paused') return (
    <div className="rounded-xl border border-charcoal-600 bg-charcoal-800 p-3 mb-3 text-sm">
      <strong>Printing is paused.</strong> The GKB Bridge is on but set not to print or open the drawer. Sales are still recorded; receipts wait in the system.
    </div>)
  if (!b.installed || b.online) return null
  return (
    <div className="rounded-xl border border-warn/50 bg-warn-bg/40 text-warn p-3 mb-3 text-sm">
      <strong>Printer offline.</strong> {b.data?.last_seen_at ? `The GKB Bridge on the laptop hasn't answered since ${dateTime(b.data.last_seen_at)}.` : "The GKB Bridge hasn't connected yet."}
      Sales are still recorded; receipts print when it's back. Use the booklet meanwhile, and check that the laptop is on and not asleep.
    </div>
  )
}

const PUNCH: Record<number, string> = { 0: 'Check-in', 1: 'Check-out', 2: 'Break-out', 3: 'Break-in', 4: 'OT-in', 5: 'OT-out' }
const RESULT: Record<string, string> = { recorded: 'Recorded', duplicate: 'Repeat (ignored)', unknown: 'Unknown number', not_timed: 'Not timed (admin)',
  ignored: 'Ignored number', flagged: 'Needs checking' }

/** Parse a ZKTeco USB attendance file (…attlog.dat): user no. <tab> yyyy-mm-dd hh:mm:ss <tab> … <tab> state … */
export function parseAttlog(text: string): { zk_number: number; scanned_at: string; punch: number | null }[] {
  const out: { zk_number: number; scanned_at: string; punch: number | null }[] = []
  for (const raw of text.split(/\r?\n/)) {
    const f = raw.trim().split(/\t+/)
    if (f.length < 2 || !/^\d+$/.test(f[0]) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(f[1])) continue
    const state = f.length >= 4 && /^\d+$/.test(f[3]) ? Number(f[3]) : null
    out.push({ zk_number: Number(f[0]), scanned_at: f[1].replace(' ', 'T') + (f[1].length === 16 ? ':00' : '') + '+08:00', punch: state })
  }
  return out
}

export function BridgeAdmin() {
  const auth = useAuth()
  const toast = useToast()
  const b = useBridge()
  const [label, setLabel] = useState('Taft laptop (GKB Bridge)')
  const [key, setKey] = useState<string | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  const register = async () => {
    if (!confirm('Create the GKB Bridge sign-in? You get a Bridge key once — paste it into the Bridge installer on the laptop.')) return
    setBusy(true); setErr(null)
    try {
      const backend = await getBackend()
      const r = await backend.invoke<{ email: string; password: string; device_id: string }>('register-device', { branch_id: auth.branchId, label: label.trim(), kind: 'bridge' })
      const k = { u: import.meta.env.VITE_SUPABASE_URL, k: import.meta.env.VITE_SUPABASE_ANON_KEY, e: r.email, p: r.password, b: auth.branchId, d: r.device_id }
      setKey(btoa(JSON.stringify(k)))
      b.refetch()
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  const info = b.data?.info ?? {}
  return (
    <div className="space-y-4">
      <Card>
        <h3 className="font-bold mb-1">GKB Bridge</h3>
        <p className="text-sm text-silver mb-3">A small program on the Taft laptop that prints receipts on the LAN printer, opens the cash drawer for cash
          payments, and brings in fingerprint scans from the ZKTeco. The laptop must stay on and awake during service.</p>
        {b.installed ? (
          <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-sm">
            <div>Status: {b.online ? <b className="text-ok">Online</b> : <b className="text-bad">Offline</b>} <span className="text-silver">· last seen {b.data?.last_seen_at ? dateTime(b.data.last_seen_at) : 'never'}</span></div>
            <div>Printer: <b className={info.printer === 'ok' ? 'text-ok' : 'text-warn'}>{info.printer ?? '—'}</b>{info.printer_error ? <span className="text-silver"> · {info.printer_error}</span> : ''}</div>
            <div>Time clock: <b className={info.zk === 'ok' ? 'text-ok' : 'text-warn'}>{info.zk ?? '—'}</b>{info.zk_error ? <span className="text-silver"> · {info.zk_error}</span> : ''}</div>
            <div>Last scan: {b.data?.last_scan_at ? dateTime(b.data.last_scan_at) : '—'}</div>
            <div>Waiting to print: {b.data?.queued ?? 0}{Number(b.data?.failed_today) ? <span className="text-bad"> · {b.data.failed_today} failed today</span> : ''}</div>
            <div>Version: {info.version ?? '—'}</div>
          </div>
        ) : <p className="text-sm text-warn mb-2">Not installed yet.</p>}
        <div className="flex flex-wrap gap-2 mt-3">
          {b.installed && <Button onClick={() => mutate('enqueue_print', { p_token: auth.token, p_branch: auth.branchId, p_kind: 'test', p_ref_id: null,
            p_payload: testPayload(auth.branches.find((x) => x.id === auth.branchId)?.name ?? '') })
            .then(() => toast('Test print sent', 'ok')).catch((e) => toast(e.message, 'error'))}>Test print</Button>}
        </div>
        {auth.who.mode === 'personal' && (
          <div className="mt-4 border-t border-charcoal-700 pt-3">
            <div className="grid sm:grid-cols-[1fr_auto] gap-2 items-end">
              <Field label={b.installed ? 'Install the Bridge on another laptop (replaces the old one; revoke it in Devices)' : 'Bridge name'}>
                <input className={inputCls} value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
              <div className="mb-4"><Button variant="gold" disabled={busy || label.trim().length < 3} onClick={register}>{busy ? 'Creating…' : 'Create Bridge key'}</Button></div>
            </div>
            <ErrorBox error={err} />
            {key && (
              <div className="rounded-xl border border-gold-400/50 p-3 text-sm">
                <p className="mb-2"><b>Bridge key — shown only once.</b> Copy it into the Bridge installer on the laptop. It is a password: don't send it in chat or email.</p>
                <textarea readOnly className={`${inputCls} font-mono text-xs h-24`} value={key} onFocus={(e) => e.target.select()} />
                <Button className="mt-2" onClick={() => navigator.clipboard.writeText(key).then(() => toast('Copied', 'ok'))}>Copy</Button>
              </div>)}
          </div>)}
      </Card>
      <TimeClockAdmin />
    </div>
  )
}

function TimeClockAdmin() {
  const auth = useAuth()
  const toast = useToast()
  const zk = useRpc<any>('get_zk_scans', { p_branch: auth.branchId, p_days: 3 }, { enabled: !!auth.branchId })
  const people = useRpc<any[]>('list_people', { p_branch: auth.branchId }, { enabled: !!auth.branchId })
  const [ignore, setIgnore] = useState<string | null>(null)
  const [start, setStart] = useState<string | null>(null)
  const [file, setFile] = useState<{ name: string; scans: ReturnType<typeof parseAttlog> } | null>(null)
  const nums = new Map<string, number>((zk.data?.numbers ?? []).map((n: any) => [n.user_id, n.zk_number]))
  const ign: string = ignore ?? (zk.data?.ignore ?? []).join(', ')
  const setNum = (userId: string, v: string) => mutate('set_zk_number', { p_branch: auth.branchId, p_user_id: userId, p_number: v.trim() === '' ? null : Number(v) })
    .then(() => { toast('Saved', 'ok'); zk.refetch() }).catch((e) => toast(e.message, 'error'))
  return (
    <Card>
      <h3 className="font-bold mb-1">ZKTeco time clock</h3>
      <p className="text-sm text-silver mb-3">Each person's user number on the time clock. Scans from unknown numbers are listed below for you to fix.
        Owner and admins aren't timed.</p>
      <div className="grid sm:grid-cols-2 gap-x-6">
        {(people.data ?? []).filter((p: any) => p.is_active !== false).map((p: any) => (
          <label key={p.id} className="flex items-center justify-between gap-2 py-1 border-b border-charcoal-800 text-sm">
            <span>{p.full_name} <span className="text-silver text-xs">{(p.roles ?? [p.role]).filter(Boolean).join(', ')}</span></span>
            <input className={`${inputCls} !w-20 !min-h-9`} inputMode="numeric" defaultValue={nums.get(p.id) ?? ''} key={`${p.id}:${nums.get(p.id) ?? ''}`}
              onBlur={(e) => e.target.value !== String(nums.get(p.id) ?? '') && setNum(p.id, e.target.value)} />
          </label>))}
      </div>
      <Field label="Numbers to ignore (device admins who aren't staff, e.g. Paulo, Love)" hint="Comma-separated, e.g. 1, 2">
        <div className="flex gap-2"><input className={inputCls} value={ign} onChange={(e) => setIgnore(e.target.value)} />
          <Button onClick={() => mutate('set_zk_ignore', { p_branch: auth.branchId,
            p_numbers: ign.split(/[,\s]+/).filter(Boolean).map(Number).filter((n: number) => n > 0) })
            .then(() => { toast('Saved', 'ok'); setIgnore(null); zk.refetch() }).catch((e) => toast(e.message, 'error'))}>Save</Button></div>
      </Field>

      <Field label="Bring in scans from (date)" hint="The time clock keeps months of scans. Only scans from this date on are brought in — set it to the first day the system is used (TEST: Dec 10 · live: Dec 14, go-live).">
        <div className="flex gap-2">
          <input type="date" className={inputCls} value={start ?? (zk.data?.import_from ?? '')} onChange={(e) => setStart(e.target.value)} />
          <Button onClick={() => mutate('set_zk_start', { p_branch: auth.branchId, p_date: (start ?? '') || null })
            .then(() => { toast('Saved', 'ok'); setStart(null); zk.refetch() }).catch((e) => toast(e.message, 'error'))}>Save</Button></div>
        {!zk.data?.import_from && <p className="text-warn text-xs mt-1">Not set: on its first start the Bridge only reads today's scans, but set a date to be safe.</p>}
      </Field>

      <div className="mt-4 border-t border-charcoal-700 pt-3">
        <h4 className="font-semibold mb-1">Bring in scans from a USB file</h4>
        <p className="text-sm text-silver mb-2">Backup when the Bridge can't reach the time clock: on the ZKTeco, export attendance to a USB stick, then choose the file here (…attlog.dat). Scans already in are skipped.</p>
        <input type="file" accept=".dat,.txt,.csv" className="text-sm" onChange={async (e) => {
          const f = e.target.files?.[0]; if (!f) return
          setFile({ name: f.name, scans: parseAttlog(await f.text()) })
        }} />
        {file && (
          <div className="mt-2 text-sm">
            {file.scans.length === 0 ? <p className="text-bad">No scans found in {file.name}. Is it the attendance file?</p> : <>
              <p>{file.name}: {file.scans.length} scans from {dateTime(file.scans[0].scanned_at)} to {dateTime(file.scans[file.scans.length - 1].scanned_at)}.</p>
              <Button variant="gold" className="mt-2" onClick={() => mutate('import_scans', { p_scans: file.scans, p_source: 'usb', p_branch: auth.branchId })
                .then((r) => { toast(`New ${r.result.new} · recorded ${r.result.recorded} · to check ${r.result.flagged} · unknown ${r.result.unknown}${r.result.old ? ` · ${r.result.old} before the start date (skipped)` : ''}`, 'ok'); setFile(null); zk.refetch() })
                .catch((x) => toast(x.message, 'error'))}>Bring in {file.scans.length} scans</Button></>}
          </div>)}
      </div>

      <div className="mt-4 border-t border-charcoal-700 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <h4 className="font-semibold">Scans in the last 3 days</h4>
          {(zk.data?.scans ?? []).some((s: any) => s.result === 'flagged') && <RecheckScans flaggedDays={[...new Set<string>((zk.data?.scans ?? []).filter((s: any) => s.result === 'flagged').map((s: any) => manilaDate(new Date(new Date(s.scanned_at).getTime() - 4 * 3600_000))))]} onDone={() => zk.refetch()} />}
        </div>
        <ErrorBox error={zk.error} />
        <div className="max-h-80 overflow-y-auto text-sm">
          {(zk.data?.scans ?? []).length === 0 && <p className="text-silver">No scans yet.</p>}
          {(zk.data?.scans ?? []).map((s: any, i: number) => (
            <div key={i} className="grid grid-cols-[110px_1fr_auto] gap-2 py-1 border-b border-charcoal-800">
              <span className="text-silver">{new Date(s.scanned_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })} {time(s.scanned_at)}</span>
              <span>#{s.zk_number} {s.name ?? ''} · {PUNCH[s.punch] ?? '—'}{s.note ? <span className="text-silver"> · {s.note}</span> : ''}</span>
              <span className={`text-right ${s.result === 'recorded' ? 'text-ok' : s.result === 'flagged' || s.result === 'unknown' ? 'text-bad' : 'text-silver'}`}>{RESULT[s.result] ?? s.result}
                {s.result === 'flagged' && <button className="block ml-auto text-xs text-silver underline" onClick={async () => {
                  const reason = prompt('Why is this scan not needed? (e.g. pressed twice, start of break already recorded)')
                  if (!reason) return
                  try { await mutate('dismiss_scan', { p_branch: auth.branchId, p_zk_number: s.zk_number, p_scanned_at: s.scanned_at, p_reason: reason }); zk.refetch() }
                  catch (e: any) { toast(e.message, 'error') }
                }}>Dismiss</button>}</span>
            </div>))}
        </div>
      </div>
    </Card>
  )
}

// RECHECK-1: re-read a day's "needs checking" scans with the current rules (any key, read by status).
function RecheckScans({ flaggedDays, onDone }: { flaggedDays: string[]; onDone: () => void }) {
  const auth = useAuth()
  const toast = useToast()
  const [picked, setDay] = useState(flaggedDays[0] ?? '')
  const day = flaggedDays.includes(picked) ? picked : flaggedDays[0] ?? ''   // the list shrinks after a re-check
  const [busy, setBusy] = useState(false)
  return (
    <div className="flex items-center gap-2">
      {flaggedDays.length > 1 && <select className={`${inputCls} !py-1 !text-sm`} value={day} onChange={(e) => setDay(e.target.value)}>
        {flaggedDays.map((d) => <option key={d} value={d}>{new Date(`${d}T12:00:00+08:00`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}</option>)}</select>}
      <Button disabled={busy || !day} onClick={async () => {
        setBusy(true)
        try {
          const r = (await mutate('recheck_scans', { p_branch: auth.branchId, p_date: day })).result
          toast(`Re-checked ${r.rechecked} scan(s): ${r.recorded} recorded${r.flagged ? `, ${r.flagged} still need checking (add them on the live board)` : ''}`, r.flagged ? 'info' : 'ok')
          onDone()
        } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
      }}>Re-check flagged scans{flaggedDays.length === 1 ? ` (${new Date(`${day}T12:00:00+08:00`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })})` : ''}</Button>
    </div>
  )
}
