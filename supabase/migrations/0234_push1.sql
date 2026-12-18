-- PUSH-1 (Kyla, Dec 18): "Turn on alerts for this phone". Each phone picks which kinds of alerts it wants (null = all);
-- the push-fanout function sends only those. Owners/admins get every branch alert; others get their roles' alerts.
alter table push_subscriptions add column kinds text[];

create or replace function public.set_push_subscription(p_token uuid, p_branch uuid, p_endpoint text, p_keys jsonb, p_kinds text[])
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare v_user uuid := app.actor(p_token);
begin
  perform app.assert_branch(p_branch);
  if v_user is null then raise exception 'NOT_SIGNED_IN: Sign in first.'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' or p_keys ->> 'p256dh' is null or p_keys ->> 'auth' is null then
    raise exception 'BAD_INPUT: This phone did not give a valid push address.';
  end if;
  insert into push_subscriptions(branch_id, user_id, device_id, endpoint, keys, kinds)
  values (p_branch, v_user, (select id from devices where auth_user_id = auth.uid()), p_endpoint, p_keys, p_kinds)
  on conflict (endpoint) do update set branch_id = excluded.branch_id, user_id = excluded.user_id, keys = excluded.keys, kinds = excluded.kinds;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.remove_push_subscription(p_endpoint text) returns jsonb
language plpgsql security definer set search_path = public, app as $$
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN: Sign in first.'; end if;
  delete from push_subscriptions where endpoint = p_endpoint;
  return jsonb_build_object('ok', true);
end $$;
