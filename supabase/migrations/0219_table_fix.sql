-- TABLE-FIX-1 (Kyla, Dec 16): fix a table opened by mistake from the app.
-- Cancel table: nothing ordered yet → staff cancel with a reason; once something is ordered or sent to the kitchen →
--   manager PIN; ordered items come off the bill and their stock goes back. Not once the bill is paid.
-- Move table: an open bill (orders, tickets, timer) moves to another free table. Logged (audit) either way.
create or replace function public.cancel_session(p_client_uuid uuid, p_token uuid, p_session_id uuid, p_reason text, p_override uuid default null)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare s table_sessions; v_actor uuid; v_mgr uuid; v_used boolean; ol order_lines; rl refill_lines; r jsonb := app.idem_get(p_client_uuid);
begin
  if r is not null then return r; end if;
  select * into s from table_sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND: Table not found.'; end if;
  v_actor := app.require_role(p_token, s.branch_id, array['server','cashier','manager']);
  if s.status not in ('open','billing') then raise exception 'SESSION_CLOSED: This table is already %.', s.status; end if;
  if exists (select 1 from bills b join payments p on p.bill_id = b.id where b.session_id = s.id) then
    raise exception 'BAD_STATE: This bill has a payment. Void the receipt instead.';
  end if;
  if exists (select 1 from table_sessions c where c.parent_session_id = s.id and c.status in ('open','billing')) then
    raise exception 'BAD_STATE: Merge the split checks back first.';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED: Write why the table is cancelled.'; end if;
  v_used := exists (select 1 from refill_rounds where session_id = s.id and status <> 'voided')
         or exists (select 1 from order_lines o where o.session_id = s.id and o.status = 'active' and o.menu_item_id is distinct from s.package_id)
         or exists (select 1 from kitchen_ticket_lines kl join kitchen_tickets kt on kt.id = kl.ticket_id where kt.session_id = s.id and kl.served_at is not null);
  if v_used then
    v_mgr := app.override_by(p_token, p_override, s.branch_id);
    if v_mgr is null then raise exception 'NEEDS_MANAGER: This table already has orders. A manager PIN cancels it.'; end if;
  end if;
  perform set_config('app.actor', v_actor::text, true);
  for ol in select * from order_lines where session_id = s.id and status = 'active' loop
    perform app.reverse_movements('order_lines', ol.id, v_actor);
    update order_lines set status = 'voided', voided_by = coalesce(v_mgr, v_actor), voided_at = app.now(),
           void_reason = 'Table cancelled: ' || trim(p_reason) where id = ol.id;
  end loop;
  for rl in select l.* from refill_lines l join refill_rounds rr on rr.id = l.round_id where rr.session_id = s.id and rr.status <> 'voided' loop
    perform app.reverse_movements('refill_lines', rl.id, v_actor);
  end loop;
  update refill_rounds set status = 'voided' where session_id = s.id and status <> 'voided';
  update kitchen_ticket_lines kl set voided = true, skipped_reason = 'Table cancelled'
    from kitchen_tickets kt where kt.id = kl.ticket_id and kt.session_id = s.id and kl.served_at is null and not kl.voided;
  update table_sessions set status = 'voided', closed_at = app.now(),
         notes = trim(coalesce(notes, '') || ' Cancelled: ' || trim(p_reason)) where id = s.id;
  update dining_tables t set status = 'free' where t.id = any(s.table_ids)
     and not exists (select 1 from table_sessions x where t.id = any(x.table_ids) and x.status in ('open','billing'));
  return app.idem_put(p_client_uuid, s.branch_id, 'cancel_session', jsonb_build_object('ok', true, 'needed_manager', v_used));
end $$;

create or replace function public.move_session(p_token uuid, p_session_id uuid, p_to_table uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare s table_sessions; v_actor uuid; t dining_tables; v_old uuid[];
begin
  select * into s from table_sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND: Table not found.'; end if;
  v_actor := app.require_role(p_token, s.branch_id, array['server','cashier','manager']);
  if s.status not in ('open','billing') then raise exception 'SESSION_CLOSED: This table is already %.', s.status; end if;
  if s.parent_session_id is not null then raise exception 'BAD_INPUT: Move the main check, not a split check.'; end if;
  if cardinality(s.table_ids) <> 1 then raise exception 'BAD_INPUT: Merged tables can''t be moved; ask a manager.'; end if;
  perform 1 from dining_tables where id = any(s.table_ids || p_to_table) order by id for update;
  select * into t from dining_tables where id = p_to_table and branch_id = s.branch_id and is_active and not is_takeout;
  if not found then raise exception 'BAD_INPUT: Pick a table of this branch.'; end if;
  if p_to_table = any(s.table_ids) then raise exception 'BAD_INPUT: That is already this table.'; end if;
  if exists (select 1 from table_sessions x where p_to_table = any(x.table_ids) and x.status in ('open','billing')) then
    raise exception 'TABLE_BUSY: Table % already has an open bill.', t.label;
  end if;
  perform set_config('app.actor', v_actor::text, true);
  v_old := s.table_ids;
  update table_sessions set table_ids = array[p_to_table],
         notes = trim(coalesce(notes, '') || ' Moved from T' || (select label from dining_tables where id = v_old[1]) || ' to T' || t.label || '.')
   where id = s.id;
  update table_sessions set table_ids = array[p_to_table] where parent_session_id = s.id and status in ('open','billing');
  update dining_tables set status = (select status from dining_tables where id = v_old[1]) where id = p_to_table;
  update dining_tables set status = 'free' where id = v_old[1];
  return jsonb_build_object('ok', true, 'table', t.label);
end $$;
