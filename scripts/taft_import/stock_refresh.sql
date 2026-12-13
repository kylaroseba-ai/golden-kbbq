-- TEST-DATA-1 (TEST only): set Taft's stock on hand to a count from the Excel inventory sheet.
-- For each counted item: the old batches are retired, the old balance is taken out and the counted
-- quantity goes back in as one fresh batch (new expiry date from today), both as 'opening_balance'
-- movements so the stock log shows a re-opening and nothing is deleted. Items not in the sheet are left alone.
-- Safe to re-run (e.g. with Sunday's count): it always lands on the sheet's numbers.
-- Run it only after checking `supabase/.temp/project-ref` is the TEST project (infeezvecfqpugwtljjd).
do $do$
declare d jsonb := :DATA; v_branch uuid; x jsonb; v_item uuid; v_on numeric; v_avg numeric; v_target numeric;
  n int := 0; n_zero int := 0; missing text[] := '{}';
begin
  select id into v_branch from branches where code = 'TAFT';
  if v_branch is null then raise exception 'Taft branch not found'; end if;
  for x in select * from jsonb_array_elements(d->'lines') loop
    select id into v_item from items where branch_id = v_branch and name = x->>'name';
    if v_item is null then missing := missing || (x->>'name'); continue; end if;   -- new in the sheet: add it via taft_setup.sql
    perform app.ensure_level(v_branch, v_item);
    select qty_on_hand, avg_unit_cost into v_on, v_avg from item_stock_levels where item_id = v_item for update;
    v_target := (x->>'qty')::numeric;
    -- retire every old batch (expired ones included)
    update stock_batches set qty_remaining = 0 where item_id = v_item and qty_remaining > 0;
    -- take the old balance out (it may be negative after a month of testing)
    if v_on <> 0 then
      perform app.write_movement(v_branch, v_item, 'opening_balance', -v_on, v_avg, null, 'stock_refresh', null, null, app.now());
      update item_stock_levels set qty_on_hand = 0, low_armed = true, out_armed = true where item_id = v_item;
    end if;
    -- put the counted quantity back as one fresh batch
    if v_target > 0 then
      perform app.add_stock(v_branch, v_item, 'opening_balance', v_target, coalesce((x->>'cost')::numeric, v_avg),
        case when x->>'shelf' is not null then app.business_date(v_branch) + (x->>'shelf')::int end,
        'opening', null, 'stock_refresh', null, null);
    else
      perform app.check_alerts(v_branch, v_item);
      n_zero := n_zero + 1;
    end if;
    n := n + 1;
  end loop;
  raise notice 'Stock refreshed for % items (% at zero) from sheet % (% column)', n, n_zero, d->>'sheet', d->>'column';
  if cardinality(missing) > 0 then raise notice 'Not in the system yet (skipped): %', array_to_string(missing, ', '); end if;
  create temp table if not exists _stock_refresh_missing(name text) on commit drop;
  insert into _stock_refresh_missing select unnest(missing);
end $do$;
