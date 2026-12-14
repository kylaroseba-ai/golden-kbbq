-- Dec 14 (Kyla, approved):
-- RENAME-1     "Woo Samgyupsal (beef)" is "Plain Beef" at Taft.
-- DISC-SWAP-1  at bill-out the cashier moves guests between guest types (Regular → Senior/PWD and back): the package
--              lines are re-priced; same guests, so no kitchen ticket and no stock change; no manager PIN (logged).
-- RETURN-1     dispatch marks first-serving or refill portions as returned: their grams go back into stock.

-- RENAME-1
update items set name = 'Plain Beef' where name = 'Woo Samgyupsal (beef)' and branch_id in (select id from branches where name ilike '%taft%');

-- DISC-SWAP-1
create or replace function app.reprice_package(s table_sessions, p_type uuid, p_count int, p_actor uuid, p_override uuid, p_reason text)
returns void language plpgsql as $$
declare v_first timestamptz; v_ovr uuid; ol order_lines;
begin
  select min(occurred_at), max(override_by::text)::uuid into v_first, v_ovr from order_lines
   where session_id = s.id and menu_item_id = s.package_id and discount_type_id is not distinct from p_type and status = 'active';
  for ol in select * from order_lines where session_id = s.id and menu_item_id = s.package_id
              and discount_type_id is not distinct from p_type and status = 'active' loop
    perform app.reverse_movements('order_lines', ol.id, p_actor);
    update order_lines set status = 'voided', voided_by = p_actor, voided_at = app.now(), void_reason = p_reason where id = ol.id;
  end loop;
  if p_count > 0 then
    perform app.add_order_line(s, s.package_id, p_count, p_type, p_actor, coalesce(v_first, app.now()), coalesce(p_override, v_ovr), null, null);
  end if;
end $$;

create or replace function public.swap_guest_type(p_client_uuid uuid, p_token uuid, p_session_id uuid, p_from uuid, p_to uuid,
  p_count int, p_override uuid default null) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare s table_sessions; v_actor uuid; v_mgr uuid; v_from int; v_to int; v_reason text; d_to discount_types; r jsonb := app.idem_get(p_client_uuid);
begin
  if r is not null then return r; end if;
  select * into s from table_sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND: Table not found.'; end if;
  v_actor := app.require_role(p_token, s.branch_id, array['cashier','manager']);
  if s.status not in ('open','billing') then raise exception 'SESSION_CLOSED: This bill is already settled.'; end if;
  if s.package_id is null then raise exception 'BAD_INPUT: Only unlimited tables have guest types.'; end if;
  if p_count is null or p_count < 1 or p_from = p_to then raise exception 'BAD_INPUT: Pick how many guests to move.'; end if;
  select * into d_to from discount_types where id = p_to and branch_id = s.branch_id and is_active and group_min_pax is null;
  if not found or not exists (select 1 from discount_types where id = p_from and branch_id = s.branch_id) then raise exception 'BAD_INPUT: Unknown guest type.'; end if;
  if exists (select 1 from order_lines ol join discount_types d on d.id = ol.discount_type_id
              where ol.session_id = s.id and ol.status = 'active' and d.group_min_pax is not null) then
    raise exception 'BAD_STATE: Remove the group discount first, then change guest types.';
  end if;
  select coalesce(sum(pax_count), 0) into v_from from session_pax where session_id = s.id and discount_type_id = p_from;
  select coalesce(sum(pax_count), 0) into v_to from session_pax where session_id = s.id and discount_type_id = p_to;
  if v_from < p_count then raise exception 'BAD_INPUT: Only % guest(s) of that type.', v_from; end if;
  if d_to.requires_manager_pin then
    v_mgr := app.require_override(p_override, s.branch_id);
    if v_mgr is null then raise exception 'NEEDS_MANAGER: % needs a manager PIN.', d_to.name; end if;
  end if;
  v_reason := 'Guest type at bill-out: ' || p_count || ' moved';
  if v_from = p_count then delete from session_pax where session_id = s.id and discount_type_id = p_from;
  else update session_pax set pax_count = v_from - p_count where session_id = s.id and discount_type_id = p_from; end if;
  if v_to = 0 then insert into session_pax(branch_id, session_id, discount_type_id, menu_item_id, pax_count) values (s.branch_id, s.id, p_to, s.package_id, p_count);
  else update session_pax set pax_count = v_to + p_count where session_id = s.id and discount_type_id = p_to; end if;
  perform app.reprice_package(s, p_from, v_from - p_count, v_actor, null, v_reason);
  perform app.reprice_package(s, p_to, v_to + p_count, v_actor, v_mgr, v_reason);
  insert into pax_changes(branch_id, session_id, discount_type_id, from_count, to_count, reason, changed_by, override_by)
  values (s.branch_id, s.id, p_from, v_from, v_from - p_count, v_reason, v_actor, v_mgr),
         (s.branch_id, s.id, p_to, v_to, v_to + p_count, v_reason, v_actor, v_mgr);
  return app.idem_put(p_client_uuid, s.branch_id, 'swap_guest_type', jsonb_build_object('ok', true));
