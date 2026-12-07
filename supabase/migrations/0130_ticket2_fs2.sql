-- TICKET-2: items served together on one plate (the 3 dips) share a plate_group; Dispatch sees one line and servers tap
-- one refill button, while each item still deducts its own grams.
-- FS-2: the first serving can include ticket-only lines (Kimchi Soup) that go to a station but take nothing off stock.

alter table items add column plate_group text;

alter table portion_rules alter column item_id drop not null;
alter table portion_rules add column label text;
alter table portion_rules add column station text check (station in ('kitchen','dispatch'));
alter table portion_rules add constraint portion_rules_item_or_label check (item_id is not null or (label is not null and station is not null));

-- sale/first-serving deduction: a ticket-only line deducts nothing
select app.patch_fn('app.add_order_line(table_sessions,uuid,numeric,uuid,uuid,timestamptz,uuid,uuid,uuid)',
  'for pr_rule in select item_id, qty, basis from portion_rules where menu_item_id = m.id loop',
  'for pr_rule in select item_id, qty, basis from portion_rules where menu_item_id = m.id and item_id is not null loop');

-- "New table" ticket: ticket-only lines are listed by name and go to their own station
select app.patch_fn('public.open_session(uuid,uuid,uuid,uuid,uuid[],uuid,jsonb,uuid,timestamptz,uuid)',
  $old$    select p_branch, v_ticket,
           i.name || ' ' || to_char(pr.qty, 'FM999990.###') || case i.base_unit when 'g' then ' g' when 'ml' then ' ml' else ' pc' end
             || case when pr.basis = 'per_person' then ' each' else ' (table)' end,
           case when pr.basis = 'per_person' then v_pax else 1 end, i.id, i.is_meat, 'table_sessions', s.id, i.station
      from portion_rules pr join items i on i.id = pr.item_id
     where pr.menu_item_id = p_package_id
     order by i.is_meat desc, i.sort_order, i.name;$old$,
  $new$    select p_branch, v_ticket,
           case when i.id is null then pr.label || case when pr.basis = 'per_person' then ' each' else ' (table)' end
                else i.name || ' ' || to_char(pr.qty, 'FM999990.###') || case i.base_unit when 'g' then ' g' when 'ml' then ' ml' else ' pc' end
                     || case when pr.basis = 'per_person' then ' each' else ' (table)' end end,
           case when i.id is null then case when pr.basis = 'per_person' then v_pax * pr.qty else pr.qty end
                when pr.basis = 'per_person' then v_pax else 1 end,
           i.id, coalesce(i.is_meat, false), 'table_sessions', s.id, coalesce(i.station, pr.station)
      from portion_rules pr left join items i on i.id = pr.item_id
     where pr.menu_item_id = p_package_id
     order by coalesce(i.is_meat, false) desc, i.sort_order, coalesce(i.name, pr.label);$new$);

create or replace function public.get_first_serving(p_package_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare m menu_items;
begin
  select * into m from menu_items where id = p_package_id;
  if not found then raise exception 'NOT_FOUND: Package not found.'; end if;
  perform app.assert_branch(m.branch_id);
  return coalesce((select jsonb_agg(jsonb_build_object('item_id', i.id, 'name', coalesce(i.name, pr.label), 'label', pr.label,
                       'station', coalesce(i.station, pr.station), 'base_unit', i.base_unit, 'qty', pr.qty, 'basis', pr.basis)
                     order by coalesce(i.is_meat, false) desc, i.sort_order, coalesce(i.name, pr.label))
                   from portion_rules pr left join items i on i.id = pr.item_id where pr.menu_item_id = m.id), '[]');
end $$;

-- p_rules: [{item_id, qty, basis}] or ticket-only [{label, station, qty (servings), basis}] — replaces the package's rules
create or replace function public.set_first_serving(p_token uuid, p_package_id uuid, p_rules jsonb) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare m menu_items; x jsonb;
begin
  select * into m from menu_items where id = p_package_id;
  if not found or m.item_type <> 'unli_package' then raise exception 'BAD_INPUT: Pick an unlimited package.'; end if;
  perform app.require_role(p_token, m.branch_id, array['manager']);
  for x in select * from jsonb_array_elements(coalesce(p_rules, '[]')) loop
    if nullif(x->>'item_id', '') is null then
      if length(trim(coalesce(x->>'label', ''))) < 2 then raise exception 'BAD_INPUT: Name the ticket-only line.'; end if;
      if coalesce(x->>'station', '') not in ('kitchen','dispatch') then raise exception 'BAD_INPUT: Choose Kitchen or Dispatch for %.', x->>'label'; end if;
    elsif not exists (select 1 from items where id = (x->>'item_id')::uuid and branch_id = m.branch_id) then
      raise exception 'BAD_INPUT: Unknown item.';
    end if;
    if coalesce((x->>'qty')::numeric, 0) <= 0 then raise exception 'BAD_INPUT: Quantity must be more than zero.'; end if;
    if x->>'basis' not in ('per_person','per_table') then raise exception 'BAD_INPUT: Choose per person or per table.'; end if;
  end loop;
  delete from portion_rules where menu_item_id = m.id;
  insert into portion_rules(branch_id, menu_item_id, item_id, qty, basis, label, station)
  select m.branch_id, m.id, nullif(e->>'item_id', '')::uuid, (e->>'qty')::numeric, e->>'basis',
         case when nullif(e->>'item_id', '') is null then trim(e->>'label') end,
         case when nullif(e->>'item_id', '') is null then e->>'station' end
    from jsonb_array_elements(coalesce(p_rules, '[]')) e;
  return public.get_first_serving(m.id);
end $$;

-- Kitchen/Dispatch lines carry the item and its plate group, so the screen can show the 3 dips as one "Dip plate" line
select app.patch_fn('public.get_kitchen_queue(uuid)',
  $old$'served_at', l.served_at, 'voided', l.voided, 'station', l.station,$old$,
  $new$'served_at', l.served_at, 'voided', l.voided, 'station', l.station, 'item_id', l.item_id, 'plate_group', i.plate_group,$new$);
