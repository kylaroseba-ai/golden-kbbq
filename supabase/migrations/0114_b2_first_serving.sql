-- B2: opening an unlimited table sends a "New table" ticket to Kitchen/Dispatch and deducts the first serving.
--  • First serving = the package's portion rules (admin-editable: item, grams, per person or per table).
--    The deduction already runs through add_order_line when the package line is posted; this adds the setup API.
--  • The ticket lists the first-serving items. With no rules set yet it still arrives, as "Prepare first serving".
--  • Ticket target: setting kitchen_ticket_target_min (default 10). Served time is kept in kitchen_tickets.served_at.
--  • The first serving does not count as refill Round 1 (it doesn't block Round 1 being sent).

alter table kitchen_tickets drop constraint kitchen_tickets_source_check;
alter table kitchen_tickets add constraint kitchen_tickets_source_check check (source in ('order','refill_round','table_open'));

update branches set settings = settings || '{"kitchen_ticket_target_min": 10}'::jsonb where not (settings ? 'kitchen_ticket_target_min');

select app.patch_fn('public.open_session(uuid,uuid,uuid,uuid,uuid[],uuid,jsonb,uuid,timestamptz,uuid)',
  'v_any_discount_ovr boolean := false;', 'v_any_discount_ovr boolean := false; v_pax int;');
select app.patch_fn('public.open_session(uuid,uuid,uuid,uuid,uuid[],uuid,jsonb,uuid,timestamptz,uuid)',
  '  update dining_tables set status = ''seated'' where id = any(p_table_ids) and branch_id = p_branch;',
  '  if p_package_id is not null then
    v_pax := (select coalesce(sum((x2->>''pax_count'')::int), 0) from jsonb_array_elements(coalesce(p_pax, ''[]'')) x2);
    v_ticket := gen_random_uuid();
    insert into kitchen_tickets(id, branch_id, session_id, source, source_id, title, created_by, created_at)
    values (v_ticket, p_branch, s.id, ''table_open'', s.id, ''New table · '' || v_pax || '' pax · '' || m.name, v_actor, v_at);
    insert into kitchen_ticket_lines(branch_id, ticket_id, label, qty, item_id, is_meat, ref_table, ref_id, station)
    select p_branch, v_ticket,
           i.name || '' '' || to_char(pr.qty, ''FM999990.###'') || case i.base_unit when ''g'' then '' g'' when ''ml'' then '' ml'' else '' pc'' end
             || case when pr.basis = ''per_person'' then '' each'' else '' (table)'' end,
           case when pr.basis = ''per_person'' then v_pax else 1 end, i.id, i.is_meat, ''table_sessions'', s.id, i.station
      from portion_rules pr join items i on i.id = pr.item_id
     where pr.menu_item_id = p_package_id
     order by i.is_meat desc, i.sort_order, i.name;
    if not found then
      insert into kitchen_ticket_lines(branch_id, ticket_id, label, qty, ref_table, ref_id, station)
      values (p_branch, v_ticket, ''Prepare first serving'', v_pax, ''table_sessions'', s.id, ''dispatch'');
    end if;
  end if;
  update dining_tables set status = ''seated'' where id = any(p_table_ids) and branch_id = p_branch;');

-- First-serving rules for a package (Setup → Menu).
create or replace function public.get_first_serving(p_package_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare m menu_items;
begin
  select * into m from menu_items where id = p_package_id;
  if not found then raise exception 'NOT_FOUND: Package not found.'; end if;
  perform app.assert_branch(m.branch_id);
  return coalesce((select jsonb_agg(jsonb_build_object('item_id', i.id, 'name', i.name, 'base_unit', i.base_unit, 'qty', pr.qty, 'basis', pr.basis)
                     order by i.is_meat desc, i.sort_order, i.name)
                   from portion_rules pr join items i on i.id = pr.item_id where pr.menu_item_id = m.id), '[]');
end $$;

-- p_rules: [{item_id, qty, basis: per_person | per_table}] — replaces the package's rules.
create or replace function public.set_first_serving(p_token uuid, p_package_id uuid, p_rules jsonb) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare m menu_items; x jsonb;
begin
  select * into m from menu_items where id = p_package_id;
  if not found or m.item_type <> 'unli_package' then raise exception 'BAD_INPUT: Pick an unlimited package.'; end if;
  perform app.require_role(p_token, m.branch_id, array['manager']);
  for x in select * from jsonb_array_elements(coalesce(p_rules, '[]')) loop
    if not exists (select 1 from items where id = (x->>'item_id')::uuid and branch_id = m.branch_id) then raise exception 'BAD_INPUT: Unknown item.'; end if;
    if coalesce((x->>'qty')::numeric, 0) <= 0 then raise exception 'BAD_INPUT: Quantity must be more than zero.'; end if;
    if x->>'basis' not in ('per_person','per_table') then raise exception 'BAD_INPUT: Choose per person or per table.'; end if;
  end loop;
  delete from portion_rules where menu_item_id = m.id;
  insert into portion_rules(branch_id, menu_item_id, item_id, qty, basis)
  select m.branch_id, m.id, (e->>'item_id')::uuid, (e->>'qty')::numeric, e->>'basis' from jsonb_array_elements(coalesce(p_rules, '[]')) e;
  return public.get_first_serving(m.id);
end $$;
