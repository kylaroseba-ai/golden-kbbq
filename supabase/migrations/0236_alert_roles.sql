-- ALERT-ROLES-1 (Kyla, Dec 18): the Alerts page uses ALL of a person's roles (not only the first), and dispatch counts as
-- kitchen for kitchen alerts (stock out / low, expiry) — e.g. Loubert (dispatch + kitchen + server) and Mary Rose (dispatch).
-- The push-fanout function uses the same rule, so the phone and the Alerts page show the same alerts.
create or replace function app.sees_alert(p_roles text[], p_target text[]) returns boolean
language sql immutable as $$
  select p_roles && array['owner','admin']
      or p_roles && p_target
      or ('dispatch' = any(p_roles) and 'kitchen' = any(p_target))
$$;

select app.patch_fn('public.get_notifications(uuid,uuid,integer)',
  $o$declare v_user uuid := app.actor(p_token); v_role text := app.role_of(v_user, p_branch);$o$,
  $n$declare v_user uuid := app.actor(p_token); v_roles text[] := app.roles_of(v_user, p_branch);$n$);
select app.patch_fn('public.get_notifications(uuid,uuid,integer)',
  $o$and (v_role in ('owner','admin') or v_role = any(n.target_roles) or n.target_user = v_user)$o$,
  $n$and (app.sees_alert(v_roles, n.target_roles) or n.target_user = v_user)$n$);
