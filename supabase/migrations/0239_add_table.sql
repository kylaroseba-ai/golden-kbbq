-- ADD-TABLE-1 (Kyla, Dec 18): late guests — join a free table to an open check, or take a table off it again.
-- The check, its orders, refills and timer stay as they are; a removed table goes to "to clean" (dirty).
create or replace function public.add_session_table(p_token uuid, p_session_id uuid, p_table_id uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare s table_sessions; v_actor uuid; t dining_tables;
begin
  select * into s from table_sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND: Table not found.'; end if;
  v_actor := app.require_role(p_token, s.branch_id, array['server','cashier','manager']);
  if s.status not in ('open','billing') then raise exception 'SESSION_CLOSED: This table is already %.', s.status; end if;
  if s.parent_session_id is not null then raise exception 'BAD_INPUT: Add tables to the main check, not a split check.'; end if;
  if s.sales_channel = 'take_out' then raise exception 'BAD_INPUT: Take-out orders have no table.'; end if;
  select * into t from dining_tables where id = p_table_id and branch_id = s.branch_id and is_active and not is_takeout for update;
  if not found then raise exception 'BAD_INPUT: Pick a table of this branch.'; end if;
  if p_table_id = any(s.table_ids) then raise exception 'BAD_INPUT: Table % is already on this check.', t.label; end if;
  if exists (select 1 from table_sessions x where p_table_id = any(x.table_ids) and x.status in ('open','billing')) then
    raise exception 'TABLE_BUSY: Table % already has an open bill.', t.label;
  end if;
  perform set_config('app.actor', v_actor::text, true);
  update table_sessions set table_ids = table_ids || p_table_id,
         notes = trim(coalesce(notes, '') || ' Added T' || t.label || '.')
   where id = s.id;
  update table_sessions set table_ids = table_ids || p_table_id where parent_session_id = s.id and status in ('open','billing');
  update dining_tables set status = coalesce((select status from dining_tables where id = s.table_ids[1]), 'seated') where id = p_table_id;
  return jsonb_build_object('ok', true, 'table', t.label, 'tables', app.table_labels(s.table_ids || p_table_id));
end $$;

create or replace function public.remove_session_table(p_token uuid, p_session_id uuid, p_table_id uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare s table_sessions; v_actor uuid; v_label text;
begin
  select * into s from table_sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND: Table not found.'; end if;
  v_actor := app.require_role(p_token, s.branch_id, array['server','cashier','manager']);
  if s.status not in ('open','billing') then raise exception 'SESSION_CLOSED: This table is already %.', s.status; end if;
  if s.parent_session_id is not null then raise exception 'BAD_INPUT: Change tables on the main check, not a split check.'; end if;
  if not (p_table_id = any(s.table_ids)) then raise exception 'BAD_INPUT: That table is not on this check.'; end if;
  if cardinality(s.table_ids) < 2 then raise exception 'BAD_INPUT: A check needs at least one table — use Move or Cancel instead.'; end if;
  select label into v_label from dining_tables where id = p_table_id;
  perform set_config('app.actor', v_actor::text, true);
  update table_sessions set table_ids = array_remove(table_ids, p_table_id),
         notes = trim(coalesce(notes, '') || ' Removed T' || v_label || '.')
   where id = s.id;
  update table_sessions set table_ids = array_remove(table_ids, p_table_id) where parent_session_id = s.id and status in ('open','billing');
  update dining_tables set status = 'dirty' where id = p_table_id;
  return jsonb_build_object('ok', true, 'table', v_label, 'tables', app.table_labels(array_remove(s.table_ids, p_table_id)));
end $$;
