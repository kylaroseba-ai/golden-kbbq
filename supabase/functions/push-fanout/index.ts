// Fans new notifications out to staff phones with Web Push (§9.1). iPhone/iPad receive push only after
// the PWA is added to the Home Screen. Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:...).
// PUSH-1: GET returns the public key (it is public by design) so the app can subscribe without extra config;
// each subscription may list the alert kinds it wants (null = all).
import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT')!, Deno.env.get('VAPID_PUBLIC_KEY')!, Deno.env.get('VAPID_PRIVATE_KEY')!)

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type' }

// where tapping the alert opens the app
const openPath = (note: { ref_table?: string | null }) =>
  note.ref_table === 'reservations' ? '/reservations' : note.ref_table === 'items' ? '/stock'
    : note.ref_table === 'reorder_lists' ? '/reorder' : note.ref_table === 'stock_counts' ? '/counts' : '/alerts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method === 'GET') return Response.json({ publicKey: Deno.env.get('VAPID_PUBLIC_KEY') }, { headers: cors })

  const { data: fresh } = await sb.from('notifications').select('*').is('pushed_at', null).order('created_at').limit(100)
  let n = 0
  for (const note of fresh ?? []) {
    const { data: roles } = await sb.from('user_branch_roles').select('user_id, role').eq('branch_id', note.branch_id)
    // ALERT-ROLES-1: any of the person's roles counts, and dispatch counts as kitchen (same rule as app.sees_alert)
    const sees = (role: string) => note.target_roles.includes(role) || ['owner', 'admin'].includes(role)
      || (role === 'dispatch' && note.target_roles.includes('kitchen'))
    const users = [...new Set((roles ?? []).filter((r) => sees(r.role)).map((r) => r.user_id))]
    const { data: subs } = await sb.from('push_subscriptions').select('*').eq('branch_id', note.branch_id).in('user_id', users)
    for (const s of (subs ?? []).filter((x) => !x.kinds || x.kinds.includes(note.kind))) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys },
          JSON.stringify({ title: note.title, body: note.body, kind: note.kind, url: openPath(note), tag: note.id }))
        n++
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode
        if (code === 404 || code === 410) await sb.from('push_subscriptions').delete().eq('id', s.id)  // expired subscription
      }
    }
    await sb.from('notifications').update({ pushed_at: new Date().toISOString() }).eq('id', note.id)
  }
  return Response.json({ pushed: n })
})
