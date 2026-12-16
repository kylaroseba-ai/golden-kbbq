-- SETPAX-1 (Kyla, Dec 16): a lunch / sets table has no headcount at opening; its guests are the sets ordered
-- (one set = one guest, by the set's discount type). Kept up to date as sets are ordered, voided or re-priced.
create or replace function app.sync_set_pax(p_session uuid) returns void
language plpgsql security definer set search_path = public, app as $$
declare s table_sessions; v_regular uuid;
begin
  select * into s from table_sessions where id = p_session;
  if not found or s.package_id is not null then return; end if;
  select id into v_regular from discount_types where branch_id = s.branch_id and kind = 'none' order by sort_order limit 1;
  delete from session_pax where session_id = s.id;
  insert into session_pax(branch_id, session_id, discount_type_id, menu_item_id, pax_count)
  select s.branch_id, s.id, coalesce(o.discount_type_id, v_regular), null, sum(o.qty)::int
    from order_lines o join menu_items m on m.id = o.menu_item_id
   where o.session_id = s.id and o.status = 'active' and m.item_type = 'set_meal' and coalesce(o.discount_type_id, v_regular) is not null
   group by coalesce(o.discount_type_id, v_regular)
  having sum(o.qty) >= 1;
end $$;

create or replace function app.order_lines_set_pax() returns trigger
language plpgsql security definer set search_path = public, app as $$
begin
  perform app.sync_set_pax(coalesce(new.session_id, old.session_id));
  return null;
end $$;
create trigger order_lines_set_pax after insert or update of status, qty, discount_type_id on order_lines
  for each row execute function app.order_lines_set_pax();

-- tables already open without a package
select app.sync_set_pax(id) from table_sessions where package_id is null and status in ('open', 'billing');
