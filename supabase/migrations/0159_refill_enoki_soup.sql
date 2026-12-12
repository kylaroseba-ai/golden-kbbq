-- REFILL-3 (Kyla, Dec 12):
-- • Enoki counts as a meat on the refill screen and toward the meat-plate limit, but is not a choice for a
--   set's meat (items.set_choice = false).
-- • Kimchi Soup can be refilled like the first serving: ticket only (to the kitchen), nothing off stock.
--   A refill line can name a ticket-only line of the package's first serving: {label, plates}.
alter table items add column set_choice boolean not null default true;

select app.patch_fn('app.apply_choice(uuid,uuid,uuid,timestamptz)',
  $old$and is_meat and is_active;$old$, $new$and is_meat and is_active and set_choice;$new$);

update items i set is_meat = true, set_choice = false from branches b
 where b.id = i.branch_id and b.name ilike '%taft%' and i.name = 'Enoki';

select app.patch_fn('public.post_refill_round(uuid,uuid,uuid,jsonb,timestamptz,uuid)',
  $old$    select * into i from items where id = (x->>'item_id')::uuid and branch_id = s.branch_id and is_active;$old$,
  $new$    if x ? 'label' then   -- ticket-only refill (Kimchi Soup)
      if not exists (select 1 from portion_rules where menu_item_id = s.package_id and item_id is null and label = x->>'label') then
        raise exception 'BAD_INPUT: % can''t be refilled for this package.', x->>'label';
      end if;
      continue;
    end if;
    select * into i from items where id = (x->>'item_id')::uuid and branch_id = s.branch_id and is_active;$new$);
select app.patch_fn('public.post_refill_round(uuid,uuid,uuid,jsonb,timestamptz,uuid)',
  $old$    select * into i from items where id = (x->>'item_id')::uuid;$old$,
  $new$    if x ? 'label' then
      insert into kitchen_ticket_lines(branch_id, ticket_id, label, qty, is_meat, ref_table, ref_id, station)
      select s.branch_id, v_ticket, pr.label, (x->>'plates')::int, false, 'refill_rounds', v_round, pr.station
        from portion_rules pr where pr.menu_item_id = s.package_id and pr.item_id is null and pr.label = x->>'label' limit 1;
      continue;
    end if;
    select * into i from items where id = (x->>'item_id')::uuid;$new$);
