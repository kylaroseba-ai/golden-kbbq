import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useLiveQuery } from 'dexie-react-hooks'
import { isManager, useAuth } from '../lib/auth'
import { deviceNow, useNow, useOnline, useRpc, useWakeLock } from '../lib/hooks'
import { localDb, mutate, uuid } from '../lib/outbox'
import { mmss, peso, qty, time } from '../lib/format'
import { displayStatus } from './Manage'
import { Billing, PrintBillButton } from './Billing'
import { Button, Card, ErrorBox, Field, Modal, Pill, Tabs, inputCls, useManagerPin, useToast } from '../components/ui'

export function SessionPage() {
  const { id } = useParams()
  const nav = useNavigate()
  return <div className="max-w-3xl"><SessionView id={id!} onClose={() => nav('/floor')} /></div>
}

/** One table: header with timer, then Refill / Order / Bill. Used full-screen on phones and as the floor's side panel on tablets. */
export function SessionView({ id, embedded, onClose }: { id: string; embedded?: boolean; onClose: () => void }) {
  const auth = useAuth()
  const { t } = useTranslation()
  const now = useNow()
  useWakeLock()
  const session = useRpc<any>('get_session', { p_session_id: id }, { cache: true, refetchInterval: 30_000, retry: false })   // PERF-2: changes arrive by push
  const pendingOpen = useLiveQuery(() => localDb.outbox.where('session_id').equals(id).toArray(), [id], [])
  const [tab, setTab] = useState<'refill' | 'order' | 'bill'>('refill')
  const [guests, setGuests] = useState(false)
  const [fixTable, setFixTable] = useState<'move' | 'cancel' | 'add' | 'remove' | null>(null)
  const s = session.data

  if (!s && pendingOpen.length) {
    return <div><h2 className="font-display text-xl font-bold mb-2">Table opened offline</h2>
      <p className="text-silver text-sm">It will appear here once this device is back online. Tell dispatch verbally in the meantime.</p></div>
  }
  if (!s) return <ErrorBox error={session.error ?? new Error('Loading…')} />

  const total = s.timer_minutes ? s.timer_minutes * 60_000 : null
  const left = s.timer_ends_at ? new Date(s.timer_ends_at).getTime() - now.getTime() : null
  const canBill = ['cashier', 'manager', 'owner', 'admin'].includes(auth.role ?? '')
  const hasRefills = !!s.package_id
  const lastRound = (s.rounds ?? []).filter((r: any) => r.status !== 'voided').at(-1)
  const price = (s.lines ?? []).find((l: any) => l.item_type === 'unli_package')?.unit_price
  const current = tab === 'refill' && !hasRefills ? 'order' : tab

  return (
    <div>
      <div className="flex items-start justify-between gap-3 mb-1">
        <div className="min-w-0">
          <button className="text-sm text-silver hover:text-gold-300 mb-1" onClick={onClose}>{embedded ? '✕ Close' : `← ${t('floor')}`}</button>
          <h1 className="font-display text-2xl font-bold">{/^Take-out/.test(s.table_label ?? '') ? s.table_label : `Table ${s.table_label}`}</h1>
          {/^Take-out/.test(s.table_label ?? '') ? <p className="text-sm text-silver">Take-out{s.notes ? ` · ${s.notes}` : ''}</p> :
          <p className="text-sm text-silver">{s.pax_total} pax{['open', 'billing'].includes(s.status) && !s.parent_session_id && !!s.package_id && <button className="ml-1.5 text-gold-300 underline" onClick={() => setGuests(true)}>change</button>} · {s.package_name ?? 'Sets / à la carte'}{price ? ` · ₱${Number(price).toFixed(0)} / head` : ''}{lastRound ? ` · Round ${lastRound.round_no}` : ''}</p>}
        </div>
        {left !== null && <div className="text-right shrink-0">
          <div className={`font-display text-3xl font-bold tabular-nums ${left < 0 ? 'text-bad' : left < 15 * 60_000 ? 'text-warn' : 'text-gold-300'}`}>{left < 0 ? `+${mmss(left).slice(1)}` : mmss(left)}</div>
          <div className="text-xs text-silver">{left < 0 ? 'overtime' : `of ${Math.round((total ?? 0) / 3600_000)}:00 timer`}</div>
        </div>}
      </div>
      {total && left !== null && <div className="h-1.5 rounded-full bg-charcoal-700 overflow-hidden mt-3 mb-4"><div className={`h-full ${left < 15 * 60_000 ? 'bg-warn' : 'bg-gold-400'}`} style={{ width: `${Math.max(0, Math.min(100, (1 - left / total) * 100))}%` }} /></div>}
      {s.status !== 'open' && <div className="rounded-xl bg-info-bg text-info p-3 mb-4 text-sm">This table is {s.status}.</div>}
      {/* TABLE-FIX-1: a table opened by mistake can be moved to the right table or cancelled */}
      {['open', 'billing'].includes(s.status) && !s.parent_session_id && !/^Take-out/.test(s.table_label ?? '') && (
        <div className="flex flex-wrap gap-2 mb-2 text-sm">
          <button className="text-gold-300 underline" onClick={() => setFixTable('add')}>Add table</button>
          {(s.table_ids ?? []).length > 1 && <button className="text-gold-300 underline" onClick={() => setFixTable('remove')}>Remove table</button>}
          <button className="text-gold-300 underline" onClick={() => setFixTable('move')}>Move table</button>
          <button className="text-red-300 underline" onClick={() => setFixTable('cancel')}>Cancel table</button>
        </div>)}
      {fixTable && <FixTableDialog s={s} mode={fixTable} onClose={() => setFixTable(null)} onDone={(gone) => { setFixTable(null); if (gone) onClose(); else session.refetch() }} />}
      {!canBill && ['open', 'billing'].includes(s.status) && (s.lines ?? []).length > 0 && <div className="mb-3"><PrintBillButton s={s} /></div>}
      <div className="mb-4 mt-3"><Tabs value={current} onChange={setTab} items={[...(hasRefills ? [['refill', t('refill')]] : []), ['order', t('order')], ...(canBill ? [['bill', t('bill')]] : [])] as any} /></div>
      {guests && <GuestsDialog s={s} onClose={() => { setGuests(false); session.refetch() }} />}
      {current === 'refill' ? <RefillPanel s={s} now={now} compact={embedded} /> : current === 'bill' ? <Billing s={s} compact={embedded} /> : <OrderPanel s={s} compact={embedded} />}
    </div>
  )
}

