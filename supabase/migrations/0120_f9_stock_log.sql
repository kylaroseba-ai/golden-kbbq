-- F9: the stock log — every change to stock (delivery, first serving, sale, refill, prep, waste, count, opening…)
-- with what caused it. Kitchen, managers, owner and admin only; peso value only for people who may see costs.
create or replace function public.list_stock_movements(p_branch uuid, p_from date, p_to date, p_item_id uuid default null,
  p_type text default null, p_limit int default 500) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v_costs boolean;
begin
  perform app.assert_branch(p_branch);
  if not app.can_see_stock(p_branch) then raise exception 'FORBIDDEN: The stock log is for kitchen and managers.'; end if;
  v_costs := app.can_see_costs(p_branch);
  return coalesce((select jsonb_agg(x order by (x->>'occurred_at') desc, (x->>'id')::bigint desc) from (
    select jsonb_build_object('id', m.id, 'occurred_at', m.occurred_at, 'business_date', m.business_date,
      'item_id', i.id, 'name', i.name, 'base_unit', i.base_unit, 'count_unit', i.count_unit, 'count_unit_factor', i.count_unit_factor,
      'qty_delta', m.qty_delta, 'type', k.kind, 'type_label', k.label, 'reference', r.txt, 'by', p.full_name,
      'value', case when v_costs then round(m.qty_delta * m.unit_cost, 2) end) x
    from stock_movements m
    join items i on i.id = m.item_id
    left join profiles p on p.id = m.created_by
    left join order_lines ol on m.ref_table = 'order_lines' and ol.id = m.ref_id
    left join menu_items mi on mi.id = ol.menu_item_id
    cross join lateral (select case
        when m.movement_type = 'sale' and mi.item_type = 'unli_package' then 'first_serving'
        else m.movement_type end as kind) k0
    cross join lateral (select k0.kind, case k0.kind
        when 'first_serving' then 'First serving' when 'sale' then 'Sale' when 'refill' then 'Refill'
        when 'delivery_in' then 'Delivery' when 'production_in' then 'Prep (made)' when 'production_out' then 'Prep (used)'
        when 'waste' then 'Waste' when 'count_adjustment' then 'Count adjustment' when 'manual_adjustment' then 'Manual adjustment'
        when 'void_reversal' then 'Void (returned)' when 'opening_balance' then 'Opening stock' when 'usage_import' then 'Usage import'
        else k0.kind end as label) k
    cross join lateral (select case m.ref_table
        when 'order_lines' then (select 'Table ' || app.table_labels(s.table_ids) from table_sessions s where s.id = ol.session_id)
          || coalesce(' · ' || mi.name, '')
        when 'refill_lines' then (select 'Table ' || app.table_labels(s.table_ids) || ' · round ' || rr.round_no
            from refill_lines rl join refill_rounds rr on rr.id = rl.round_id join table_sessions s on s.id = rr.session_id where rl.id = m.ref_id)
        when 'deliveries' then (select 'From ' || coalesce(sp.name, 'supplier') || coalesce(' · ref ' || d.reference_no, '')
            from deliveries d left join suppliers sp on sp.id = d.supplier_id where d.id = m.ref_id)
        when 'production_runs' then (select 'Prep · ' || oi.name from production_runs r join prep_recipes pr on pr.id = r.recipe_id
            join items oi on oi.id = pr.output_item_id where r.id = m.ref_id)
        when 'waste_logs' then (select initcap(replace(w.reason, '_', ' ')) || coalesce(' · table ' ||
              (select app.table_labels(s.table_ids) from table_sessions s where s.id = w.session_id), '')
            from waste_logs w where w.id = m.ref_id)
        when 'stock_counts' then (select initcap(c.count_type) || ' count' from stock_counts c where c.id = m.ref_id)
        else null end as txt) r
    where m.branch_id = p_branch and m.business_date between p_from and p_to
      and (p_item_id is null or m.item_id = p_item_id) and (p_type is null or k.kind = p_type)
    order by m.occurred_at desc, m.id desc
    limit least(greatest(coalesce(p_limit, 500), 1), 2000)) q), '[]');
end $$;
