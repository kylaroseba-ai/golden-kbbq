-- SPLIT-1: one table, separate checks. The cashier moves items (and part of a quantity, e.g. 2 of 34 unli
-- guests) to a new check "B", "C"… Each check is paid on its own (cash / GCash / Senior-PWD details) and gets
-- its own receipt; stock, kitchen tickets and refills stay with the table. A check that isn't paid yet can be
-- merged back. Reports count the table once.
alter table table_sessions add column parent_session_id uuid references table_sessions;
alter table table_sessions add column check_label text;
create index on table_sessions (parent_session_id);

create or replace function public.split_session(p_client_uuid uuid, p_token uuid, p_session_id uuid, p_new_session_id uuid,
  p_label text, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare s table_sessions; root table_sessions; c table_sessions; v_actor uuid; x jsonb; ol order_lines; v_mv numeric; m menu_items;
  pr record; pr2 record; v_label text; r jsonb := app.idem_get(p_client_uuid);
begin
  if r is not null then return r; end if;
  select * into s from table_sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND: Table not found.'; end if;
  v_actor := app.require_role(p_token, s.branch_id, array['cashier','manager']);
  if s.status not in ('open','billing') then raise exception 'SESSION_CLOSED: This check is already paid.'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'BAD_INPUT: Pick what goes on the new check.'; end if;
  select * into root from table_sessions where id = coalesce(s.parent_session_id, s.id);
  v_label := coalesce(nullif(trim(coalesce(p_label, '')), ''),
    chr(65 + (select count(*)::int from table_sessions where parent_session_id = root.id) + 1));   -- B, C, …
  insert into table_sessions(id, branch_id, business_date, table_ids, package_id, opened_by, opened_at, status, sales_channel,
    parent_session_id, check_label, notes)
  values (p_new_session_id, s.branch_id, root.business_date, root.table_ids, null, v_actor, app.now(), 'billing', root.sales_channel,
    root.id, v_label, root.notes)
  returning * into c;
  for x in select * from jsonb_array_elements(p_lines) loop
    select * into ol from order_lines where id = (x->>'line_id')::uuid and session_id = s.id and status = 'active' for update;
    if not found then raise exception 'BAD_INPUT: An item is no longer on this check.'; end if;
    v_mv := coalesce((x->>'qty')::numeric, ol.qty);
    if v_mv <= 0 or v_mv > ol.qty then raise exception 'BAD_INPUT: Move between 1 and % of %.', ol.qty, (select name from menu_items where id = ol.menu_item_id); end if;
    select * into m from menu_items where id = ol.menu_item_id;
    if v_mv = ol.qty then
      update order_lines set session_id = c.id where id = ol.id;
    else
      pr := app.price_line(s.branch_id, ol.unit_price, ol.qty - v_mv, ol.discount_type_id, m.vat_exempt);
      pr2 := app.price_line(s.branch_id, ol.unit_price, v_mv, ol.discount_type_id, m.vat_exempt);
      update order_lines set qty = ol.qty - v_mv, gross_amount = pr.gross, discount_amount = pr.discount, net_amount = pr.net,
             vatable_sales = pr.vatable, vat_amount = pr.vat, vat_exempt_sales = pr.exempt where id = ol.id;
      insert into order_lines select * from jsonb_populate_record(null::order_lines, to_jsonb(ol) || jsonb_build_object(
        'id', gen_random_uuid(), 'session_id', c.id, 'qty', v_mv, 'gross_amount', pr2.gross, 'discount_amount', pr2.discount,
        'net_amount', pr2.net, 'vatable_sales', pr2.vatable, 'vat_amount', pr2.vat, 'vat_exempt_sales', pr2.exempt, 'client_uuid', null));
    end if;
    -- unli guests move with their package line
    if m.item_type = 'unli_package' and ol.discount_type_id is not null then
      update session_pax set pax_count = pax_count - v_mv::int where session_id = s.id and discount_type_id = ol.discount_type_id and pax_count > v_mv::int;
      if not found then delete from session_pax where session_id = s.id and discount_type_id = ol.discount_type_id; end if;
      insert into session_pax(branch_id, session_id, discount_type_id, menu_item_id, pax_count)
      values (s.branch_id, c.id, ol.discount_type_id, m.id, v_mv::int)
      on conflict (session_id, discount_type_id) do update set pax_count = session_pax.pax_count + excluded.pax_count;
    end if;
  end loop;
  return app.idem_put(p_client_uuid, s.branch_id, 'split_session', jsonb_build_object('id', c.id, 'label', v_label));
end $$;

-- An unpaid check goes back to the table's main check.
create or replace function public.merge_check(p_token uuid, p_check_id uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare c table_sessions; root table_sessions; v_actor uuid; p record;
begin
  select * into c from table_sessions where id = p_check_id for update;
  if not found or c.parent_session_id is null then raise exception 'NOT_FOUND: Not a separate check.'; end if;
  v_actor := app.require_role(p_token, c.branch_id, array['cashier','manager']);
  if c.status not in ('open','billing') then raise exception 'SESSION_CLOSED: This check is already paid.'; end if;
  select * into root from table_sessions where id = c.parent_session_id for update;
  if root.status not in ('open','billing') then raise exception 'SESSION_CLOSED: The main check is already paid — pay this one on its own.'; end if;
  update order_lines set session_id = root.id where session_id = c.id;
  for p in select * from session_pax where session_id = c.id loop
    insert into session_pax(branch_id, session_id, discount_type_id, menu_item_id, pax_count)
    values (p.branch_id, root.id, p.discount_type_id, p.menu_item_id, p.pax_count)
    on conflict (session_id, discount_type_id) do update set pax_count = session_pax.pax_count + excluded.pax_count;
  end loop;
  delete from session_pax where session_id = c.id;
  update table_sessions set status = 'voided', closed_at = app.now(), notes = coalesce(notes || ' · ', '') || 'Merged back into the main check' where id = c.id;
  return jsonb_build_object('ok', true, 'id', root.id);
end $$;

-- every check of a table, for the billing screen
create or replace function app.table_checks(p_root uuid) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'label', coalesce(s.check_label, 'A'), 'status', s.status,
           'total', (app.bill_totals(s.id)->>'total')::numeric, 'pax', (select coalesce(sum(pax_count), 0) from session_pax where session_id = s.id))
         order by s.parent_session_id nulls first, s.created_at), '[]')
    from table_sessions s where (s.id = p_root or s.parent_session_id = p_root) and s.status <> 'voided'
