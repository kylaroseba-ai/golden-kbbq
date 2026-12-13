-- B5: the Waste Log lists every waste entry (from Live Stock, the Waste Log form or a table), newest first.
-- One table for all of them: waste_logs. Value (₱) only for people who may see costs.
create or replace function public.list_waste(p_branch uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v_costs boolean;
begin
  perform app.assert_branch(p_branch);
  v_costs := app.can_see_costs(p_branch);
  return coalesce((select jsonb_agg(x order by x->>'logged_at' desc) from (
    select jsonb_build_object('id', w.id, 'business_date', w.business_date, 'logged_at', coalesce(w.occurred_at, w.created_at),
      'item_id', i.id, 'name', i.name, 'base_unit', i.base_unit, 'count_unit', i.count_unit, 'count_unit_factor', i.count_unit_factor,
      'qty', w.qty, 'reason', w.reason, 'note', w.note,
      'batch_expiry', b.expiry_date, 'batch_received', b.received_at,
      'table_label', case when w.session_id is not null then (select app.table_labels(s.table_ids) from table_sessions s where s.id = w.session_id) end,
      'logged_by', p.full_name,
      'value', case when v_costs then round(w.qty * coalesce(w.unit_cost_at_time, 0), 2) end) x
    from waste_logs w join items i on i.id = w.item_id
    left join stock_batches b on b.id = w.batch_id
    left join profiles p on p.id = w.logged_by
    where w.branch_id = p_branch and w.business_date between p_from and p_to) q), '[]');
end $$;
