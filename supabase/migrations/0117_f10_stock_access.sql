-- F10: Live stock and the Waste log are for kitchen, managers, owner and admin only (Kyla, Nov 30).
-- Servers and cashiers keep a Low / Out badge on the refill and order screens, without quantities,
-- and can still log leftover waste from a table (log_waste is unchanged).
create or replace function app.can_see_stock(p_branch uuid) returns boolean
language plpgsql stable security definer set search_path = public, app as $$
declare v_user uuid;
begin
  begin v_user := app.actor(null); exception when others then return false; end;
  return app.has_any_role(v_user, p_branch, array['manager','kitchen']);
end $$;

create or replace function public.get_live_stock(p_branch uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare r jsonb := app.get_live_stock__impl(p_branch => p_branch);
begin
  if app.can_see_stock(p_branch) then return r; end if;
  -- status only: enough for the Low / Out badge on a refill button
  return coalesce((select jsonb_agg(jsonb_build_object('item_id', e->'item_id', 'name', e->'name', 'stage', e->'stage',
      'status', case when e->>'status' = 'ok' and (e->>'qty')::numeric <= (e->>'reorder_level')::numeric * 1.25 then 'near' else e->>'status' end)
      order by i) from jsonb_array_elements(r) with ordinality a(e, i)), '[]');
end $$;

create or replace function public.get_near_expiry(p_branch uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
begin
  if not app.can_see_stock(p_branch) then perform app.assert_branch(p_branch); return '[]'; end if;
  return app.strip_costs_unless(p_branch, app.get_near_expiry__impl(p_branch => p_branch));
end $$;

create or replace function app.strip_costs_unless(p_branch uuid, r jsonb) returns jsonb
language sql stable security definer set search_path = public, app as $$
  select case when app.can_see_costs(p_branch) then r else app.strip_costs(r) end
$$;

-- get_batches(p_branch, p_item_id): keep its signature, add the stock check in front
do $do$
declare v_args text := (select pg_get_function_arguments(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                         where n.nspname = 'public' and p.proname = 'get_batches');
begin
  execute format($f$create or replace function public.get_batches(%s) returns jsonb
    language plpgsql stable security definer set search_path = public, app as $b$
    begin
      if not app.can_see_stock(p_branch) then raise exception 'FORBIDDEN: Live stock is for kitchen and managers.'; end if;
      return app.strip_costs_unless(p_branch, app.get_batches__impl(p_branch => p_branch, p_item_id => p_item_id));
    end $b$ $f$, v_args);
end $do$;

select app.patch_fn('public.list_waste(uuid,date,date)',
  '  perform app.assert_branch(p_branch);',
  '  perform app.assert_branch(p_branch);
  if not app.can_see_stock(p_branch) then raise exception ''FORBIDDEN: The waste log is for kitchen and managers.''; end if;');

-- F10: "My attendance" on the Time clock — the signed-in person's last 14 business days (read-only).
create or replace function public.get_my_attendance(p_token uuid, p_branch uuid, p_days int default 14) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v_user uuid := app.actor(p_token); v_today date := app.business_date(p_branch); d date; b record; v_rows jsonb := '[]';
  v_in timestamptz; v_out timestamptz; v_late int; v_mins numeric;
begin
  perform app.assert_branch(p_branch);
  for d in select generate_series(v_today - (least(greatest(p_days, 1), 31) - 1), v_today, interval '1 day')::date order by 1 desc loop
    select * into b from app.day_bounds(p_branch, d);
    select min(occurred_at) filter (where kind = 'in'), max(occurred_at) filter (where kind = 'out'), max(late_minutes)
      into v_in, v_out, v_late
      from time_entries where user_id = v_user and branch_id = p_branch and occurred_at >= b.day_from and occurred_at < b.day_to;
    v_mins := app.worked_minutes(v_user, p_branch, b.day_from, b.day_to);
    if v_in is null and not exists (select 1 from shift_schedules where user_id = v_user and branch_id = p_branch
                                      and starts_at >= b.day_from and starts_at < b.day_to) then continue; end if;
    v_rows := v_rows || jsonb_build_object('business_date', d, 'time_in', v_in, 'time_out', v_out, 'late_minutes', coalesce(v_late, 0),
      'worked_minutes', v_mins,
      'scheduled', (select jsonb_build_object('starts_at', starts_at, 'ends_at', ends_at) from shift_schedules where user_id = v_user
                     and branch_id = p_branch and starts_at >= b.day_from and starts_at < b.day_to order by starts_at limit 1));
  end loop;
  return v_rows;
end $$;
