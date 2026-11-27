-- TEST only. Stock on hand = Taft's closing count on the last Excel inventory sheet, posted as today's opening balance.
-- (PROD gets a real opening count on go-live day.) Runs once: skipped if Taft already has opening balances.
do $do$
declare d jsonb := :DATA; v_branch uuid; x jsonb; v_item uuid; n int := 0;
begin
  select id into v_branch from branches where code = 'TAFT';
  if exists (select 1 from stock_movements where branch_id = v_branch and movement_type = 'opening_balance') then
    raise notice 'Taft already has opening stock — skipped'; return;
  end if;
  for x in select * from jsonb_array_elements(d->'lines') loop
    select id into v_item from items where branch_id = v_branch and name = x->>'name';
    if v_item is null then raise exception 'Item % not found — run taft_setup.sql first', x->>'name'; end if;
    perform app.add_stock(v_branch, v_item, 'opening_balance', (x->>'qty')::numeric, coalesce((x->>'cost')::numeric, 0),
      case when x->>'shelf' is not null then current_date + (x->>'shelf')::int end, 'opening', null, 'opening', null, null);
    n := n + 1;
  end loop;
  raise notice 'Opening stock posted for % items (count of %)', n, d->>'as_of';
end $do$;
