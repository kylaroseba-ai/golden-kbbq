-- DASH-3 follow-up: the activity feed names tables "T1" (or "T1 & T2") and take-outs "Take-out 1".
create or replace function app.table_ref(p_ids uuid[]) returns text language sql stable as $$
  select case when bool_and(is_takeout) then string_agg(label, ' & ' order by sort_order, label)
              else 'T' || string_agg(label, ' & T' order by sort_order, label) end
    from dining_tables where id = any(p_ids)
$$;
select app.patch_fn('public.get_dashboard_v2(uuid)', $o$k.title || ' · ' || app.table_labels(s.table_ids)$o$, $n$k.title || ' · ' || app.table_ref(s.table_ids)$n$);
select app.patch_fn('public.get_dashboard_v2(uuid)', $o$'Refill round ' || r.round_no || ' · T' || app.table_labels(s.table_ids)$o$, $n$'Refill round ' || r.round_no || ' · ' || app.table_ref(s.table_ids)$n$);
select app.patch_fn('public.get_dashboard_v2(uuid)', $o$'text', 'T' || app.table_labels(s.table_ids) || coalesce(' · ' || s.check_label, '')$o$, $n$'text', app.table_ref(s.table_ids) || coalesce(' · ' || s.check_label, '')$n$);
select app.patch_fn('public.get_dashboard_v2(uuid)', $o$'near_limit', coalesce((select jsonb_agg(app.table_labels(s.table_ids)$o$, $n$'near_limit', coalesce((select jsonb_agg(app.table_ref(s.table_ids)$n$);
