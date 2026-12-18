// PUSH-1: "Phone alerts" — turn on push alerts for this phone/tablet and pick which kinds it gets.
// iPhone/iPad: push works only from the app added to the Home Screen (iOS 16.4+).
import { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth'
import { mutate } from '../lib/outbox'
import { Button, Card, useToast } from './ui'

export const ALERT_GROUPS: { key: string; label: string; hint: string; kinds: string[] }[] = [
  { key: 'bookings', label: 'Bookings', hint: 'New and unconfirmed reservations', kinds: ['reservation_new', 'reservation_unconfirmed'] },
  { key: 'stock', label: 'Stock', hint: 'Out of stock, low stock, expiring, reorder lists', kinds: ['stock_out', 'stock_low', 'expiry_digest', 'reorder_submitted', 'reorder_waiting', 'reorder_approved_for_owner'] },
  { key: 'staff', label: 'Staff', hint: 'Late, missed time-outs, unknown scans, PIN lockouts', kinds: ['staff_late', 'scan_flagged', 'scan_unknown', 'pin_lockout'] },
  { key: 'counts', label: 'Counts', hint: 'Counts waiting for approval', kinds: ['count_submitted'] },
  { key: 'problems', label: 'Problems', hint: 'Printer failed, offline actions rejected', kinds: ['print_failed', 'sync_conflict', 'late_sync'] },
]
const PREF_KEY = 'push-groups'

const keyBytes = (b64: string) => {
  const s = (b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
}
const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true

export function PushAlerts() {
  const auth = useAuth()
  const toast = useToast()
  const [sub, setSub] = useState<PushSubscription | null>(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [groups, setGroups] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(PREF_KEY) ?? 'null') ?? ALERT_GROUPS.map((g) => g.key) } catch { return ALERT_GROUPS.map((g) => g.key) }
  })
  useEffect(() => {
    if (!supported()) { setReady(true); return }
    navigator.serviceWorker.getRegistration().then((r) => r?.pushManager.getSubscription()).then((s) => setSub(s ?? null)).finally(() => setReady(true))
  }, [])

  const kinds = (gs: string[]) => ALERT_GROUPS.filter((g) => gs.includes(g.key)).flatMap((g) => g.kinds)
  const save = (s: PushSubscription, gs: string[]) => {
    const j = s.toJSON()
    return mutate('set_push_subscription', { p_token: auth.token, p_branch: auth.branchId, p_endpoint: s.endpoint, p_keys: j.keys, p_kinds: kinds(gs) })
  }

  const turnOn = async () => {
    setBusy(true)
    try {
      if ((await Notification.requestPermission()) !== 'granted') { toast('Alerts are blocked for this app. Allow notifications in the phone settings, then try again.', 'error'); return }
      const reg = await navigator.serviceWorker.ready
      const url = import.meta.env.VITE_SUPABASE_URL, anon = import.meta.env.VITE_SUPABASE_ANON_KEY
      const res = await fetch(`${url}/functions/v1/push-fanout`, { headers: { apikey: anon!, Authorization: `Bearer ${anon}` } })
      const { publicKey } = await res.json()
      if (!publicKey) throw new Error('Push is not set up on the server yet.')
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) })
      await save(s, groups)
      setSub(s)
      toast('Alerts are on for this phone', 'ok')
    } catch (e: any) { toast(e?.message ?? 'Could not turn on alerts.', 'error') } finally { setBusy(false) }
  }
  const turnOff = async () => {
    if (!sub) return
    setBusy(true)
    try { await mutate('remove_push_subscription', { p_endpoint: sub.endpoint }); await sub.unsubscribe(); setSub(null); toast('Alerts are off for this phone', 'ok') }
    catch (e: any) { toast(e?.message ?? 'Could not turn off alerts.', 'error') } finally { setBusy(false) }
  }
  const toggle = async (key: string) => {
    const gs = groups.includes(key) ? groups.filter((x) => x !== key) : [...groups, key]
    setGroups(gs); localStorage.setItem(PREF_KEY, JSON.stringify(gs))
    if (sub) await save(sub, gs).catch((e) => toast(e.message, 'error'))
  }

  if (!ready) return null
  return (
    <Card className="mb-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[200px]">
          <div className="font-bold">🔔 Phone alerts</div>
          <div className="text-sm text-silver">{sub ? `On for this phone · ${auth.userName ?? ''}` : 'Get these alerts on this phone, even when the app is closed.'}</div>
        </div>
        {!supported() ? null : sub
          ? <Button variant="ghost" disabled={busy} onClick={turnOff}>Turn off</Button>
          : <Button variant="gold" disabled={busy || (isIos() && !standalone())} onClick={turnOn}>{busy ? 'Turning on…' : 'Turn on for this phone'}</Button>}
      </div>
      {!supported() && !(isIos() && !standalone()) && <p className="text-sm text-amber-200 mt-2">This browser can't receive alerts. Use Chrome on Android or a laptop, or the app on an iPhone's Home Screen.</p>}
      {isIos() && !standalone() && <p className="text-sm text-amber-200 mt-2">On iPhone/iPad: tap Share → <b>Add to Home Screen</b>, open Golden Korean BBQ from the Home Screen, then turn alerts on there (iOS 16.4 or newer).</p>}
      {supported() && <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2 mt-3">
        {ALERT_GROUPS.map((g) => (
          <label key={g.key} className={`rounded-xl border p-2 text-sm cursor-pointer ${groups.includes(g.key) ? 'border-gold-500/70 bg-gold-700/10' : 'border-charcoal-700'}`}>
            <div className="flex items-center gap-2"><input type="checkbox" checked={groups.includes(g.key)} onChange={() => toggle(g.key)} /><span className="font-semibold">{g.label}</span></div>
            <div className="text-xs text-silver mt-0.5">{g.hint}</div>
          </label>))}
      </div>}
    </Card>
  )
}
