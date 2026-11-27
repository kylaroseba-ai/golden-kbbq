-- B9: booking messages. Saving a booking never waits for SMS/email (they are queued in outbound_messages).
-- Staff can see each message's status and retry a failed one.

select app.patch_fn('public.get_reservations(uuid,date,date)',
  'jsonb_build_object(''channel'', channel,',
  'jsonb_build_object(''id'', id, ''channel'', channel,');

create or replace function public.retry_message(p_token uuid, p_message_id uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare m outbound_messages;
begin
  select * into m from outbound_messages where id = p_message_id for update;
  if not found then raise exception 'NOT_FOUND: Message not found.'; end if;
  perform app.require_role(p_token, m.branch_id, array['cashier','manager']);
  if m.status <> 'failed' then raise exception 'BAD_INPUT: Only failed messages can be retried.'; end if;
  update outbound_messages set status = 'queued', error = null, send_after = app.now() where id = m.id;
  return jsonb_build_object('ok', true);
end $$;
