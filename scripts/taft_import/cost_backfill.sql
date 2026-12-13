-- COST-1 (TEST only): items whose stock has no cost get the starting price from JD's costing workbook
-- (or their recipe's cost). Only zero costs are filled; a cost that deliveries already set is left alone.
do $do$
declare d jsonb := :DATA; v_branch uuid; n_levels int; n_batches int;
begin
  if (select count(*) from branches where code = 'TAFT') <> 1 then raise exception 'Taft branch not found'; end if;
  select id into v_branch from branches where code = 'TAFT';
  with c as (select i.id, (e->>'cost')::numeric cost from jsonb_array_elements(d->'lines') e join items i on i.branch_id = v_branch and i.name = e->>'name')
  update item_stock_levels l set avg_unit_cost = c.cost from c where l.item_id = c.id and coalesce(l.avg_unit_cost, 0) = 0;
  get diagnostics n_levels = row_count;
  with c as (select i.id, (e->>'cost')::numeric cost from jsonb_array_elements(d->'lines') e join items i on i.branch_id = v_branch and i.name = e->>'name')
  update stock_batches b set unit_cost = c.cost from c where b.item_id = c.id and coalesce(b.unit_cost, 0) = 0 and b.qty_remaining > 0;
  get diagnostics n_batches = row_count;
  raise notice 'Cost backfill: % items, % open batches', n_levels, n_batches;
end $do$;
