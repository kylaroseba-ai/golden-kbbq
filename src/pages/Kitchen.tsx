import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../lib/auth'
import { deviceNow, useNow, useRpc, useWakeLock } from '../lib/hooks'
import { mutate } from '../lib/outbox'
import { time } from '../lib/format'
import { Button, Empty, StatusChip, useToast } from '../components/ui'
import { DeliveryPage, PrepPage, StockPage, WastePage } from './Inventory'

let audio: AudioContext | null = null
function chime(volume: number) {
  if (!audio) return
  const t0 = audio.currentTime
  for (const [i, f] of [880, 1320, 880].entries()) {
    const o = audio.createOscillator(), g = audio.createGain()
    o.frequency.value = f; o.type = 'square'
    g.gain.setValueAtTime(0.0001, t0 + i * 0.22)
    g.gain.exponentialRampToValueAtTime(volume, t0 + i * 0.22 + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.22 + 0.2)
    o.connect(g).connect(audio.destination); o.start(t0 + i * 0.22); o.stop(t0 + i * 0.22 + 0.21)
  }
}

// Kitchen / Dispatch screen — replaces paper slips (§6.5)
export function Kitchen() {
  const auth = useAuth()
  const { t } = useTranslation()
  const toast = useToast()
  const now = useNow()
  // F4: service mode is remembered on the device, so a reload or another screen doesn't end it
  const [started, setStartedState] = useState(localStorage.getItem('gkb-service') === '1')
  const setStarted = (v: boolean) => { setStartedState(v); if (v) localStorage.setItem('gkb-service', '1'); else localStorage.removeItem('gkb-service') }
  const [soundOn, setSoundOn] = useState(!!audio && audio.state === 'running')
  const [panel, setPanel] = useState<'' | 'deliveries' | 'prep' | 'stock' | 'waste'>('')
  const [volume, setVolume] = useState(Number(localStorage.getItem('gkb-volume') ?? 0.6))
  const wake = useWakeLock(started)
  // Dispatch prepares and plates meat and side dishes; the kitchen cooks. Each has its own screen (v0.6).
  const defaultStation = auth.who.mode === 'device' && auth.who.device.kind === 'dispatch' ? 'dispatch'
    : auth.who.mode === 'device' && auth.who.device.kind === 'kitchen' ? 'kitchen'
    : auth.roles.includes('dispatch') && !auth.roles.includes('kitchen') ? 'dispatch' : 'kitchen'
  const [station, setStationState] = useState<'kitchen' | 'dispatch'>((localStorage.getItem('gkb-station') as 'kitchen' | 'dispatch') ?? defaultStation)
  const setStation = (v: 'kitchen' | 'dispatch') => { setStationState(v); localStorage.setItem('gkb-station', v) }
  const q = useRpc<any>('get_station_queue', { p_branch: auth.branchId, p_station: station }, { refetchInterval: 15_000, cache: true })   // PERF-2: new orders arrive by push; this is the fallback
  // STATION-2: one tablet can serve both stations — the other station's waiting tickets are counted and chime too
  const other: 'kitchen' | 'dispatch' = station === 'kitchen' ? 'dispatch' : 'kitchen'
  const oq = useRpc<any>('get_station_queue', { p_branch: auth.branchId, p_station: other }, { refetchInterval: 20_000, cache: true })
  const otherSeen = useRef<{ station: string; ids: Set<string> } | null>(null)
  const [otherNew, setOtherNew] = useState(false)
  const boot = useRpc<any>('get_bootstrap', { p_branch: auth.branchId }, { cache: true, staleTime: 60_000 })
  const seen = useRef<Set<string> | null>(null)
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [picked, setPicked] = useState<Set<string>>(new Set())
  // Preparation target per branch (default 10 min): warning at 70%, overdue after (B2).
  const target = Number(boot.data?.settings?.kitchen_ticket_target_min ?? boot.data?.settings?.kitchen_ticket_red_min ?? 10)
  const amber = target * 0.7
  const red = target
  const tickets: any[] = q.data?.tickets ?? []
  const otherTickets: any[] = oq.data?.tickets ?? []
  const counts: Record<string, number> = { [station]: tickets.length, [other]: otherTickets.length }

  useEffect(() => {
    const ids = new Set(tickets.map((x) => x.id))
    if (seen.current) {
      const added = [...ids].filter((id) => !seen.current!.has(id))
      if (added.length) {
        if (started && audio?.state === 'running') chime(volume)
        setFresh(new Set(added))
        setTimeout(() => setFresh(new Set()), 5000)
      }
    }
    seen.current = ids
  }, [q.data]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const ids = new Set(otherTickets.map((x) => x.id))
    const prev = otherSeen.current
    if (prev && prev.station === other && [...ids].some((id) => !prev.ids.has(id))) {
      if (started && audio?.state === 'running') chime(volume)
      setOtherNew(true)
    }
    otherSeen.current = { station: other, ids }
  }, [oq.data, other]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setOtherNew(false) }, [station])

  // Browsers block sound until someone taps the page. After a reload the queue shows at once,
  // and the first tap anywhere turns the chime back on.
  const unlock = async () => { audio ??= new AudioContext(); await audio.resume(); setSoundOn(audio.state === 'running') }
  useEffect(() => {
    if (!started || soundOn) return
    const h = () => { unlock() }
    window.addEventListener('pointerdown', h, { once: true })
    return () => window.removeEventListener('pointerdown', h)
  }, [started, soundOn]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!started) {
    return (
      <div className="grid place-items-center min-h-[60vh]">
        <button className="rounded-3xl bg-gold-400 text-charcoal-950 font-display text-3xl font-bold px-14 py-10 shadow-[0_0_60px_rgba(212,176,98,.25)]"
          onClick={async () => { await unlock(); chime(volume); setStarted(true) }}>
          ▶ {t('start_service')}
        </button>
      </div>
    )
  }

  const open = (tk: any) => (tk.lines ?? []).filter((l: any) => !l.voided && !l.served_at).map((l: any) => l.id)
  // Ticking a line only checks it off; Serve unlocks once every open line is ticked (B4, no partial serving).
  const toggleMany = (ids: string[], on: boolean) => setPicked((p) => { const n = new Set(p); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n })
  // Lines with the same plate group (e.g. the 3 dips) become one row: "1× Dip plate (Bulgogi · Hot · Ssamjang)"
  const rowsOf = (tk: any) => {
    type Row = { key: string; label: string; qty: number; lines: any[]; sub?: string; missing?: string }
    const rows: Row[] = []
    const groups = new Map<string, Row>()
    for (const l of (tk.lines ?? []).filter((x: any) => !x.voided || x.skipped_reason)) {
      if (!l.plate_group) { rows.push({ key: l.id, label: l.label, qty: Number(l.qty), lines: [l] }); continue }
      let g = groups.get(l.plate_group)
      if (!g) { g = { key: `${tk.id}:${l.plate_group}`, label: l.plate_group, qty: Number(l.qty), lines: [] }; groups.set(l.plate_group, g); rows.push(g) }
      g.lines.push(l); g.qty = Math.min(g.qty, Number(l.qty))
    }
    for (const g of groups.values()) {
      const names = (ls: any[]) => ls.map((l) => l.label.replace(/ Dip Sauce.*$| \d[\d.,]* (g|ml|pc).*$/, '')).join(' · ')
      if (g.label === 'All meats') {   // ALLMEAT-1: one line, the cuts listed under it
        g.sub = names(g.lines.filter((l) => !l.voided))
        const sent = new Set(g.lines.map((l) => l.item_id))
        const gone = [...(boot.data?.items ?? []).filter((i: any) => i.is_meat && i.is_refillable && i.is_active && i.refill_unit !== 'pc' && !sent.has(i.id)).map((i: any) => i.name),
          ...g.lines.filter((l) => l.skipped_reason).map((l) => l.label)]
        if (gone.length) g.missing = `No ${gone.join(', ')}`
      } else g.label = `${g.label} (${names(g.lines)})`
    }
    return rows
  }
  const serve = (ticketId: string, lineIds: string[]) => {
    if (!lineIds.length) return
    mutate('mark_ticket_served', { p_token: auth.token, p_ticket_id: ticketId, p_line_ids: lineIds },
      { queueable: true, label: 'Mark served' })
      .then(() => { setPicked((p) => { const n = new Set(p); lineIds.forEach((id) => n.delete(id)); return n }); q.refetch() })
      .catch((e) => toast(e.message, 'error'))
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <h1 className="font-display text-2xl font-bold">{station === 'dispatch' ? 'Dispatch' : 'Kitchen'} <span className="text-silver text-lg">({tickets.length} open)</span></h1>
        <div className="flex rounded-xl bg-charcoal-800 p-1">
          {(['dispatch', 'kitchen'] as const).map((v) => (
            <button key={v} onClick={() => setStation(v)} className={`min-h-10 px-4 rounded-lg text-sm capitalize flex items-center gap-2 ${station === v ? 'bg-gold-400 text-charcoal-950 font-semibold' : otherNew ? 'text-warn animate-pulse' : 'text-silver'}`}>
              {v}{(counts[v] ?? 0) > 0 && <span className={`min-w-6 h-6 px-1.5 rounded-full grid place-items-center text-xs font-bold ${station === v ? 'bg-charcoal-950 text-gold-300' : 'bg-warn text-charcoal-950'}`}>{counts[v]}</span>}
            </button>))}
        </div>
        {otherTickets.length > 0 && <button onClick={() => setStation(other)} className={`text-sm rounded-lg px-3 py-2 ${otherNew ? 'bg-warn-bg text-warn font-semibold' : 'text-silver underline'}`}>
          {otherTickets.length} waiting on {other === 'kitchen' ? 'Kitchen' : 'Dispatch'} →</button>}
        <span className="text-sm text-silver">{wake ? '☀ Screen stays on' : 'Wake lock unavailable'}</span>
        <label className="ml-auto flex items-center gap-2 text-sm">Volume
          <input type="range" min={0.05} max={1} step={0.05} value={volume} onChange={(e) => { setVolume(Number(e.target.value)); localStorage.setItem('gkb-volume', e.target.value) }} />
        </label>
        <Button onClick={() => chime(volume)}>Test chime</Button>
        <Button onClick={() => { if (confirm('End service on this tablet?')) setStarted(false) }}>End service</Button>
      </div>
      {/* fixed at the bottom so the buttons don't move when it disappears after the first tap */}
      {!soundOn && <button onClick={unlock} className="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 rounded-xl bg-warn-bg text-warn border border-warn/40 px-5 py-3 font-semibold shadow-lg">🔇 Tap anywhere to turn the chime back on</button>}
      <div className="flex flex-wrap gap-2 mb-4">
        {([['deliveries', 'Deliveries'], ['prep', 'Prep'], ['stock', 'Live stock'], ['waste', 'Waste']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setPanel(k)} className="min-h-11 px-4 rounded-xl bg-charcoal-800 border border-charcoal-700 text-sm">{l} ›</button>))}
      </div>
      {panel && (
        // F4: these open as a panel over the queue; tickets keep updating and chiming underneath
        <div className="fixed inset-0 z-40 flex justify-end bg-black/50" onClick={() => setPanel('')}>
          <div className="h-full w-full max-w-4xl overflow-y-auto bg-charcoal-950 border-l border-charcoal-700 p-4 sm:p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-2">
              <span className="text-sm text-silver">{tickets.length} ticket(s) waiting on the queue</span>
              <Button onClick={() => setPanel('')}>✕ Back to queue</Button>
            </div>
            {panel === 'deliveries' ? <DeliveryPage /> : panel === 'prep' ? <PrepPage /> : panel === 'stock' ? <StockPage /> : <WastePage />}
          </div>
        </div>
      )}
      {tickets.length === 0 && <Empty>{station === 'dispatch' ? 'Nothing to plate. Meat and side-dish refills appear here automatically.' : 'Nothing to cook. Cooked items appear here automatically.'}</Empty>}
      <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {tickets.map((tk) => {
          const mins = (deviceNow().getTime() - new Date(tk.created_at).getTime()) / 60000
          const tone = mins >= red ? 'border-bad/60 bg-bad-bg/60' : mins >= amber ? 'border-warn/50 bg-warn-bg/50' : 'border-charcoal-700 bg-charcoal-900'
          return (
            <div key={tk.id} className={`rounded-2xl border-2 p-4 ${tone} ${fresh.has(tk.id) ? 'flash' : ''}`}>
              <div className="flex justify-between items-start mb-2">
                <div><div className="font-display text-3xl font-bold">T{tk.table_label}</div><div className="text-sm text-silver">{tk.title} · {tk.server_name}</div></div>
                <div className="text-right">{(() => {
                  const left = target - mins, a = Math.abs(left)
                  const mmss = `${Math.floor(a)}:${String(Math.floor((a % 1) * 60)).padStart(2, '0')}`
                  return <div className={`font-mono text-xl ${left < 0 ? 'text-bad' : ''}`}>{left < 0 ? `+${mmss} over` : `${mmss} left`}</div>
                })()}
                  <div className="text-xs text-silver">in {time(tk.created_at)} · target {target} min</div></div>
              </div>
              <ul className="mb-3">
                {rowsOf(tk).map((row) => {
                  // TICKET-2: items on one plate (the 3 dips) show as one row; ticking it ticks every line on that plate
                  const skipped = row.lines.every((l: any) => l.skipped_reason)
                  const live = row.lines.filter((l: any) => !l.voided)
                  const served = !skipped && live.length > 0 && live.every((l: any) => l.served_at)
                  const openIds = row.lines.filter((l: any) => !l.served_at && !l.voided).map((l: any) => l.id)
                  const on = openIds.length > 0 && openIds.every((id: string) => picked.has(id))
                  const done = served || on   // TICKET-1: a ticked line is crossed out right away
                  const bad = row.lines.find((l: any) => l.stock_status && l.stock_status !== 'ok')
                  const outLines = row.lines.filter((l: any) => l.stock_status === 'out' && !l.voided && !l.served_at)
                  const out = !served && !skipped && outLines.length > 0
                  const partOut = out && !!row.sub && outLines.length < live.length   // All meats: skip just the cut that ran out
                  if (skipped) return (
                    <li key={row.key} className="py-1.5 border-b border-charcoal-700 flex items-center gap-2 text-silver">
                      <span aria-hidden className="size-10 shrink-0 rounded-lg border border-charcoal-700 grid place-items-center">–</span>
                      <span className="text-lg flex-1 line-through"><strong>{row.qty}×</strong> {row.label}</span><span className="text-xs text-warn">Skipped · {row.lines[0].skipped_reason}</span>
                    </li>)
                  return (
                    <li key={row.key} className="py-1.5 border-b border-charcoal-700">
                      <label className={`flex items-center gap-2 ${served || out ? '' : 'cursor-pointer'}`}>
                        <input type="checkbox" className="sr-only" checked={done} disabled={served || out} onChange={() => toggleMany(openIds, !on)} />
                        <span aria-hidden className={`size-10 shrink-0 rounded-lg border grid place-items-center text-lg ${served ? 'bg-ok-bg border-ok/50 text-ok' : on ? 'bg-gold-400 border-gold-400 text-charcoal-950' : 'border-charcoal-600 bg-charcoal-800'}`}>{done ? '✓' : ''}</span>
                        <span className={`text-lg flex-1 ${done ? 'line-through text-silver' : ''}`}><strong>{row.qty}×</strong> {row.label}{served ? <span className="text-xs text-ok ml-2 no-underline">served</span> : ''}
                          {row.sub && <span className="block text-sm text-silver">{row.sub}</span>}
                          {row.missing && <span className="block text-sm text-bad no-underline">{row.missing}</span>}</span>
                        {bad && <StatusChip status={bad.stock_status} />}
                      </label>
                      {out && <button className="mt-1 ml-12 text-sm rounded-lg border border-warn/50 text-warn px-3 py-1.5" onClick={async () => {
                        const what = partOut ? outLines.map((l: any) => l.label).join(', ') : row.label
                        if (!confirm(`Skip ${what}? It's out of stock — a refill plate is cancelled, a paid item comes off the bill.`)) return
                        try { for (const id of (partOut ? outLines.map((l: any) => l.id) : openIds)) await mutate('skip_ticket_line', { p_token: auth.token, p_line_id: id, p_reason: 'Out of stock' }); q.refetch() }
                        catch (e: any) { toast(e.message, 'error') }
                      }}>{partOut ? `Skip ${outLines.map((l: any) => l.label).join(', ')} — out of stock` : 'Skip — out of stock'}</button>}
                      {/* RETURN-1: portions the guest sent back go back into stock (the bill doesn't change) */}
                      {(() => {
                        const l = row.lines.length === 1 ? row.lines[0] : null
                        if (!l || !l.returnable || l.voided) return null
                        const left = Number(l.qty) - Number(l.returned_qty ?? 0)
                        return (
                          <div className="mt-1 ml-12 flex items-center gap-2 text-sm">
                            {Number(l.returned_qty) > 0 && <span className="text-warn">{Number(l.returned_qty)} returned</span>}
                            {left > 0 && <button className="rounded-lg border border-charcoal-600 text-silver px-3 py-1.5" onClick={async () => {
                              const v = prompt(`How many of ${row.label} came back? (up to ${left})`, '1')
                              if (v === null) return
                              const n = Number(v)
                              if (!(n > 0) || n > left) { toast(`Enter 1 to ${left}`, 'error'); return }
                              try { await mutate('return_ticket_line', { p_token: auth.token, p_line_id: l.id, p_count: n }); toast('Back in stock', 'ok'); q.refetch() }
                              catch (e: any) { toast(e.message, 'error') }
                            }}>Returned…</button>}
                          </div>)
                      })()}
                    </li>
                  )
                })}
              </ul>
              {(() => {
                const all = open(tk), sel = all.filter((id: string) => picked.has(id)), ready = all.length > 0 && sel.length === all.length
                return (
                  <Button variant="gold" big className="w-full" disabled={!ready} onClick={() => serve(tk.id, all)}>
                    {ready ? '✓ Serve' : `Tick every item to serve (${sel.length}/${all.length})`}
                  </Button>
                )
              })()}
            </div>
          )
        })}
      </div>
      <p className="text-xs text-silver mt-6">Tickets only arrive once the sending phone is online. Updated {time(now.toISOString())}.</p>
    </div>
  )
}
