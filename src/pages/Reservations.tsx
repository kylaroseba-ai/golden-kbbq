import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { getBackend } from '../lib/backend'
import { deviceNow, useRpc } from '../lib/hooks'
import { mutate } from '../lib/outbox'
import { dateTime, manilaDate, time } from '../lib/format'
import { Button, Empty, ErrorBox, Field, Logo, Modal, PageHeader, Pill, Tabs, inputCls, useToast } from '../components/ui'

// Staff reservation list (§7.2, §7.4)
export function ReservationsPage() {
  const auth = useAuth()
  const toast = useToast()
  const nav = useNavigate()
  const today = manilaDate(deviceNow())
  const tomorrow = manilaDate(new Date(deviceNow().getTime() + 86400_000))
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const list = useRpc<any[]>('get_reservations', { p_branch: auth.branchId, p_from: from, p_to: to }, { refetchInterval: 30_000, cache: true })
  const [newOpen, setNewOpen] = useState(false)
  const [holding, setHolding] = useState<any>(null)
  // RES-BADGE-1: bookings whose date passed while still pending (never confirmed or declined)
  const stale = useRpc<any[]>('list_past_pending', { p_branch: auth.branchId }, { enabled: !!auth.branchId, refetchInterval: 60_000 })
  const [showStale, setShowStale] = useState(false)
  const closePast = (id: string, status: 'no_show' | 'cancelled') =>
    mutate('close_past_booking', { p_token: auth.token, p_reservation_id: id, p_status: status })
      .then(() => { toast(status === 'no_show' ? 'Marked no-show' : 'Marked cancelled', 'ok'); stale.refetch() }).catch((e) => toast(e.message, 'error'))
  const seen = useRef<Set<string> | null>(null)

  // New booking → sound on the front-desk device (§7.2)
  useEffect(() => {
    const pending = new Set((list.data ?? []).filter((r) => r.status === 'pending').map((r) => r.id))
    if (seen.current && [...pending].some((id) => !seen.current!.has(id))) {
      try { const a = new AudioContext(); const o = a.createOscillator(); o.frequency.value = 988; o.connect(a.destination); o.start(); o.stop(a.currentTime + 0.4) } catch { /* sound needs a tap first */ }
      toast('New booking request!', 'info')
    }
    seen.current = pending
  }, [list.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const act = (name: string, args: Record<string, unknown>) =>
    mutate(name, { p_token: auth.token, ...args }).then(() => list.refetch()).catch((e) => toast(e.message, 'error'))

  const all = list.data ?? []
  const pending = all.filter((r) => r.status === 'pending')
  const counts = ['pending', 'confirmed', 'seated', 'no_show'].map((k) => [k, all.filter((r) => r.status === k).length] as const).filter(([, n]) => n > 0)
  const range = from === today && to === today ? 'today' : from === tomorrow && to === tomorrow ? 'tomorrow' : 'week'
  const setRange = (v: string) => { if (v === 'today') { setFrom(today); setTo(today) } else if (v === 'tomorrow') { setFrom(tomorrow); setTo(tomorrow) } else { setFrom(today); setTo(manilaDate(new Date(deviceNow().getTime() + 7 * 86400_000))) } }

  return (
    <div>
      {pending[0] && (
        <div className="rounded-2xl border border-gold-600/70 bg-gold-700/20 p-4 mb-5 flex flex-wrap items-center gap-3">
          <span className="text-2xl">🔔</span>
          <div className="flex-1 min-w-48"><div className="font-semibold text-gold-200">New booking · waiting for confirmation</div>
            <div className="text-sm">{pending[0].customer_name} · {pending[0].party_size} pax · {dateTime(pending[0].reserved_for)}{pending[0].notes ? ` · ${pending[0].notes}` : ''}</div></div>
          {pending[0].phone
            ? <a href={`tel:${pending[0].phone}`} className="min-h-11 px-4 rounded-xl bg-charcoal-800 border border-charcoal-700 grid place-items-center text-sm font-medium">Call guest</a>
            : pending[0].email && <a href={`mailto:${pending[0].email}`} className="min-h-11 px-4 rounded-xl bg-charcoal-800 border border-charcoal-700 grid place-items-center text-sm font-medium">Email guest</a>}
          <Button variant="gold" disabled={pending[0].deposit_status === 'pending'} onClick={() => act('confirm_reservation', { p_reservation_id: pending[0].id })}>Confirm &amp; send {pending[0].email ? 'email' : ''}{pending[0].email && pending[0].phone ? ' + ' : ''}{pending[0].phone ? 'SMS' : ''}</Button>
        </div>
      )}
      <PageHeader eyebrow="Service" title="Reservations">
        <Tabs value={range} onChange={setRange} items={[['today', 'Today'], ['tomorrow', 'Tomorrow'], ['week', 'Next 7 days']]} />
        <Button variant="gold" onClick={() => setNewOpen(true)}>+ Phone / FB booking</Button>
      </PageHeader>
      {(stale.data ?? []).length > 0 && (
        <div className="rounded-2xl border border-warn/50 bg-warn-bg/30 p-3 mb-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex-1"><strong>{stale.data!.length} past booking{stale.data!.length > 1 ? 's were' : ' was'} never confirmed or declined.</strong> Close {stale.data!.length > 1 ? 'them' : 'it'} as no-show or cancelled — the guest gets no message.</span>
            <Button onClick={() => setShowStale(!showStale)}>{showStale ? 'Hide' : 'Review'}</Button>
          </div>
          {showStale && (stale.data ?? []).map((b: any) => (
            <div key={b.id} className="flex flex-wrap items-center gap-2 py-2 border-t border-charcoal-700 mt-2">
              <span className="flex-1">{b.code} · {b.customer_name} · {b.party_size} pax · {dateTime(b.reserved_for)} <span className="text-silver">({b.source})</span></span>
              <Button onClick={() => closePast(b.id, 'no_show')}>No-show</Button>
              <Button variant="ghost" onClick={() => closePast(b.id, 'cancelled')}>Cancelled</Button>
            </div>))}
        </div>)}
      {counts.length > 0 && <div className="flex flex-wrap gap-2 mb-4">{counts.map(([k, n]) => <Pill key={k} tone={k}>{n} {k.replace('_', '-')}</Pill>)}</div>}
      <ErrorBox error={list.error} />
      {all.length === 0 && <Empty>No bookings in this range.</Empty>}
      <div className="space-y-2">
        {all.map((r) => (
          <div key={r.id} className={`rounded-2xl border bg-charcoal-900 p-4 flex flex-wrap items-center gap-x-5 gap-y-3 ${r.status === 'pending' ? 'border-gold-600/70' : 'border-charcoal-700'}`}>
            <div className="w-20"><div className="font-display text-xl font-bold">{time(r.reserved_for).replace(/ [AP]M/, '')}</div>{range !== 'today' && <div className="text-xs text-silver">{r.reserved_for.slice(5, 10)}</div>}</div>
            <div className="flex-1 min-w-52">
              <div className="font-semibold">{r.customer_name}</div>
              <div className="text-sm text-silver">{r.party_size} pax{r.table_labels ? ` · ${r.table_labels}` : ''} · {r.package_name ?? r.package_interest.replace(/_/g, ' ')} · {r.code}{r.notes ? ` · “${r.notes}”` : ''}</div>
              {Number(r.deposit_amount) > 0 && <div className="text-xs mt-1"><Pill tone={r.deposit_status === 'pending' ? 'warn' : r.deposit_status === 'forfeited' ? 'bad' : 'ok'}>
                ₱{Number(r.deposit_amount).toLocaleString()} fee · GCash {r.deposit_ref ?? '—'} · {r.deposit_status === 'pending' ? 'not checked yet' : r.deposit_status}</Pill></div>}
              {r.messages?.some((m: any) => m.channel !== 'sms' || m.status !== 'cancelled') && <div className="text-xs text-silver mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">{r.messages.filter((m: any) => m.channel !== 'sms' || m.status !== 'cancelled').map((m: any) => (
                <span key={m.id ?? m.event + m.channel} className={m.status === 'failed' ? 'text-bad' : ''} title={m.error ?? ''}>
                  {m.channel.toUpperCase()} {m.event}: {m.status === 'failed' ? (m.error?.startsWith('Not sent') ? m.error : 'failed') : m.status}
                  {m.status === 'failed' && m.id && <button className="ml-1.5 underline text-gold-300" onClick={() => act('retry_message', { p_message_id: m.id })}>Retry</button>}
                </span>))}</div>}
            </div>
            <Pill tone={r.status}>{r.status === 'no_show' ? 'No-show' : r.status[0].toUpperCase() + r.status.slice(1)}</Pill>
            <div className="flex flex-wrap gap-2">
              {r.status === 'pending' && <><Button onClick={() => { const reason = prompt('Reason (e.g. fully booked — suggest another time)'); if (reason) act('decline_reservation', { p_reservation_id: r.id, p_reason: reason }) }}>Decline</Button>
                {r.deposit_status === 'pending' && <Button onClick={() => confirm(`Did you receive ₱${Number(r.deposit_amount).toLocaleString()} by GCash, ref ${r.deposit_ref}?`) &&
                  mutate('verify_reservation_deposit', { p_reservation_id: r.id, p_received: true }).then(() => list.refetch()).catch((e) => toast(e.message, 'error'))}>Fee received</Button>}
                <Button variant="gold" disabled={r.deposit_status === 'pending'} onClick={() => act('confirm_reservation', { p_reservation_id: r.id })}>Confirm</Button></>}
              {['pending', 'confirmed'].includes(r.status) && <Button onClick={() => setHolding(r)}>{r.table_labels ? 'Change tables' : 'Hold tables'}</Button>}
              {r.status === 'confirmed' && <><Button onClick={() => act('mark_no_show', { p_reservation_id: r.id })}>{r.suggest_no_show ? 'No-show?' : 'No-show'}</Button>
                <Button variant="gold" onClick={() => nav('/floor', { state: { reservation: r.id } })}>Seat</Button>
                <Button variant="ghost" onClick={() => { const reason = prompt('Cancellation note'); if (reason !== null) act('decline_reservation', { p_reservation_id: r.id, p_reason: reason, p_status: 'cancelled' }) }}>Cancel</Button></>}
            </div>
          </div>
        ))}
      </div>
      {newOpen && <StaffBooking onClose={() => { setNewOpen(false); list.refetch() }} />}
      {holding && <HoldTables r={holding} onClose={() => { setHolding(null); list.refetch() }} />}
    </div>
  )
}

function StaffBooking({ onClose }: { onClose: () => void }) {
  const auth = useAuth()
  const boot = useRpc<any>('get_bootstrap', { p_branch: auth.branchId }, { cache: true, staleTime: 60_000 })
  // the branch's own packages (F5): unli packages, then set meals
  const pkgs = (boot.data?.menu_items ?? []).filter((m: any) => m.is_active && (m.item_type === 'unli_package' || m.item_type === 'set_meal'))
    .sort((a: any, b: any) => Number(a.item_type !== 'unli_package') - Number(b.item_type !== 'unli_package'))
  const [f, setF] = useState<any>({ date: manilaDate(deviceNow()), time: '18:00', party_size: 4, package_menu_item_id: '', package_interest: 'not_sure', source: 'phone' })
  const [err, setErr] = useState<unknown>(null)
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value })
  return (
    <Modal open onClose={onClose} title="New booking (phone / Facebook)">
      <div className="grid grid-cols-2 gap-x-3">
        <Field label="Date"><input type="date" className={inputCls} value={f.date} onChange={set('date')} /></Field>
        <Field label="Time"><input type="time" step={1800} className={inputCls} value={f.time} onChange={set('time')} /></Field>
        <Field label="Party size"><input type="number" min={1} className={inputCls} value={f.party_size} onChange={set('party_size')} /></Field>
        <Field label="Source"><select className={inputCls} value={f.source} onChange={set('source')}>{['phone', 'facebook', 'walk_in'].map((s) => <option key={s}>{s}</option>)}</select></Field>
      </div>
      <Field label="Name"><input className={inputCls} value={f.customer_name ?? ''} onChange={set('customer_name')} /></Field>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Mobile"><input className={inputCls} inputMode="tel" value={f.phone ?? ''} onChange={set('phone')} placeholder="0917…" /></Field>
        <Field label="Email (optional)" hint="We email the confirmation. Leave blank if you'll text or message them yourself."><input className={inputCls} type="email" value={f.email ?? ''} onChange={set('email')} /></Field>
      </div>
      <Field label="Package"><select className={inputCls} value={f.package_menu_item_id} onChange={(e) => {
          const m = pkgs.find((x: any) => x.id === e.target.value)
          setF({ ...f, package_menu_item_id: e.target.value, package_interest: !m ? 'not_sure' : m.item_type === 'unli_package' ? 'unli' : m.lunch_only ? 'lunch' : 'set' })
        }}>
        {pkgs.map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}<option value="">Not sure</option></select></Field>
      <Field label="Notes"><input className={inputCls} value={f.notes ?? ''} onChange={set('notes')} /></Field>
      <ErrorBox error={err} />
      <Button variant="gold" className="w-full" onClick={() => mutate('create_staff_reservation', { p_token: auth.token, p_branch: auth.branchId, p_booking: f }).then(onClose).catch(setErr)}>Save &amp; confirm</Button>
    </Modal>
  )
}

