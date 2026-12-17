-- TAKEOUT-2: a take-out no longer gets the ₱15 container automatically. The container stays on the menu for staff
-- to add (e.g. a dine-in set customer taking leftovers home).
select app.patch_fn('public.open_takeout(uuid,uuid,uuid,uuid,text)',
  $o$  select id into v_cont from menu_items where branch_id = p_branch and is_active and item_type = 'fee' and name ilike 'take-out container' limit 1;
  if v_cont is not null then perform app.add_order_line(s, v_cont, 1, null, v_actor, app.now(), null, null, null); end if;
$o$, '');

-- BDAY-FLEX-1: the birthday promo rules (celebrants per table, full-paying adults) no longer block opening a table.
-- A table outside the promo opens and the exception is saved on the table, with the reason staff give.
alter table table_sessions add column promo_exception jsonb;

create or replace function app.check_pax_rules(p_branch uuid, p_session uuid, p_override uuid) returns void
language plpgsql as $$
declare r record; v_full int; v_msgs text[] := '{}';
begin
  select coalesce(sum(p.pax_count), 0) into v_full from session_pax p join discount_types d on d.id = p.discount_type_id
   where p.session_id = p_session and d.kind = 'none';
  for r in select d.name, d.min_full_paying, d.max_per_session, sum(p.pax_count) pax_count from session_pax p
             join discount_types d on d.id = p.discount_type_id where p.session_id = p_session
            group by d.id, d.name, d.min_full_paying, d.max_per_session loop
    if r.max_per_session is not null and r.pax_count > r.max_per_session then
      v_msgs := v_msgs || format('Promo allows %s %s per table (this table has %s)', r.max_per_session, r.name, r.pax_count);
    end if;
    if r.min_full_paying is not null and v_full < r.min_full_paying then
      v_msgs := v_msgs || format('%s needs %s full-paying adults (this table has %s)', r.name, r.min_full_paying, v_full);
    end if;
  end loop;
  if cardinality(v_msgs) > 0 then
    update table_sessions set promo_exception = jsonb_build_object('rules', to_jsonb(v_msgs), 'at', app.now(), 'override_by', p_override)
     where id = p_session;
  end if;
end $$;

create or replace function public.note_promo_exception(p_token uuid, p_session_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare s table_sessions; v_actor uuid;
begin
  select * into s from table_sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND: Table not found.'; end if;
  v_actor := app.require_role(p_token, s.branch_id, array['server','cashier','manager']);
  if nullif(trim(coalesce(p_reason, '')), '') is null then raise exception 'BAD_INPUT: Give a short reason.'; end if;
  update table_sessions set promo_exception = coalesce(promo_exception, jsonb_build_object('rules', '[]'::jsonb, 'at', app.now()))
         || jsonb_build_object('reason', trim(p_reason), 'by', v_actor)
   where id = s.id;
  return jsonb_build_object('ok', true);
end $$;
