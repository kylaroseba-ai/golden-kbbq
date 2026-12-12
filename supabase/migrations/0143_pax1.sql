-- PAX-1: change a table's guest count after it was opened (a guest arrives late or leaves).
-- Any server/cashier/manager can do it with their own PIN and a reason; once the bill is printed
-- (table in billing) a manager PIN is needed. Every change is logged in pax_changes.
-- Unli tables: the package charge for that guest type is adjusted, the first-serving stock follows,
-- and added guests get a "first serving" ticket for the kitchen and dispatch.

create table pax_changes (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references branches,
  session_id uuid not null references table_sessions,
  discount_type_id uuid not null references discount_types,
  from_count integer not null,
  to_count integer not null,
  reason text not null,
  changed_by uuid references profiles,
  override_by uuid references profiles,
  created_at timestamptz not null default app.now()
);
create index on pax_changes (branch_id, created_at);
alter table pax_changes enable row level security;
create policy branch_read on pax_changes for select using (branch_id in (select app.my_branches()));
create trigger audit_pax_changes after insert or update or delete on pax_changes for each row execute function app.audit_trigger();

create or replace function public.change_pax(p_client_uuid uuid, p_token uuid, p_session_id uuid, p_discount_type_id uuid,
  p_pax_count int, p_reason text, p_override uuid default null) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare s table_sessions; v_actor uuid; v_mgr uuid; v_old int; v_total int; v_delta int; v_now timestamptz := app.now();
  v_first timestamptz; v_ovr_was uuid; ol order_lines; v_ticket uuid; m menu_items; r jsonb := app.idem_get(p_client_uuid);
begin
  if r is not null then return r; end if;
  select * into s from table_sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND: Table not found.'; end if;
  v_actor := app.require_role(p_token, s.branch_id, array['server','cashier','manager']);
  if s.status not in ('open','billing') then raise exception 'SESSION_CLOSED: This bill is already settled.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED: Give a reason.'; end if;
  if p_pax_count is null or p_pax_count < 0 then raise exception 'BAD_INPUT: Guest count can''t be negative.'; end if;
  if not exists (select 1 from discount_types where id = p_discount_type_id and branch_id = s.branch_id) then
    raise exception 'BAD_INPUT: Unknown guest type.';
  end if;
  select coalesce(sum(pax_count), 0) into v_old from session_pax where session_id = s.id and discount_type_id = p_discount_type_id;
  if p_pax_count = v_old then raise exception 'BAD_INPUT: That is already the guest count.'; end if;
  select coalesce(sum(pax_count), 0) - v_old + p_pax_count into v_total from session_pax where session_id = s.id;
  if v_total < 1 then raise exception 'BAD_INPUT: A table needs at least 1 guest.'; end if;
  if s.status = 'billing' then
    v_mgr := app.override_by(p_token, p_override, s.branch_id);
    if v_mgr is null then raise exception 'NEEDS_MANAGER: The bill is already printed — manager PIN needed.'; end if;
  elsif p_override is not null then
    v_mgr := app.require_override(p_override, s.branch_id);
  end if;
  v_delta := p_pax_count - v_old;

  if p_pax_count = 0 then delete from session_pax where session_id = s.id and discount_type_id = p_discount_type_id;
  elsif v_old = 0 then insert into session_pax(branch_id, session_id, discount_type_id, menu_item_id, pax_count)
                       values (s.branch_id, s.id, p_discount_type_id, s.package_id, p_pax_count);
  else update session_pax set pax_count = p_pax_count where session_id = s.id and discount_type_id = p_discount_type_id; end if;

  if s.package_id is not null then
    if v_delta > 0 then
      -- more guests: charge them and send their first serving
      perform app.add_order_line(s, s.package_id, v_delta, p_discount_type_id, v_actor, v_now, v_mgr, null, null);
      select * into m from menu_items where id = s.package_id;
      v_ticket := gen_random_uuid();
      insert into kitchen_tickets(id, branch_id, session_id, source, source_id, title, created_by, created_at)
      values (v_ticket, s.branch_id, s.id, 'table_open', s.id, '+' || v_delta || ' guest' || case when v_delta > 1 then 's' else '' end || ' · ' || m.name, v_actor, v_now);
      insert into kitchen_ticket_lines(branch_id, ticket_id, label, qty, item_id, is_meat, ref_table, ref_id, station)
      select s.branch_id, v_ticket,
             case when i.id is null then pr.label || ' each'
                  else i.name || ' ' || to_char(pr.qty, 'FM999990.###') || case i.base_unit when 'g' then ' g' when 'ml' then ' ml' else ' pc' end || ' each' end,
             case when i.id is null then v_delta * pr.qty else v_delta end,
             i.id, coalesce(i.is_meat, false), 'table_sessions', s.id, coalesce(i.station, pr.station)
        from portion_rules pr left join items i on i.id = pr.item_id
       where pr.menu_item_id = s.package_id and pr.basis = 'per_person'
       order by coalesce(i.is_meat, false) desc, i.sort_order, coalesce(i.name, pr.label);
      if not found then delete from kitchen_tickets where id = v_ticket; end if;
    else
      -- fewer guests: the package lines of this type are replaced by one line for the remaining guests,
      -- dated and approved like the original (stock for the removed guests goes back)
      select min(occurred_at), max(override_by::text)::uuid into v_first, v_ovr_was from order_lines
       where session_id = s.id and menu_item_id = s.package_id and discount_type_id = p_discount_type_id and status = 'active';
      for ol in select * from order_lines where session_id = s.id and menu_item_id = s.package_id
                  and discount_type_id = p_discount_type_id and status = 'active' loop
        perform app.reverse_movements('order_lines', ol.id, v_actor);
        update order_lines set status = 'voided', voided_by = coalesce(v_mgr, v_actor), voided_at = v_now,
               void_reason = 'Guest count ' || v_old || ' → ' || p_pax_count || ': ' || p_reason where id = ol.id;
      end loop;
      if p_pax_count > 0 then
        perform app.add_order_line(s, s.package_id, p_pax_count, p_discount_type_id, v_actor, coalesce(v_first, v_now), coalesce(v_ovr_was, v_mgr), null, null);
      end if;
    end if;
  end if;

  insert into pax_changes(branch_id, session_id, discount_type_id, from_count, to_count, reason, changed_by, override_by)
  values (s.branch_id, s.id, p_discount_type_id, v_old, p_pax_count, p_reason, v_actor, v_mgr);
  return app.idem_put(p_client_uuid, s.branch_id, 'change_pax', jsonb_build_object('pax_total', v_total, 'from', v_old, 'to', p_pax_count));
end $$;