// Cloudflare Turnstile, drawn when the form appears (it may appear after the page loads, e.g. after picking a branch).
const TS_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

/** Cloudflare's anti-spam check. PERF-1: if it can't load (weak signal, blocked), say so and offer Retry instead of an empty box. */
function Turnstile({ siteKey, onToken }: { siteKey: string; onToken: (t: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let id: string | undefined, gone = false
    setState('loading')
    const fail = () => { if (!gone && !id) { setState('failed'); onToken('') } }
    const timer = window.setTimeout(() => { if (!id) fail() }, 15_000)
    const draw = () => {
      const ts = (window as any).turnstile
      if (gone || !box.current || !ts) return
      window.clearTimeout(timer)
      id = ts.render(box.current, { sitekey: siteKey, theme: 'dark', callback: onToken,
        'expired-callback': () => onToken(''), 'error-callback': () => { onToken(''); return false } })
      setState('ready')
    }
    let sc: HTMLScriptElement | null = null
    if ((window as any).turnstile) draw()
    else {
      sc = document.getElementById('cf-turnstile-js') as HTMLScriptElement | null
      if (sc && attempt > 0) { sc.remove(); sc = null }   // Retry: fetch the script again
      if (!sc) {
        sc = document.createElement('script')
        sc.id = 'cf-turnstile-js'; sc.src = TS_SRC; sc.async = true
        document.head.appendChild(sc)
      }
      sc.addEventListener('load', draw)
      sc.addEventListener('error', fail)
    }
    return () => {
      gone = true; window.clearTimeout(timer)
      sc?.removeEventListener('load', draw); sc?.removeEventListener('error', fail)
      if (id) (window as any).turnstile?.remove(id)
    }
  }, [siteKey, attempt]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="relative mb-3">
      <div ref={box} className={state === 'failed' ? 'hidden' : 'min-h-[65px]'} />
      {state === 'loading' && <p className="absolute left-0 top-6 text-xs text-silver pointer-events-none">Loading the security check…</p>}
      {state === 'failed' && (
        <div className="rounded-xl border border-red-400/40 bg-red-950/30 p-3 text-sm">
          <p className="mb-2">Couldn't load the security check. Please check your internet connection.</p>
          <button type="button" className="rounded-lg bg-gold-400 text-charcoal-950 font-semibold px-4 py-2" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </div>
      )}
    </div>
  )
}

