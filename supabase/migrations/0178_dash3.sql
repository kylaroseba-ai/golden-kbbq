-- DASH-3: the new dashboard. Comparisons are against the previous OPEN day (Taft is closed on Sundays), up to
-- the same time of day. Hourly guests and refill plates for today, table occupancy, meats running out at
-- today's pace, and a live activity feed.
create or replace function app.prev_open_day(p_branch uuid, p_date date) returns date language sql stable as $$
  select max(d)::date from generate_series(p_date - 7, p_date - 1, interval '1 day') d
   where extract(dow from d)::int not in (select jsonb_array_elements_text(coalesce(app.setting(p_branch, 'closed_weekdays'), '[]'))::int)
$$;

create or replace function public.get_dashboard_v2(p_branch uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v_today date := app.business_date(p_branch); v_prev date; b record; pb record; v_elapsed interval; tz text;
begin
  perform app.require_role(null, p_branch, array['manager']);
  select timezone into tz from branches where id = p_branch;
  v_prev := app.prev_open_day(p_branch, v_today);
  select * into b from app.day_bounds(p_branch, v_today);
  select * into pb from app.day_bounds(p_branch, v_prev);
  v_elapsed := least(app.now(), b.day_to) - b.day_from;
  return jsonb_build_object(
    'today', v_today, 'prev_day', v_prev, 'food_cost_goal', coalesce((app.setting(p_branch, 'food_cost_goal_pct') #>> '{}')::numeric, 35),
    'sales_today', (select coalesce(sum(total), 0) from invoices where branch_id = p_branch and status = 'issued' and business_date = v_today),
    'sales_prev_full', (select coalesce(sum(total), 0) from invoices where branch_id = p_branch and status = 'issued' and business_date = v_prev),
    'sales_prev_same_time', (select coalesce(sum(total), 0) from invoices where branch_id = p_branch and status = 'issued' and business_date = v_prev
                               and issued_at < pb.day_from + v_elapsed),
    'guests_today', (select coalesce(sum(p.pax_count), 0) from session_pax p join table_sessions s on s.id = p.session_id
                      where s.branch_id = p_branch and s.business_date = v_today and s.status <> 'voided' and s.sales_channel <> 'take_out'),
    'guests_prev_same_time', (select coalesce(sum(p.pax_count), 0) from session_pax p join table_sessions s on s.id = p.session_id
                      where s.branch_id = p_branch and s.business_date = v_prev and s.status <> 'voided' and s.sales_channel <> 'take_out'
                        and s.opened_at < pb.day_from + v_elapsed),
    'plates_per_guest_prev', (select round(coalesce(sum(l.plates), 0)::numeric / nullif((select sum(p.pax_count) from session_pax p join table_sessions s2 on s2.id = p.session_id
                                 where s2.branch_id = p_branch and s2.business_date = v_prev and s2.package_id is not null and s2.status <> 'voided'), 0), 1)
                               from refill_lines l join refill_rounds r on r.id = l.round_id join table_sessions s on s.id = r.session_id
                              where s.branch_id = p_branch and s.business_date = v_prev and r.status <> 'voided'),
    'unli_guests_today', (select coalesce(sum(p.pax_count), 0) from session_pax p join table_sessions s on s.id = p.session_id
                           where s.branch_id = p_branch and s.business_date = v_today and s.package_id is not null and s.status <> 'voided'),
    'avg_seated_minutes', (select round(avg(extract(epoch from coalesce(closed_at, app.now()) - opened_at) / 60)) from table_sessions
                            where branch_id = p_branch and business_date = v_today and status <> 'voided' and parent_session_id is null and sales_channel <> 'take_out'),
    'hourly', coalesce((select jsonb_agg(jsonb_build_object('hour', h,
        'guests', (select coalesce(sum(p.pax_count), 0) from session_pax p join table_sessions s on s.id = p.session_id
                    where s.branch_id = p_branch and s.business_date = v_today and s.status <> 'voided' and s.sales_channel <> 'take_out'
                      and extract(hour from s.opened_at at time zone tz)::int = h),
        'plates', (select coalesce(sum(l.plates), 0) from refill_lines l join refill_rounds r on r.id = l.round_id join table_sessions s on s.id = r.session_id
                    where s.branch_id = p_branch and s.business_date = v_today and r.status <> 'voided'
                      and extract(hour from r.requested_at at time zone tz)::int = h)) order by h)
      from generate_series(10, 23) h), '[]'),
    'occupancy', (select jsonb_build_object(
        'total', count(*),
        'occupied', count(*) filter (where exists (select 1 from table_sessions s where s.status in ('open','billing') and t.id = any(s.table_ids))),
        'cleaning', count(*) filter (where t.status = 'dirty'),
        'reserved', count(*) filter (where t.status = 'free' and not exists (select 1 from table_sessions s where s.status in ('open','billing') and t.id = any(s.table_ids))
                       and exists (select 1 from reservations r where r.branch_id = p_branch and r.status = 'confirmed' and t.id = any(coalesce(r.table_ids, array[r.table_id]))
                                     and r.reserved_for between app.now() - interval '30 minutes' and app.now() + interval '3 hours')))
      from dining_tables t where t.branch_id = p_branch and t.is_active and not t.is_takeout),
    'near_limit', coalesce((select jsonb_agg(app.table_labels(s.table_ids) order by s.timer_ends_at) from table_sessions s
                             where s.branch_id = p_branch and s.status = 'open' and s.timer_ends_at between app.now() and app.now() + interval '20 minutes'), '[]'),
    -- meats and sides running out at today's pace (usage since opening, projected)
    'runout', coalesce((select jsonb_agg(x order by x->>'out_at') from (
        select jsonb_build_object('item_id', i.id, 'name', i.name, 'qty', l.qty_on_hand, 'base_unit', i.base_unit,
                 'out_at', app.now() + make_interval(secs => greatest(0, l.qty_on_hand) / u.rate)) x
          from items i join item_stock_levels l on l.item_id = i.id
          join (select m.item_id, -sum(m.qty_delta) / greatest(60, extract(epoch from app.now() - min(m.created_at))) rate
                  from stock_movements m where m.branch_id = p_branch and m.business_date = v_today and m.movement_type in ('sale','refill') and m.qty_delta < 0
                 group by m.item_id) u on u.item_id = i.id
         where i.branch_id = p_branch and i.is_active and i.is_refillable and u.rate > 0 and l.qty_on_hand > 0
           and app.now() + make_interval(secs => l.qty_on_hand / u.rate) < b.day_from + interval '19 hours') q), '[]'),   -- before ~11 PM
    'activity', coalesce((select jsonb_agg(a order by a->>'at' desc) from (select a from (
        (select jsonb_build_object('at', k.created_at, 'kind', 'order', 'text', k.title || ' · ' || app.table_labels(s.table_ids)) a
           from kitchen_tickets k join table_sessions s on s.id = k.session_id where k.branch_id = p_branch and k.source <> 'refill_round' order by k.created_at desc limit 8)
        union all
        (select jsonb_build_object('at', r.requested_at, 'kind', 'refill', 'text', 'Refill round ' || r.round_no || ' · T' || app.table_labels(s.table_ids) || ' · ' ||
                  (select coalesce(sum(plates), 0) from refill_lines where round_id = r.id) || ' plates')
           from refill_rounds r join table_sessions s on s.id = r.session_id where r.branch_id = p_branch and r.status <> 'voided' order by r.requested_at desc limit 8)
        union all
        (select jsonb_build_object('at', i.issued_at, 'kind', 'billed', 'text', 'T' || app.table_labels(s.table_ids) || coalesce(' · ' || s.check_label, '') || ' billed out · ₱' || to_char(i.total, 'FM999,990.00') ||
                  coalesce(' ' || (select string_agg(distinct p.method, '/') from payments p where p.bill_id = i.bill_id), ''))
           from invoices i join bills bl on bl.id = i.bill_id join table_sessions s on s.id = bl.session_id where i.branch_id = p_branch and i.status = 'issued' order by i.issued_at desc limit 8)
        union all
        (select jsonb_build_object('at', r.created_at, 'kind', 'reservation', 'text', 'New reservation · ' || r.customer_name || ', ' || r.party_size || ' pax')
           from reservations r where r.branch_id = p_branch order by r.created_at desc limit 5)
        union all
        (select jsonb_build_object('at', n.created_at, 'kind', 'stock', 'text', n.title)
           from notifications n where n.branch_id = p_branch and n.kind = 'stock_low' order by n.created_at desc limit 5)
      ) u order by a->>'at' desc limit 8) q), '[]'));
end $$;