// ───── Refill rounds (§6.4) ─────
function RefillPanel({ s, now, compact }: { s: any; now: Date; compact?: boolean }) {
  const auth = useAuth()
  const { t } = useTranslation()
  const toast = useToast()
  const askPin = useManagerPin()
  const online = useOnline()
  const boot = useRpc<any>('get_bootstrap', { p_branch: auth.branchId }, { cache: true, staleTime: 60_000 })
  const stock = useRpc<any[]>('get_live_stock', { p_branch: auth.branchId }, { cache: true, refetchInterval: 20_000 })
  const firstServing = useRpc<any[]>('get_first_serving', { p_package_id: s.package_id }, { cache: true, staleTime: 300_000, enabled: !!s.package_id })
  const pendingRounds = useLiveQuery(() => localDb.outbox.where('session_id').equals(s.id).filter((x) => x.name === 'post_refill_round').count(), [s.id], 0)
  const [plates, setPlates] = useState<Record<string, number>>({})
  const [allN, setAllN] = useState(0)   // ALLMEAT-1: how many "All meats" (1 plate of every meat in stock)
  const [busy, setBusy] = useState(false)
  const settings = boot.data?.settings ?? {}
  const allowed = new Set((boot.data?.package_refill_items ?? []).filter((x: any) => x.package_id === s.package_id).map((x: any) => x.item_id))
  const items = (boot.data?.items ?? []).filter((i: any) => i.is_refillable && i.is_active && (!settings.enforce_package_items || allowed.has(i.id)))
  const level = new Map((stock.data ?? []).map((x) => [x.item_id, x]))
  const limit = Number(settings.max_meat_plates_per_round ?? 3) * (s.table_ids?.length ?? 1)
  const meatItems = items.filter((i: any) => i.is_meat)
  const sideItems = items.filter((i: any) => !i.is_meat)
  // TICKET-2: items served on one plate (the 3 dips) are one button; each item still gets its own line and deduction
  const sideEntries: { key: string; name: string; ids: string[]; first: any }[] = []
  for (const i of sideItems) {
    const g = i.plate_group ? sideEntries.find((e) => e.key === `g:${i.plate_group}`) : null
    if (g) g.ids.push(i.id)
    else sideEntries.push({ key: i.plate_group ? `g:${i.plate_group}` : i.id, name: i.plate_group ?? i.name, ids: [i.id], first: i })
  }
  // REFILL-3: ticket-only lines of the first serving (Kimchi Soup) can be refilled too — to the kitchen, nothing off stock
  for (const f of (firstServing.data ?? []).filter((x: any) => !x.item_id && x.label)) sideEntries.push({ key: `label:${f.label}`, name: f.label, ids: [`label:${f.label}`], first: null })
  const bump = (idList: string[], d: number) => setPlates((p) => { const n = { ...p }; idList.forEach((id) => { n[id] = Math.max(0, (n[id] ?? 0) + d) }); return n })
  // ALLMEAT-1: "All meats" = 1 plate of each meat that isn't out of stock; dispatch sees it as one line
  const plateMeats = meatItems.filter((i: any) => i.refill_unit !== 'pc')
  const isOut = (i: any) => { const l = level.get(i.id); return !!l && displayStatus(l) === 'out' }
  const allMeats = plateMeats.filter((i: any) => !isOut(i))
  const noMeats = plateMeats.filter(isOut).map((i: any) => i.name)
  const meat = plateMeats.reduce((a: number, i: any) => a + (plates[i.id] ?? 0), 0) + allN * allMeats.length
  const cutoffMs = new Date(s.refill_cutoff_at).getTime() - now.getTime()
  const last = (s.rounds ?? []).filter((r: any) => r.status !== 'voided').at(-1)
  const nextNo = (last?.round_no ?? 0) + 1
  const waiting = last && last.status !== 'served'
  const waitingMin = waiting ? (now.getTime() - new Date(last.requested_at).getTime()) / 60000 : 0
  const stuck = waiting && waitingMin >= Number(settings.stuck_round_minutes ?? 10)
  const chosen = Object.entries(plates).filter(([, n]) => n > 0)
  const anyChosen = chosen.length > 0 || (allN > 0 && allMeats.length > 0)
  // ROUND-RULE-1: a station that hasn't served this table's last order holds new orders for that station only
  const pendingSt: { station: string; items: string; since: string }[] = s.pending_stations ?? []
  const busySt = new Set(pendingSt.map((p) => p.station))
  const stationOf = (k: string) => k.startsWith('label:')
    ? ((firstServing.data ?? []).find((f: any) => !f.item_id && f.label === k.slice(6))?.station ?? 'kitchen')
    : (items.find((i: any) => i.id === k)?.station ?? 'dispatch')
  const blockedSt = [...new Set([...chosen.map(([k]) => k), ...(allN > 0 ? allMeats.map((i: any) => i.id) : [])].map((k) => stationOf(k)).filter((st) => busySt.has(st)))]
  const stName = (st: string) => (st === 'kitchen' ? 'Kitchen' : 'Dispatch')

  const submit = async (override?: string | null) => {
    const lines: any[] = chosen.map(([k, n]) => (k.startsWith('label:') ? { label: k.slice(6), plates: n } : { item_id: k, plates: n }))
    if (allN > 0) for (const i of allMeats) lines.push({ item_id: i.id, plates: allN, group: 'All meats' })
    setBusy(true)
    try {
      const r = await mutate('post_refill_round', { p_client_uuid: uuid(), p_token: auth.token, p_session_id: s.id, p_lines: lines,
        p_occurred_at: deviceNow().toISOString(), p_override: override ?? null },
        { queueable: true, label: `Refill · table ${s.table_label}`, session_id: s.id, branch_id: auth.branchId! })
      setPlates({}); setAllN(0)
      toast(r.queued ? 'Saved offline — tell dispatch verbally' : `${t('round')} ${r.result.round_no} sent to kitchen`, r.queued ? 'info' : 'ok')
    } catch (e: any) {
      if (['PLATE_LIMIT', 'REFILL_CUTOFF'].includes(e.code)) {
        const tok = await askPin(`${e.message} Manager PIN allows it (audited).`)
        if (tok) return submit(tok)
      } else toast(e.message, 'error')
    } finally { setBusy(false) }
  }

  // Offline rule (§6.4): at most one unsynced round per table, and only if the last synced round was served.
  const offlineBlocked = !online && (pendingRounds >= Number(settings.max_unsynced_rounds_per_table ?? 1) || waiting)
  // NOCUTOFF-1: a branch can let refills run to the end of the time (no last call, no cutoff)
  const cutoffOn = settings.refill_cutoff_enforced !== false
  const cutoffPassed = cutoffOn && cutoffMs <= 0
  const lastCall = cutoffOn && cutoffMs > 0 && cutoffMs < 10 * 60_000
  const stockText = (i: any) => {
    const l = level.get(i.id); if (!l) return ''
    const st = displayStatus(l), bad = st === 'low' || st === 'out'
    // servers and cashiers see only Low / Out; kitchen and managers also see the amount (F10)
    if (l.qty == null) return { txt: st === 'out' ? 'Out of stock' : st === 'low' ? 'Low stock' : '', bad }
    return { txt: `${bad ? (st === 'out' ? 'Out: ' : 'Low: ') : ''}${qty(l.qty, l)} in stock`, bad }
  }

  return (
    <div className={compact ? '' : 'grid lg:grid-cols-[1fr_300px] gap-4 items-start'}>
      <div>
        <div className={`rounded-xl px-4 py-3 mb-3 flex items-center justify-between gap-3 ${cutoffPassed ? 'bg-bad-bg text-bad' : lastCall ? 'bg-warn-bg text-warn' : 'bg-gold-700/25 text-gold-200'}`}>
          <span className="font-semibold text-sm">{cutoffPassed ? t('refill_cutoff_reached') : lastCall ? `${t('last_call')} · ${mmss(cutoffMs)}` : `Round ${nextNo} · meat plates`}</span>
          {limit > 0 ? <span className="flex gap-1.5" aria-label={`${meat} of ${limit} plates`}>{Array.from({ length: Math.max(limit, meat) }, (_, i) => (
            <span key={i} className={`size-5 rounded-md ${i < meat ? (i < limit ? 'bg-gold-400' : 'bg-bad') : 'border border-dashed border-gold-500/60'}`} />))}</span>
            : <span className="text-sm font-semibold">{meat ? `${meat} meat` : ''}</span>}
        </div>
        {!cutoffPassed && !lastCall && <p className="text-xs text-silver mb-3">{cutoffOn ? `${t('refill_closes_in')} ${mmss(cutoffMs)} · ` : ''}each plate is deducted live at its own weight{limit > 0 ? ` · ${t('limit_per_round', { n: limit })}` : ''}</p>}
        {waiting && (
          <div className={`rounded-xl p-3 mb-3 text-sm flex flex-wrap items-center gap-3 ${stuck ? 'bg-bad-bg text-bad' : 'bg-warn-bg text-warn'}`}>
            <span className="flex-1">{pendingSt.length
              ? pendingSt.map((p) => `${stName(p.station)}: ${p.items} not served yet`).join(' · ') + `${stuck ? '' : ` (${Math.floor(waitingMin)} min)`}.`
                + (pendingSt.length === 1 ? ` ${stName(pendingSt[0].station === 'kitchen' ? 'dispatch' : 'kitchen')} items can still be sent.` : '')
              : `${t('round')} ${last.round_no} ${stuck ? `— ${t('waiting_on_dispatch')}` : `is not served yet (${Math.floor(waitingMin)} min).`}`}</span>
            {stuck && <Button className="!min-h-9" onClick={async () => {
              const tok = isManager(auth.role) ? null : await askPin('Mark this stuck round as served?')
              if (!tok && !isManager(auth.role)) return
              await mutate('force_serve_round', { p_token: auth.token, p_round_id: last.id, p_override: tok }).catch((e) => toast(e.message, 'error'))
            }}>Manager: mark served</Button>}
          </div>
        )}
        {offlineBlocked && <div className="rounded-xl p-3 mb-3 bg-bad-bg text-bad text-sm">Offline: one round is already waiting to sync, or the last round isn’t confirmed served.</div>}
        <div className="label mb-2">Tap to add a plate</div>
        {allMeats.length > 1 && (
          <div className={`rounded-2xl border-2 p-3 mb-2 flex items-center gap-3 transition ${allN ? 'border-gold-400 bg-gold-700/25' : 'border-gold-500/60 bg-charcoal-800'}`}>
            <div className="flex-1 min-w-0"><div className="font-semibold leading-tight text-gold-200">All meats</div>
              <div className="text-xs text-silver mt-0.5">1 plate of each meat in stock · {allMeats.length} now{noMeats.length ? ` (no ${noMeats.join(', ')})` : ''}</div></div>
            <button className="size-11 rounded-xl bg-charcoal-700 text-xl disabled:opacity-30" disabled={!allN} onClick={() => setAllN(Math.max(0, allN - 1))} aria-label="Remove All meats">−</button>
            <span className="w-8 text-center text-xl font-bold">{allN}</span>
            <button className="size-11 rounded-xl bg-gold-400 text-charcoal-950 text-xl font-bold" aria-label="Add All meats"
              onClick={() => { if (limit > 0 && meat + allMeats.length > limit) toast(t('limit_per_round', { n: limit }), 'error'); setAllN(allN + 1) }}>+</button>
          </div>)}
        <div className={`grid gap-2 mb-5 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
          {meatItems.map((i: any) => {
            const n = plates[i.id] ?? 0
            const pcs = i.refill_unit === 'pc'   // ENOKI-PCS-1: refilled by the piece
            const st = stockText(i)
            return (
              <div key={i.id} className={`rounded-2xl border p-3 flex items-center gap-3 transition ${n ? 'border-gold-500/70 bg-gold-700/15' : 'border-charcoal-700 bg-charcoal-800'}`}>
                <div className="flex-1 min-w-0"><div className="font-semibold leading-tight">{i.name}{pcs ? <span className="text-xs text-silver font-normal"> · pieces</span> : ''}</div>
                  {st && <div className={`text-xs mt-0.5 ${st.bad ? 'text-bad font-semibold' : 'text-silver'}`}>{st.txt}</div>}</div>
                <button className="size-11 rounded-xl bg-charcoal-700 text-xl disabled:opacity-30" disabled={!n} onClick={() => setPlates({ ...plates, [i.id]: Math.max(0, n - 1) })} aria-label={`Remove ${i.name}`}>−</button>
                <span className="w-8 text-center text-xl font-bold">{n}</span>
                <button className="size-11 rounded-xl bg-gold-400 text-charcoal-950 text-xl font-bold" aria-label={`Add ${i.name}`}
                  onClick={() => { if (limit > 0 && !pcs && meat >= limit) toast(t('limit_per_round', { n: limit }), 'error'); setPlates({ ...plates, [i.id]: n + 1 }) }}>+</button>
                {pcs && <button className="h-11 px-2 rounded-xl bg-gold-400 text-charcoal-950 font-bold" aria-label={`Add 3 ${i.name}`}
                  onClick={() => setPlates({ ...plates, [i.id]: n + 3 })}>+3</button>}
              </div>
            )
          })}
        </div>
        <div className="label mb-2">Side refills · no limit</div>
        <div className="flex flex-wrap gap-2 mb-5">
          {sideEntries.map((e) => {
            const n = plates[e.ids[0]] ?? 0
            const st = !e.first ? '' : e.ids.map((id) => stockText(items.find((x: any) => x.id === id))).find((x) => x && x.bad) ?? stockText(e.first)
            return (
              <span key={e.key} className={`inline-flex items-center rounded-full border transition ${n ? 'border-gold-500 bg-gold-700/25' : st && st.bad ? 'border-bad/50' : 'border-charcoal-600'}`}>
                <button className="min-h-11 pl-4 pr-3 text-sm font-medium" onClick={() => bump(e.ids, 1)}>{e.name}{n ? <b className="ml-1.5 text-gold-200">×{n}</b> : ''}</button>
                {n > 0 && <button className="min-h-11 pr-3 text-silver" onClick={() => bump(e.ids, -1)} aria-label={`Remove ${e.name}`}>−</button>}
              </span>
            )
          })}
        </div>
        {anyChosen && <div className="rounded-xl bg-charcoal-800 border border-charcoal-700 px-4 py-3 mb-3 text-sm">
          <span className="font-semibold">This round:</span> {allN > 0 && allMeats.length > 0 ? `${allN}× All meats (${allN * allMeats.length} plates)${chosen.length ? ', ' : ''}` : ''}{[...meatItems.map((i: any) => ({ name: i.name, n: plates[i.id] ?? 0 })), ...sideEntries.map((e) => ({ name: e.name, n: plates[e.ids[0]] ?? 0 }))]
            .filter((x) => x.n > 0).map((x) => `${x.n} ${x.name}${meatItems.some((i: any) => i.name === x.name && i.refill_unit === 'pc') ? ' pcs' : ''}`).join(', ')}</div>}
        <div className="grid grid-cols-[auto_1fr] gap-2">
          <Button big onClick={() => { setPlates({}); setAllN(0) }} disabled={!anyChosen}>Undo</Button>
          <Button variant="gold" big disabled={busy || s.status !== 'open' || !anyChosen || (online && (pendingSt.length ? blockedSt.length > 0 : waiting)) || offlineBlocked} onClick={() => submit()}>
            {blockedSt.length ? `${blockedSt.map(stName).join(' & ')} still busy with this table` : !pendingSt.length && waiting && !anyChosen ? `Waiting for round ${last.round_no}` : `Send round ${nextNo}`}
          </Button>
        </div>
      </div>
      <div className={compact ? 'mt-6' : ''}>
        <div className="label mb-2">Rounds</div>
        {(s.rounds ?? []).length === 0 && <p className="text-silver text-sm">No refill rounds yet. The first serving went to the kitchen when the table opened.</p>}
        {(s.rounds ?? []).slice().reverse().map((r: any) => (
          <div key={r.id} className="rounded-xl border border-charcoal-700 bg-charcoal-900 p-3 mb-2 text-sm">
            <div className="flex justify-between items-center"><strong>{t('round')} {r.round_no}</strong>
              {r.status === 'served' ? <Pill tone="confirmed">✓ {time(r.served_at)}</Pill> : r.status === 'voided' ? <Pill tone="off">voided</Pill> : <Pill tone="pending">⏳ since {time(r.requested_at)}</Pill>}</div>
            <div className="text-silver mt-1">{(r.lines ?? []).map((l: any) => `${l.plates}× ${l.name}`).join(', ')}</div>
            {r.status === 'queued' && <button className="text-xs text-bad mt-1 hover:underline" onClick={async () => {
              const reason = prompt('Why void this round?')
              if (reason) await mutate('void_refill_round', { p_token: auth.token, p_round_id: r.id, p_reason: reason }).catch((e) => toast(e.message, 'error'))
            }}>Void (not served)</button>}
          </div>
        ))}
        <RunningBill s={s} />
      </div>
    </div>
  )
}

function RunningBill({ s }: { s: any }) {
  const lines = (s.lines ?? []).filter((l: any) => l.status === 'active')
  if (!lines.length) return null
  return (
    <div className="mt-4 pt-4 border-t border-charcoal-700 text-sm">
      {lines.map((l: any) => <div key={l.id} className="flex justify-between py-0.5 text-silver"><span>{Number(l.qty)} × {l.name}{l.choice_name ? ` — ${l.choice_name}` : ''}</span><span>{peso(l.net_amount)}</span></div>)}
      <div className="flex justify-between mt-2 text-base font-bold"><span>Total</span><span className="font-display">{peso(lines.reduce((a: number, l: any) => a + Number(l.net_amount), 0))}</span></div>
    </div>
  )
}

// ───── Sets, add-ons, drinks, fees (§6.6) ─────
function OrderPanel({ s, compact }: { s: any; compact?: boolean }) {
  const auth = useAuth()
  const toast = useToast()
  const askPin = useManagerPin()
  const boot = useRpc<any>('get_bootstrap', { p_branch: auth.branchId }, { cache: true, staleTime: 60_000 })
  const [cart, setCart] = useState<{ menu_item_id: string; qty: number; discount_type_id: string | null; choice_item_id?: string | null; price?: string }[]>([])
  const [wasteFor, setWasteFor] = useState(false)
  const menu = (boot.data?.menu_items ?? []).filter((m: any) => m.is_active && m.item_type !== 'unli_package')
  const cats: any[] = boot.data?.menu_categories ?? []
  const discounts: any[] = (boot.data?.discount_types ?? []).filter((d: any) => d.group_min_pax == null)   // group tiers are applied at bill-out
  // Sets and "500 g meat" use the meat the guest picks (it is taken off stock and shown on the kitchen ticket)
  const meats: any[] = (boot.data?.items ?? []).filter((i: any) => i.is_meat && i.is_active && i.set_choice !== false)
  const needsChoice = (id: string) => menu.find((m: any) => m.id === id)?.choice_grams != null
  const missingChoice = cart.some((c) => needsChoice(c.menu_item_id) && !c.choice_item_id)
  // MENU-2: EXTRA items and the damaged-pot fee have no fixed price — the cashier types it
  const isOpen = (id: string) => !!menu.find((m: any) => m.id === id)?.open_price
  const missingPrice = cart.some((c) => isOpen(c.menu_item_id) && !(Number(c.price) >= 0 && (c.price ?? '').trim() !== ''))
  // ORDER-UX-1: tapping an item already in the order adds 1 to it (− / + on each line); the order bar stays in view
  const add = (m: any) => {
    const j = cart.findIndex((c) => c.menu_item_id === m.id && !m.open_price && !c.discount_type_id && (m.choice_grams == null || !c.choice_item_id))
    const next = j >= 0 ? cart.map((c, k) => k === j ? { ...c, qty: c.qty + 1 } : c)
      : [...cart, { menu_item_id: m.id, qty: 1, discount_type_id: null, choice_item_id: m.choice_grams != null ? null : undefined, price: m.open_price ? '' : undefined }]
    setCart(next)
    toast(`Added ${m.name} (×${next.filter((c) => c.menu_item_id === m.id).reduce((t, c) => t + c.qty, 0)})`, 'ok')
  }
  const bump = (i: number, d: number) => setCart(cart.flatMap((c, k) => k !== i ? [c] : c.qty + d < 1 ? [] : [{ ...c, qty: c.qty + d }]))
  const inCart = (id: string) => cart.filter((c) => c.menu_item_id === id).reduce((t, c) => t + c.qty, 0)
  const cartCount = cart.reduce((t, c) => t + c.qty, 0)
  const cartTotal = cart.reduce((t, c) => { const m = menu.find((x: any) => x.id === c.menu_item_id); return t + c.qty * Number(m?.open_price ? c.price || 0 : m?.price ?? 0) }, 0)
  const settings = boot.data?.settings ?? {}
  const hour = new Date(deviceNow().getTime() + 8 * 3600_000).toISOString().slice(11, 16)
  const lunchOpen = hour >= settings.lunch_from && hour < settings.lunch_to

  const submit = async (override?: string | null) => {
    try {
      const hasLeftover = cart.some((c) => menu.find((m: any) => m.id === c.menu_item_id)?.item_type === 'fee' && /leftover/i.test(menu.find((m: any) => m.id === c.menu_item_id)?.name))
      const r = await mutate('post_order_lines', { p_client_uuid: uuid(), p_token: auth.token, p_session_id: s.id, p_lines: cart,
        p_occurred_at: deviceNow().toISOString(), p_override: override ?? null },
        { queueable: true, label: `Order · table ${s.table_label}`, session_id: s.id, branch_id: auth.branchId! })
      setCart([])
      toast(r.queued ? 'Saved offline — pending sync' : 'Order sent', r.queued ? 'info' : 'ok')
      if (hasLeftover) setWasteFor(true)   // leftover fee → log estimated plate waste (§5.7)
    } catch (e: any) {
      if (['TIME_WINDOW', 'NEEDS_MANAGER'].includes(e.code)) {
        const tok = await askPin(e.message)
        if (tok) return submit(tok)
      } else toast(e.message, 'error')
    }
  }

  return (
    <div className={`grid gap-4 ${compact ? '' : 'lg:grid-cols-[1fr_360px]'}`}>
      <Card>
        {cats.map((c) => {
          const list = menu.filter((m: any) => m.category_id === c.id)
          if (!list.length) return null
          return (
            <div key={c.id} className="mb-4">
              <h3 className="text-sm uppercase tracking-wide text-silver mb-2">{c.name}</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {list.map((m: any) => {
                  const blocked = !!m.lunch_only && !lunchOpen   // only items marked "Lunch only" (LUNCH-1)
                  return (
                    <button key={m.id} onClick={() => add(m)}
                      className={`relative rounded-xl border p-3 text-left min-h-16 ${blocked ? 'border-charcoal-700 opacity-40' : inCart(m.id) ? 'border-gold-400 bg-gold-400/10' : 'border-charcoal-600 bg-charcoal-800 hover:border-gold-400'}`}>
                      {inCart(m.id) > 0 && <span className="absolute top-1.5 right-1.5 rounded-full bg-gold-400 text-charcoal-900 text-xs font-bold px-2 py-0.5">×{inCart(m.id)}</span>}
                      <div className="font-semibold leading-tight pr-8">{m.name}</div>
                      <div className="text-sm text-silver">{m.open_price ? 'Type price' : peso(m.price)}{blocked ? ` · ${settings.lunch_from}–${settings.lunch_to} only` : ''}</div>
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </Card>
      <div className="space-y-4">
        <div id="new-order" className="scroll-mt-4 mb-16 lg:mb-0"><Card>
          <h3 className="font-bold mb-2">New order</h3>
          {cart.length === 0 && <p className="text-silver text-sm">Tap items to add.</p>}
          {cart.map((c, i) => {
            const m = menu.find((x: any) => x.id === c.menu_item_id)
            return (
              <div key={i} className="flex flex-wrap items-center gap-2 py-2 border-b border-charcoal-700">
                <span className="flex-1">{m?.name}</span>
                {m?.choice_grams != null && (
                  <select className={`${inputCls} !w-auto !min-h-10 ${c.choice_item_id ? '' : '!border-warn'}`} value={c.choice_item_id ?? ''}
                    onChange={(e) => setCart(cart.map((x, j) => j === i ? { ...x, choice_item_id: e.target.value || null } : x))}>
                    <option value="">Pick meat ({Number(m.choice_grams)} g)</option>
                    {meats.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select>)}
                {m?.open_price && (
                  <input className={`${inputCls} !w-24 !min-h-10 ${c.price?.trim() ? '' : '!border-warn'}`} inputMode="decimal" placeholder="₱ price"
                    value={c.price ?? ''} onChange={(e) => setCart(cart.map((x, j) => j === i ? { ...x, price: e.target.value } : x))} />)}
                <div className="flex items-center gap-1">
                  <button className="size-10 rounded-lg border border-charcoal-600 bg-charcoal-800 text-lg" onClick={() => bump(i, -1)} aria-label="One less">−</button>
                  <span className="w-8 text-center font-bold tabular-nums">{c.qty}</span>
                  <button className="size-10 rounded-lg border border-charcoal-600 bg-charcoal-800 text-lg" onClick={() => bump(i, 1)} aria-label="One more">+</button>
                </div>
                {m?.item_type === 'set_meal' && (
                  <select className={`${inputCls} !w-36 !min-h-10 text-sm`} value={c.discount_type_id ?? ''}
                    onChange={(e) => setCart(cart.map((x, j) => j === i ? { ...x, discount_type_id: e.target.value || null } : x))}>
                    <option value="">Regular</option>
                    {discounts.filter((d) => d.kind !== 'none').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                )}
                <button className="text-red-300 px-2" onClick={() => setCart(cart.filter((_, j) => j !== i))}>✕</button>
              </div>
            )
          })}
          <Button variant="gold" className="w-full mt-3" disabled={!cart.length || s.status !== 'open' || missingChoice || missingPrice} onClick={() => submit()}>{missingChoice ? 'Pick the meat first' : missingPrice ? 'Type the price first' : 'Send order'}</Button>
        </Card></div>
        <Card>
          <h3 className="font-bold mb-2">On this table</h3>
          {(s.lines ?? []).map((l: any) => (
            <div key={l.id} className={`flex items-center gap-2 py-1.5 text-sm border-b border-charcoal-800 ${l.status === 'voided' ? 'line-through text-silver' : ''}`}>
              <span className="flex-1">{Number(l.qty)}× {l.name}{l.choice_name ? ` — ${l.choice_name}` : ''}{l.discount_name && l.discount_name !== 'Regular' ? ` (${l.discount_name})` : ''}{l.served ? ' ✓' : ''}</span>
              <span>{peso(l.net_amount)}</span>
              {l.status === 'active' && s.status !== 'closed' && l.served && <span className="text-[11px] text-silver">served</span>}
              {l.status === 'active' && s.status !== 'closed' && !l.served && <button className="text-xs text-red-300 underline" onClick={async () => {
                const reason = prompt('Reason for void?')
                if (!reason) return
                try { await mutate('void_order_line', { p_token: auth.token, p_line_id: l.id, p_reason: reason }) }
                catch (e: any) {
                  if (e.code === 'NEEDS_MANAGER') {
                    const tok = await askPin(e.message)
                    if (tok) await mutate('void_order_line', { p_token: auth.token, p_line_id: l.id, p_reason: reason, p_override: tok }).catch((x) => toast(x.message, 'error'))
                  } else toast(e.message, 'error')
                }
              }}>void</button>}
            </div>
          ))}
        </Card>
      </div>
      {wasteFor && <PlateWasteDialog sessionId={s.id} onClose={() => setWasteFor(false)} />}
      {cartCount > 0 && <div className="lg:hidden fixed inset-x-0 bottom-0 z-30 border-t border-gold-400/60 bg-charcoal-900/95 backdrop-blur px-3 py-2 flex items-center gap-3">
        <button className="flex-1 text-left" onClick={() => document.getElementById('new-order')?.scrollIntoView({ behavior: 'smooth' })}>
          <div className="font-bold">{cartCount} item{cartCount === 1 ? '' : 's'} · {peso(cartTotal)}</div>
          <div className="text-xs text-silver">Tap to see the order</div></button>
        <Button variant="gold" disabled={s.status !== 'open' || missingChoice || missingPrice} onClick={() => submit()}>{missingChoice ? 'Pick the meat' : missingPrice ? 'Type the price' : 'Send order'}</Button>
      </div>}
    </div>
  )
}

function PlateWasteDialog({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const auth = useAuth()
  const toast = useToast()
  const boot = useRpc<any>('get_bootstrap', { p_branch: auth.branchId }, { cache: true })
  const [grams, setGrams] = useState<Record<string, number>>({})
  const items = (boot.data?.items ?? []).filter((i: any) => i.is_refillable)
  return (
    <Modal open onClose={onClose} title="Log plate waste (leftover fee)">
      <p className="text-silver text-sm mb-3">Estimate the grams left on the table.</p>
      <div className="max-h-80 overflow-y-auto">
        {items.map((i: any) => (
          <Field key={i.id} label={i.name}>
            <input type="number" min={0} step={10} className={inputCls} placeholder="g" value={grams[i.id] ?? ''}
              onChange={(e) => setGrams({ ...grams, [i.id]: Number(e.target.value) })} />
          </Field>
        ))}
      </div>
      <Button variant="gold" className="w-full" onClick={async () => {
        for (const [item, g] of Object.entries(grams).filter(([, g]) => g > 0)) {
          await mutate('log_waste', { p_client_uuid: uuid(), p_token: auth.token, p_branch: auth.branchId, p_item_id: item, p_qty: g,
            p_reason: 'plate_waste', p_session_id: sessionId, p_occurred_at: deviceNow().toISOString() }, { queueable: true, label: 'Plate waste' })
            .catch((e) => toast(e.message, 'error'))
        }
        toast('Plate waste logged', 'ok'); onClose()
      }}>Save</Button>
    </Modal>
  )
}

// PAX-1: change the guest count (late arrival, someone left). Own PIN + reason; manager PIN once the bill is printed.
function GuestsDialog({ s, onClose }: { s: any; onClose: () => void }) {
  const auth = useAuth()
  const toast = useToast()
  const askPin = useManagerPin()
  const boot = useRpc<any>('get_bootstrap', { p_branch: auth.branchId }, { cache: true, staleTime: 60_000 })
  const types: any[] = (boot.data?.discount_types ?? []).filter((d: any) => d.group_min_pax == null)
  const start: Record<string, number> = Object.fromEntries((s.pax ?? []).map((p: any) => [p.discount_type_id, Number(p.pax_count)]))
  const [counts, setCounts] = useState<Record<string, number>>(start)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const shown = types.filter((d) => d.id in start || d.id in counts || d.name === 'Regular')
  const extra = types.filter((d) => !shown.includes(d))
  const changed = Object.entries(counts).filter(([k, v]) => (start[k] ?? 0) !== v)
  const total = Object.values(counts).reduce((a, b) => a + b, 0)

  const save = async () => {
    setBusy(true)
    let override: string | null = null
    try {
      for (const [type, n] of changed) {
        const call = () => mutate('change_pax', { p_client_uuid: uuid(), p_token: auth.token, p_session_id: s.id, p_discount_type_id: type,
          p_pax_count: n, p_reason: reason.trim(), p_override: override })
        try { await call() } catch (e: any) {
          if (!['NEEDS_MANAGER', 'TIME_WINDOW'].includes(e.code)) throw e
          override = await askPin(e.message)
          if (!override) return
          await call()
        }
      }
      toast(`Guests: ${total}`, 'ok')
      onClose()
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title={`Guests · Table ${s.table_label}`}>
      {s.status === 'billing' && <p className="text-sm text-warn mb-3">The bill is already printed — a manager PIN is needed.</p>}
      {shown.map((d) => (
        <div key={d.id} className="flex items-center justify-between py-2 border-b border-charcoal-800">
          <span>{d.name}</span>
          <span className="flex items-center gap-3">
            <Button disabled={(counts[d.id] ?? 0) <= 0} onClick={() => setCounts({ ...counts, [d.id]: (counts[d.id] ?? 0) - 1 })}>−</Button>
            <span className="w-8 text-center font-display text-xl tabular-nums">{counts[d.id] ?? 0}</span>
            <Button onClick={() => setCounts({ ...counts, [d.id]: (counts[d.id] ?? 0) + 1 })}>+</Button>
          </span>
        </div>
      ))}
      {extra.length > 0 && <select className={`${inputCls} mt-3`} value="" onChange={(e) => e.target.value && setCounts({ ...counts, [e.target.value]: counts[e.target.value] ?? 0 })}>
        <option value="">+ Another guest type…</option>{extra.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
      <Field label="Reason (required)"><input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. 2 guests arrived late" /></Field>
      <p className="text-xs text-silver mb-3">Saved with your name. Added guests get their first serving on the kitchen screen; Senior/PWD guests still need their ID at bill-out.</p>
      <Button variant="gold" className="w-full" disabled={busy || !changed.length || !reason.trim() || total < 1} onClick={save}>
        {changed.length ? `Save · ${total} guest${total === 1 ? '' : 's'}` : 'No change'}</Button>
    </Modal>
  )
}

// TABLE-FIX-1: move an open bill to another free table, or cancel a table opened by mistake
function FixTableDialog({ s, mode, onClose, onDone }: { s: any; mode: 'move' | 'cancel' | 'add' | 'remove'; onClose: () => void; onDone: (gone: boolean) => void }) {
  const auth = useAuth()
  const toast = useToast()
  const askPin = useManagerPin()
  const floor = useRpc<any>('get_floor', { p_branch: auth.branchId }, { enabled: mode !== 'cancel' })
  const [to, setTo] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const free = (floor.data?.tables ?? []).filter((t: any) => t.status === 'free' && !t.is_takeout && !(s.table_ids ?? []).includes(t.id))
  const mine = (floor.data?.tables ?? []).filter((t: any) => (s.table_ids ?? []).includes(t.id))
  // ADD-TABLE-1: late guests — join a free table to this check, or take one off
  const change = async () => {
    setBusy(true)
    try {
      const r = await mutate(mode === 'add' ? 'add_session_table' : 'remove_session_table', { p_token: auth.token, p_session_id: s.id, p_table_id: to })
      toast(mode === 'add' ? `Table ${r.result?.table ?? ''} added · now T${r.result?.tables ?? ''}` : `Table ${r.result?.table ?? ''} taken off · now T${r.result?.tables ?? ''}`, 'ok'); onDone(false)
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
  }
  const used = (s.lines ?? []).some((l: any) => l.status === 'active' && l.menu_item_id !== s.package_id) || (s.rounds ?? []).length > 0
  const move = async () => {
    setBusy(true)
    try {
      const r = await mutate('move_session', { p_token: auth.token, p_session_id: s.id, p_to_table: to })
      toast(`Moved to table ${r.result?.table ?? ''}`, 'ok'); onDone(false)
    } catch (e: any) { toast(e.message, 'error') } finally { setBusy(false) }
  }
  const cancel = async (override?: string | null): Promise<void> => {
    setBusy(true)
    try {
      await mutate('cancel_session', { p_client_uuid: uuid(), p_token: auth.token, p_session_id: s.id, p_reason: reason.trim(), p_override: override ?? null })
      toast(`Table ${s.table_label} cancelled`, 'ok'); onDone(true)
    } catch (e: any) {
      if (e.code === 'NEEDS_MANAGER' && !override) { const tok = await askPin(e.message); if (tok) return cancel(tok) }
      else toast(e.message, 'error')
    } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={mode === 'add' ? `Add a table to ${s.table_label}` : mode === 'remove' ? `Remove a table from ${s.table_label}` : mode === 'move' ? `Move table ${s.table_label}` : `Cancel table ${s.table_label}`}>
      {mode === 'add' || mode === 'remove' ? <>
        <p className="text-sm text-silver mb-3">{mode === 'add'
          ? 'For guests who arrive late. The table joins this check — orders, refills, timer and the bill stay together. Change the guest count separately if more people came.'
          : 'The table comes off this check and goes to "to clean". The bill and orders stay on the other tables.'}</p>
        <div className="flex flex-wrap gap-2 mb-4">
          {(mode === 'add' ? free : mine).map((t: any) => <button key={t.id} onClick={() => setTo(t.id)}
            className={`min-h-12 min-w-12 rounded-xl border font-bold ${to === t.id ? 'border-gold-400 bg-gold-400/15 text-gold-200' : 'border-charcoal-700 bg-charcoal-800'}`}>T{t.label}</button>)}
          {floor.data && mode === 'add' && !free.length && <p className="text-sm text-silver">No free table right now.</p>}
        </div>
        <Button variant="gold" className="w-full" disabled={busy || !to} onClick={change}>{mode === 'add' ? 'Add table' : 'Remove table'}</Button>
      </> : mode === 'move' ? <>
        <p className="text-sm text-silver mb-3">The bill, its orders, kitchen tickets and timer move to the table you pick. Table {s.table_label} becomes free.</p>
        <div className="flex flex-wrap gap-2 mb-4">
          {free.map((t: any) => <button key={t.id} onClick={() => setTo(t.id)}
            className={`min-h-12 min-w-12 rounded-xl border font-bold ${to === t.id ? 'border-gold-400 bg-gold-400/15 text-gold-200' : 'border-charcoal-700 bg-charcoal-800'}`}>T{t.label}</button>)}
          {floor.data && !free.length && <p className="text-sm text-silver">No free table right now.</p>}
        </div>
        <Button variant="gold" className="w-full" disabled={busy || !to} onClick={move}>Move</Button>
      </> : <>
        <p className="text-sm text-silver mb-3">{used
          ? 'This table already has orders. Cancelling takes them off the bill and puts their stock back — a manager PIN is needed.'
          : 'Nothing is ordered yet. Cancelling frees the table.'}</p>
        <Field label="Reason (required)"><input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. opened the wrong table" /></Field>
        <Button variant="gold" className="w-full" disabled={busy || reason.trim().length < 3} onClick={() => cancel()}>Cancel table {s.table_label}</Button>
      </>}
    </Modal>
  )
}
