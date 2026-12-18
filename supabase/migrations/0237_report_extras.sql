-- REPORTS-2 (Kyla, Dec 18): extra numbers for the redesigned report screens (Sales summary, Average ingredient cost,
-- Waste, Variance, Refill analytics). Read-only, managers and up, same as the reports. The old report functions are unchanged.
create or replace function public.report_extras(p_branch uuid, p_report text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare tz text := 'Asia/Manila';
begin
  perform app.require_role(null, p_branch, array['manager']);
  if p_report = 'sales' then
    return jsonb_build_object(
      -- receipts per payment method (a split receipt counts once for each method)
      'payment_counts', coalesce((select jsonb_object_agg(method, n) from (
          select p.method, count(distinct i.id) n from payments p join bills b on b.id = p.bill_id
            join invoices i on i.bill_id = b.id and i.status = 'issued' join table_sessions s on s.id = b.session_id
           where s.branch_id = p_branch and s.business_date between p_from and p_to group by p.method) x), '{}'),
      -- busiest hours: average guests seated per weekday and hour, over the 4 weeks ending on p_to
      'heatmap', coalesce((select jsonb_agg(jsonb_build_object('dow', dow, 'hour', h, 'guests', round(g / 4.0, 1))) from (
          select extract(isodow from s.opened_at at time zone tz)::int dow, extract(hour from s.opened_at at time zone tz)::int h, sum(p.pax_count) g
            from table_sessions s join session_pax p on p.session_id = s.id
           where s.branch_id = p_branch and s.status = 'closed' and s.business_date between p_to - 27 and p_to group by 1, 2) x), '[]'),
      -- discounts given, by type
      'discounts', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'amount', amt) order by amt desc) from (
          select d.name, sum(o.discount_amount) amt from order_lines o join discount_types d on d.id = o.discount_type_id
            join table_sessions s on s.id = o.session_id
           where s.branch_id = p_branch and s.status = 'closed' and s.business_date between p_from and p_to
             and o.status = 'active' and o.discount_amount > 0 group by d.name) x), '[]'));
  elsif p_report = 'avg_cost' then
    return jsonb_build_object(
      'deliveries', (select count(distinct d.id) from deliveries d where d.branch_id = p_branch and d.business_date between p_from and p_to),
      'items_on_list', (select count(*) from items where branch_id = p_branch and is_active),
      -- weighted price per counting unit, per item and week
      'weekly', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'week', wk, 'price', price, 'spent', spent) order by name, wk) from (
          select i.name, date_trunc('week', d.business_date)::date wk,
                 round(sum(dl.line_total) / nullif(sum(dl.qty_base), 0) * i.count_unit_factor, 2) price, sum(dl.line_total) spent
            from delivery_lines dl join deliveries d on d.id = dl.delivery_id join items i on i.id = dl.item_id
           where d.branch_id = p_branch and d.business_date between p_from and p_to and dl.qty_base > 0
           group by i.name, i.count_unit_factor, 2) x), '[]'));
  elsif p_report = 'waste' then
    return jsonb_build_object(
      'net_sales', (select coalesce(sum(total), 0) from invoices where branch_id = p_branch and status = 'issued' and business_date between p_from and p_to),
      'prep_runs', (select count(*) from production_runs where branch_id = p_branch and business_date between p_from and p_to),
      -- prep yield per frozen meat: what came out of the runs that used it (trimmings excluded) vs what went in
      'yield', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'input', inp, 'output', outp) order by inp desc) from (
          select ii.name, sum(pi.qty_used) inp, sum(r.output_qty_actual) outp
            from production_runs r join production_run_inputs pi on pi.run_id = r.id join items ii on ii.id = pi.item_id
            join prep_recipes pr on pr.id = r.recipe_id join items o on o.id = pr.output_item_id
           where r.branch_id = p_branch and r.business_date between p_from and p_to and ii.name ilike '%(frozen)%'
             and o.name not ilike 'trimmings%' and (select count(*) from production_run_inputs x where x.run_id = r.id) = 1
           group by ii.name) x), '[]'));
  elsif p_report = 'variance' then
    return jsonb_build_object(
      'counted_lines', (select count(*) from stock_count_lines l join stock_counts c on c.id = l.count_id
                         where c.branch_id = p_branch and c.business_date between p_from and p_to),
      'used_value', (select round(coalesce(-sum(qty_delta * unit_cost), 0), 2) from stock_movements
                      where branch_id = p_branch and business_date between p_from and p_to and movement_type in ('sale','refill')),
      'counts', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'date', c.business_date, 'type', c.count_type,
          'value', (select coalesce(sum(l.variance_value), 0) from stock_count_lines l where l.count_id = c.id)) order by c.business_date, c.created_at)
        from stock_counts c where c.branch_id = p_branch and c.business_date between p_from and p_to and c.count_type in ('closing','opening')), '[]'));
  elsif p_report = 'refills' then
    return jsonb_build_object(
      'rounds', (select count(*) from refill_rounds r join table_sessions s on s.id = r.session_id
                  where s.branch_id = p_branch and s.business_date between p_from and p_to and r.status <> 'voided'),
      'grams', (select coalesce(sum(l.plates * l.grams_per_plate_at_time), 0) from refill_lines l join refill_rounds r on r.id = l.round_id
                  join table_sessions s on s.id = r.session_id
                 where s.branch_id = p_branch and s.business_date between p_from and p_to and r.status <> 'voided'),
      -- plates and unlimited guests per day
      'by_day', coalesce((select jsonb_agg(jsonb_build_object('date', d, 'plates', pl, 'guests', g) order by d) from (
          select s.business_date d,
                 (select coalesce(sum(l.plates), 0) from refill_lines l join refill_rounds r on r.id = l.round_id join table_sessions s2 on s2.id = r.session_id
                   where s2.branch_id = p_branch and s2.business_date = s.business_date and r.status <> 'voided') pl,
                 sum(p.pax_count) g
            from table_sessions s join session_pax p on p.session_id = s.id
           where s.branch_id = p_branch and s.business_date between p_from and p_to and s.package_id is not null and s.status = 'closed'
           group by s.business_date) x), '[]'),
      -- plates per unlimited table
      'per_table', coalesce((select jsonb_agg(jsonb_build_object('date', s.business_date, 'table', app.table_labels(s.table_ids),
          'plates', (select coalesce(sum(l.plates), 0) from refill_lines l join refill_rounds r on r.id = l.round_id where r.session_id = s.id and r.status <> 'voided'))
          order by s.business_date, s.opened_at)
        from table_sessions s where s.branch_id = p_branch and s.business_date between p_from and p_to and s.package_id is not null
          and s.status = 'closed' and s.parent_session_id is null), '[]'));
  end if;
  raise exception 'BAD_INPUT: Unknown report.';
end $$;
