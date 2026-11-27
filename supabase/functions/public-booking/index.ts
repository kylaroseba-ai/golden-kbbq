// Public booking endpoint (§7.1): verifies Cloudflare Turnstile, then creates the reservation with the service role.
// Public (verify_jwt = false in config.toml): customers have no login. Secret: TURNSTILE_SECRET_KEY.
// Saving the booking never depends on SMS/email: messages are queued and sent later by send-messages (B9).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { cors } from '../_shared/auth.ts'

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors })
  if (req.method !== 'POST') return reply({ message: 'Use POST.' }, 405)
  let input: { branch_code?: string; booking?: unknown; turnstile_token?: string }
  try { input = await req.json() } catch { return reply({ message: 'Bad request.' }, 400) }

  const secret = Deno.env.get('TURNSTILE_SECRET_KEY')
  if (!secret) {
    console.error('TURNSTILE_SECRET_KEY is not set')
    return reply({ message: 'Online booking is not set up yet. Please call the restaurant.' }, 503)
  }
  try {
    const form = new URLSearchParams({ secret, response: input.turnstile_token ?? '', remoteip: req.headers.get('cf-connecting-ip') ?? '' })
    const check = await (await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form })).json()
    if (!check.success) return reply({ message: 'Please complete the anti-spam check.' }, 400)
  } catch (e) {
    console.error('turnstile', e)
    return reply({ message: 'Could not check the anti-spam test. Please try again.' }, 502)
  }
  const { data, error } = await sb.rpc('create_public_reservation', { p_branch_code: input.branch_code, p_booking: input.booking })
  if (error) return reply({ message: error.message.replace(/^[A-Z_]+: /, '') }, 400)
  return reply(data)
})