// ───── Public booking page (§7.1) — ivory / gold / black, mobile-first ─────
export function BookPage() {
  // F5: customers pick the branch first; ?branch=TAFT in a link (e.g. a Facebook post) skips the picker
  const [branchCode, setBranchCodeState] = useState<string | null>(new URLSearchParams(location.search).get('branch')?.toUpperCase() ?? null)
  const setBranchCode = (c: string | null) => {
    setBranchCodeState(c)
    const u = new URL(location.href); if (c) u.searchParams.set('branch', c); else u.searchParams.delete('branch')
    history.replaceState(null, '', u.toString())
  }
  const [branches, setBranches] = useState<any[] | null>(null)
  useEffect(() => { getBackend().then((b) => b.rpc('public_branches', {})).then(setBranches).catch((e) => setErr(e.message)) }, [])
  const branch = branches?.find((b) => b.code === branchCode)
  const packages: any[] = branch?.packages ?? []
  const [date, setDate] = useState(manilaDate(new Date(Date.now() + 86400_000)))
  const [party, setParty] = useState(4)
  const [pkgId, setPkgId] = useState('')
  useEffect(() => { setPkgId(packages[0]?.id ?? '') }, [branch?.code]) // eslint-disable-line react-hooks/exhaustive-deps
  const interest = packages.find((p) => p.id === pkgId)?.interest ?? 'not_sure'
  const [slot, setSlot] = useState('')
  const [form, setForm] = useState({ customer_name: '', phone: '', email: '', notes: '', consent_privacy: false, deposit_ref: '' })
  // BOOK-2: email is required (confirmations go by email until SMS is set up); mobile is optional
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())
  const [avail, setAvail] = useState<any>(null)
  const [done, setDone] = useState<any>(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    setSlot('')
    if (!branchCode) return
    getBackend().then((b) => b.rpc('public_availability', { p_branch_code: branchCode, p_date: date, p_party: party, p_interest: interest }))
      .then(setAvail).catch((e) => setErr(e.message))
  }, [date, party, interest, branchCode])

  // Cloudflare Turnstile anti-spam check; the Edge Function verifies the token. Each token works once,
  // so the box is drawn again (new key) after a failed booking.
  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY
  const [token, setToken] = useState('')
  const [tsKey, setTsKey] = useState(0)

  const submit = async () => {
    setErr('')
    try {
      const booking = { ...form, date, time: slot, party_size: party, package_interest: interest, package_menu_item_id: pkgId || null }
      // The Edge Function verifies Cloudflare Turnstile, then creates the booking.
      const r = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/public-booking`, { method: 'POST',
        headers: { 'content-type': 'application/json', apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '' },
        body: JSON.stringify({ branch_code: branchCode, booking, turnstile_token: token }) })
        .then(async (x) => { const j = await x.json().catch(() => ({})); if (!x.ok) throw new Error(j.message ?? `Booking failed (error ${x.status}).`); return j })
      setDone(r)
    } catch (e) {
      // A network-level failure (offline, blocked, server unreachable) shows as a TypeError: say so plainly.
      setErr(e instanceof TypeError ? 'We couldn’t reach the booking server. Check your internet connection and try again, or call the restaurant.' : (e as Error).message)
      if (siteKey) { setToken(''); setTsKey((k) => k + 1) }
    }
  }

  const ic = 'w-full min-h-12 rounded-xl border border-charcoal-700 bg-charcoal-800 px-3.5 text-[#ece6da] placeholder:text-silver/50 focus:outline-none focus:border-gold-500'
  const branchName = (branch?.name ?? avail?.branch?.name ?? '').replace('Golden Korean BBQ — ', '')
  const t12 = (v?: string) => v ? new Date(`2000-01-01T${v}:00`).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }).replace(':00', '') : ''
  const DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']
  const closedText = (b: any) => (b?.closed_weekdays ?? []).length ? ` · Closed ${(b.closed_weekdays as number[]).map((d) => DAYS[d]).join(', ')}` : ''
  const when = new Date(`${date}T12:00:00+08:00`).toLocaleDateString('en-PH', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'Asia/Manila' })
  const slotLabel = avail?.slots?.find((x: any) => x.time === slot)?.label
  const fee = avail?.reservation_fee
  const needsFee = !!fee && party >= Number(fee.min_party)
  return (
    <div className="min-h-full bg-black text-[#ece6da]">
      <header className="border-b border-charcoal-800">
        <div className="max-w-5xl mx-auto px-4 h-20 flex items-center justify-between"><Logo className="h-12" />
          {branch && !done ? <button className="label underline underline-offset-4" onClick={() => setBranchCode(null)}>{branchName} · change</button> : <span className="label">{branchName}</span>}</div>
      </header>
      <main className="max-w-5xl mx-auto px-4 py-10 grid lg:grid-cols-[1fr_440px] gap-10 items-start">
        <div className="hidden lg:block pt-6">
          <div className="label text-gold-400 mb-3">Unlimited Korean barbecue</div>
          <h1 className="font-display text-5xl font-bold leading-tight mb-5">Grilled at your table. Gold on every plate.</h1>
          <p className="text-silver mb-8 max-w-md">Samgyupsal, marinated meats and banchan refills for two full hours.{branch ? ` Open ${t12(branch.opening_time)} – ${t12(branch.closing_time)} · last unlimited seating ${t12(branch.last_unli_seating_time)}${closedText(branch)}.` : ''}</p>
          <div className="flex gap-10"><div><div className="font-display text-2xl font-bold">2 hrs</div><div className="text-xs text-silver">dining time</div></div>
            <div><div className="font-display text-2xl font-bold">{branch ? t12(branch.last_unli_seating_time) : '—'}</div><div className="text-xs text-silver">last unli seating</div></div>
            <div><div className="font-display text-2xl font-bold">Email</div><div className="text-xs text-silver">confirmation</div></div></div>
        </div>
        {!branchCode || (branches && !branch) ? (
          <div className="rounded-3xl bg-charcoal-900 border border-charcoal-700 p-6">
            <h2 className="font-display text-xl font-bold text-gold-300 mb-1">Choose a branch</h2>
            <p className="text-sm text-silver mb-5">{branchCode && branches && !branch ? 'That branch link is not valid. ' : ''}Where would you like to eat?</p>
            {!branches && !err && <p className="text-sm text-silver">Loading…</p>}
            {err && <p className="rounded-xl bg-bad-bg text-bad p-3 mb-3 text-sm">{err}</p>}
            <div className="space-y-3">
              {(branches ?? []).map((b) => (
                <button key={b.code} onClick={() => setBranchCode(b.code)} className="w-full text-left rounded-2xl border border-charcoal-700 bg-charcoal-800 hover:border-gold-500 p-4">
                  <div className="font-display text-lg font-bold">{b.name.replace('Golden Korean BBQ — ', '')}</div>
                  <div className="text-sm text-silver">{b.address}</div>
                  <div className="text-sm text-silver">{t12(b.opening_time)} – {t12(b.closing_time)}{closedText(b)}{b.phone ? ` · ${b.phone}` : ''}</div>
                </button>))}
            </div>
          </div>
        ) : done ? (
          <div className="rounded-3xl bg-charcoal-900 border border-charcoal-700 p-7 text-center">
            <div className="size-16 rounded-full bg-gold-400 text-charcoal-950 grid place-items-center text-3xl mx-auto mb-4">✓</div>
            <h2 className="font-display text-2xl font-bold mb-1">Request received, {form.customer_name.split(' ')[0]}</h2>
            <p className="text-silver text-sm mb-6">The restaurant will confirm shortly. We'll email you at {form.email}.</p>
            <div className="rounded-2xl border border-charcoal-700 divide-y divide-charcoal-800 text-sm text-left mb-6">
              {[['Branch', branchName], ['Date', when], ['Time', slotLabel], ['Guests', String(party)], ['Package', packages.find((p) => p.id === pkgId)?.name ?? 'Not sure'], ['Reference', done.code]].map(([k, v]) => (
                <div key={k} className="flex justify-between px-4 py-3"><span className="text-silver">{k}</span><span className={`font-semibold ${k === 'Reference' ? 'text-gold-300 tracking-wider' : ''}`}>{v}</span></div>))}
            </div>
            <ol className="text-left text-sm space-y-3">
              <li className="flex gap-3"><span className="size-3 mt-1 rounded-full bg-gold-400" /><span><b>Booking received</b><br /><span className="text-silver">Just now</span></span></li>
              <li className="flex gap-3"><span className="size-3 mt-1 rounded-full border border-gold-400" /><span><b>Confirmed by staff</b><br /><span className="text-silver">You'll get an email{form.phone ? ' (and a text, once SMS is set up)' : ''}</span></span></li>
              <li className="flex gap-3"><span className="size-3 mt-1 rounded-full border border-gold-400" /><span><b>Reminder</b><br /><span className="text-silver">We'll email you before your booking</span></span></li>
            </ol>
            <p className="text-xs text-silver mt-6">Questions or changes? Call {avail?.branch?.phone}.</p>
          </div>
        ) : (
          <div className="rounded-3xl bg-charcoal-900 border border-charcoal-700 p-6">
            <h2 className="font-display text-xl font-bold text-gold-300 mb-5">Reserve your table</h2>
            <div className="grid grid-cols-2 gap-3 mb-4">
              <label className="block"><span className="text-sm text-silver">Date</span><input type="date" className={ic} value={date} min={manilaDate()} onChange={(e) => setDate(e.target.value)} /></label>
              <label className="block"><span className="text-sm text-silver">Guests</span><input type="number" min={1} max={avail?.max_online_party ?? 16} className={ic} value={party} onChange={(e) => setParty(Number(e.target.value))} /></label>
            </div>
            {party > Number(avail?.max_online_party ?? 50) && <p className="text-sm text-bad mb-3">For groups over {avail?.max_online_party}, please call {avail?.branch?.phone}.</p>}
            {avail?.closed && <p className="rounded-xl bg-warn-bg text-warn p-3 mb-3 text-sm">We are closed on this day. Please pick another date.</p>}
            <div className="grid grid-cols-2 gap-2 mb-4">
              {[...packages.map((p) => [p.id, p.name, p.interest === 'lunch' ? `₱${Number(p.price).toFixed(0)} · lunch ${t12(branch?.lunch_from)}–${t12(branch?.lunch_to)}` : p.interest === 'set' ? `₱${Number(p.price).toFixed(0)}` : `₱${Number(p.price).toFixed(0)}/person`]), ['', 'Not sure', '']].map(([v, l, sub]) => (
                <button key={v} onClick={() => setPkgId(v)} className={`min-h-11 rounded-xl border text-sm px-2 py-1.5 ${pkgId === v ? 'border-gold-400 bg-gold-400/10 text-gold-200 font-semibold' : 'border-charcoal-700 bg-charcoal-800'}`}>
                  {l}{sub ? <span className="block text-xs text-silver font-normal">{sub}</span> : null}</button>))}
            </div>
            <span className="text-sm text-silver">Time</span>
            <div className="grid grid-cols-4 gap-2 mt-1 mb-5">
              {(avail?.slots ?? []).map((s: any) => (
                <button key={s.time} disabled={!s.available} onClick={() => setSlot(s.time)}
                  className={`min-h-11 rounded-xl border text-sm transition ${slot === s.time ? 'bg-gold-400 text-charcoal-950 border-gold-400 font-semibold' : s.available ? 'bg-charcoal-800 border-charcoal-700 hover:border-gold-600' : 'border-transparent text-silver/30 line-through'}`}>{s.label.replace(':00 ', ' ')}</button>
              ))}
            </div>
            <div className="space-y-3 mb-4">
              <label className="block"><span className="text-sm text-silver">Full name</span><input className={ic} autoComplete="name" placeholder="Juan Dela Cruz" value={form.customer_name} onChange={(e) => setForm({ ...form, customer_name: e.target.value })} /></label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block"><span className="text-sm text-silver">Email</span><input className={ic} type="email" autoComplete="email" placeholder="you@email.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
                <label className="block"><span className="text-sm text-silver">Mobile (optional)</span><input className={ic} inputMode="tel" autoComplete="tel" placeholder="09XX XXX XXXX" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
              </div>
              {form.email.trim() !== '' && !emailOk && <p className="text-xs text-warn -mt-1">Check the email address — we'll send your confirmation there.</p>}
              <label className="block"><span className="text-sm text-silver">Notes (birthday, high chair, PWD access)</span><input className={ic} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
              {fee && party >= Number(fee.min_party) && (
                <div className="rounded-xl border border-gold-600/60 bg-gold-400/5 p-3 text-sm">
                  <p className="font-semibold text-gold-200 mb-1">Reservation fee for groups of {fee.min_party}+: ₱{Number(fee.amount).toLocaleString()}</p>
                  <p className="text-silver mb-2">Send it by GCash{fee.gcash_number ? <> to <b className="text-[#ece6da]">{fee.gcash_number}</b>{fee.gcash_name ? ` (${fee.gcash_name})` : ''}</> : ''}, then enter the reference number.
                    It is deducted from your bill. Non-refundable if you cancel or don’t show up.</p>
                  <input className={ic} placeholder="GCash reference no." value={form.deposit_ref} onChange={(e) => setForm({ ...form, deposit_ref: e.target.value })} />
                </div>)}
              <label className="flex gap-3 items-start text-sm text-silver">
                <input type="checkbox" className="mt-1 size-5 accent-[#d4b062]" checked={form.consent_privacy} onChange={(e) => setForm({ ...form, consent_privacy: e.target.checked })} />
                <span>I agree that Golden Korean BBQ may use my name and contact details only to handle this reservation (Data Privacy Act, RA 10173).</span>
              </label>
            </div>
            {siteKey && <Turnstile key={tsKey} siteKey={siteKey} onToken={setToken} />}
            {err && <p className="rounded-xl bg-bad-bg text-bad p-3 mb-3 text-sm">{err}</p>}
            <button className="w-full min-h-14 rounded-xl bg-gold-400 text-charcoal-950 text-base font-bold disabled:opacity-40 hover:bg-gold-300 transition"
              disabled={!slot || !form.customer_name || !emailOk || !form.consent_privacy || (needsFee && !form.deposit_ref.trim()) || (!!siteKey && !token)} onClick={submit}>Book now</button>
            {siteKey && !token && slot && form.customer_name && emailOk && form.consent_privacy && <p className="text-xs text-warn text-center mt-2">Finish the anti-spam check above to book.</p>}
            <p className="text-xs text-silver text-center mt-3">You'll get a confirmation by email once the restaurant confirms, and a reminder before your booking.</p>
          </div>
        )}
      </main>
    </div>
  )
}

// RES-TABLE-1: hold one or more tables for a booking (merged for big groups)
function HoldTables({ r, onClose }: { r: any; onClose: () => void }) {
  const auth = useAuth()
  const toast = useToast()
  const floor = useRpc<any>('get_floor', { p_branch: auth.branchId }, { cache: true })
  const tables: any[] = (floor.data?.tables ?? []).filter((x: any) => !x.is_takeout)
  const [picked, setPicked] = useState<string[]>(r.table_ids ?? (r.table_id ? [r.table_id] : []))
  const seats = tables.filter((x) => picked.includes(x.id)).reduce((a, x) => a + Number(x.seats ?? 0), 0)
  const save = (ids: string[]) => mutate('hold_tables', { p_token: auth.token, p_reservation_id: r.id, p_table_ids: ids })
    .then(() => { toast(ids.length ? 'Tables held' : 'Tables released', 'ok'); onClose() }).catch((e) => toast(e.message, 'error'))
  return (
    <Modal open onClose={onClose} title={`Hold tables · ${r.customer_name}`}>
      <p className="text-sm text-silver mb-3">{r.party_size} pax · {time(r.reserved_for)}. Tap the tables to keep for this booking; several are merged when they're seated.</p>
      <div className="flex flex-wrap gap-2 mb-3">
        {tables.map((x) => (
          <button key={x.id} onClick={() => setPicked(picked.includes(x.id) ? picked.filter((i) => i !== x.id) : [...picked, x.id])}
            className={`min-h-12 min-w-14 rounded-xl border px-2 font-bold ${picked.includes(x.id) ? 'border-gold-400 bg-gold-400/15 text-gold-200' : 'border-charcoal-700 bg-charcoal-800'}`}>
            T{x.label}<div className="text-[10px] font-normal text-silver">{x.seats} seats</div></button>))}
      </div>
      <p className={`text-sm mb-3 ${seats && seats < r.party_size ? 'text-warn' : 'text-silver'}`}>{picked.length} table{picked.length === 1 ? '' : 's'} · {seats} seats{seats && seats < r.party_size ? ` — fewer than ${r.party_size} guests` : ''}</p>
      <div className="flex gap-2">
        <Button variant="gold" className="flex-1" disabled={!picked.length} onClick={() => save(picked)}>Hold {picked.length || ''} table{picked.length === 1 ? '' : 's'}</Button>
        {(r.table_ids?.length || r.table_id) && <Button onClick={() => save([])}>Release</Button>}
      </div>
    </Modal>
  )
}