$$;
select app.patch_fn('app.session_json(table_sessions)',
  $old$    'table_label', app.table_labels(s.table_ids),$old$,
  $new$    'table_label', app.table_labels(s.table_ids) || coalesce(' · ' || s.check_label, ''),
    'checks', app.table_checks(coalesce(s.parent_session_id, s.id)),$new$);
select app.patch_fn('public.get_invoice(uuid,boolean)',
  $old$    'table_label', app.table_labels(s.table_ids),$old$,
  $new$    'table_label', app.table_labels(s.table_ids) || coalesce(' · ' || s.check_label, ''),$new$);

-- the floor shows the table's main check while any check is open
select app.patch_fn('public.get_floor(uuid)',
  $old$and t.id = any(s.table_ids) limit 1),$old$,
  $new$and t.id = any(s.table_ids) order by (s.parent_session_id is not null), s.opened_at limit 1),$new$);

-- paying one check doesn't free the table while another check is still open
select app.patch_fn('public.settle_bill(uuid,uuid,uuid,jsonb,jsonb,uuid,text)',
  $old$  update dining_tables set status = 'dirty' where id = any(s.table_ids);$old$,
  $new$  if not exists (select 1 from table_sessions o where o.id <> s.id and o.status in ('open','billing') and o.table_ids && s.table_ids) then
    update dining_tables set status = 'dirty' where id = any(s.table_ids);
  end if;$new$);

-- reports count a split table once
select app.patch_fn('app.report_sales_summary__impl(uuid,date,date)',
  $old$        'sessions', count(distinct s.id),$old$,
  $new$        'sessions', count(distinct coalesce(s.parent_session_id, s.id)),$new$);