end $$;

-- RETURN-1
alter table kitchen_ticket_lines add column returned_qty numeric(14,3) not null default 0;
create or replace function public.return_ticket_line(p_token uuid, p_line_id uuid, p_count numeric)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare l kitchen_ticket_lines; t kitchen_tickets; s table_sessions; v_actor uuid; v_grams numeric; v_back numeric; v_cost numeric;
begin
  select * into l from kitchen_ticket_lines where id = p_line_id for update;
  if not found then raise exception 'NOT_FOUND: Line not found.'; end if;
  select * into t from kitchen_tickets where id = l.ticket_id;
  v_actor := app.require_role(p_token, t.branch_id, array['kitchen','dispatch','server','manager']);
  select * into s from table_sessions where id = t.session_id;
  if s.status not in ('open','billing') then raise exception 'SESSION_CLOSED: This table is already paid.'; end if;
  if l.voided or l.item_id is null then raise exception 'BAD_STATE: This line can''t be returned.'; end if;
  if p_count is null or p_count <= 0 or l.returned_qty + p_count > l.qty then
    raise exception 'BAD_INPUT: At most % can be returned.', l.qty - l.returned_qty;
  end if;
  if l.ref_table = 'refill_lines' then
    select grams_per_plate_at_time into v_grams from refill_lines where id = l.ref_id;
  elsif l.ref_table = 'table_sessions' then
    select pr.qty into v_grams from portion_rules pr where pr.menu_item_id = s.package_id and pr.item_id = l.item_id
       and pr.basis = case when l.label like '% each' then 'per_person' else 'per_table' end limit 1;
  end if;
  if v_grams is null then raise exception 'BAD_STATE: This line can''t be returned.'; end if;
  v_back := round(v_grams * p_count, 3);
  select coalesce(avg_unit_cost, 0) into v_cost from item_stock_levels where item_id = l.item_id;
  perform app.write_movement(t.branch_id, l.item_id, 'void_reversal', v_back, coalesce(v_cost, 0), null, 'kitchen_ticket_lines', l.id, v_actor, app.now());
  update item_stock_levels set qty_on_hand = qty_on_hand + v_back, last_movement_at = app.now() where item_id = l.item_id;
  perform app.check_alerts(t.branch_id, l.item_id);
  update kitchen_ticket_lines set returned_qty = returned_qty + p_count where id = l.id;
  return jsonb_build_object('ok', true, 'grams', v_back);
end $$;

-- the station screens show what was returned
select app.patch_fn('public.get_kitchen_queue(uuid)',
  $old$'skipped_reason', l.skipped_reason,$old$,
  $new$'skipped_reason', l.skipped_reason, 'returned_qty', l.returned_qty, 'returnable', l.item_id is not null and l.ref_table in ('refill_lines','table_sessions'),$new$);
