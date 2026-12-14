-- Dec 14 (Kyla, approved):
-- SALAD-1      the "Onion Leeks" refill button becomes "Salad" (leftover lettuce with dressing, 22.8 g a plate);
--              Onion Leeks is only an ingredient now. Prep recipes for Korean Salad and Salad. The first serving's
--              leeks line becomes Salad; Solo Sets and the Korean Leeks add-on take Korean Salad.
-- NOCUTOFF-1   a branch can turn the refill cutoff off (refill_cutoff_enforced = false); Taft does.
-- DELIV-2      a delivery no longer needs an expiry date: it is worked out from the item's shelf life.

-- SALAD-1
with t as (select id from branches where name ilike '%taft%')
update items i set is_refillable = false from t where i.branch_id = t.id and i.name = 'Onion Leeks';
with t as (select id from branches where name ilike '%taft%')
update items i set is_active = true, is_refillable = true, grams_per_plate = 22.8 from t where i.branch_id = t.id and i.name = 'Salad';

-- first serving of the unlimited packages: leeks → Salad (22.8 g a table)
update portion_rules pr set item_id = sal.id, qty = 22.8
  from items leek, items sal, menu_items m
 where leek.id = pr.item_id and leek.name = 'Onion Leeks' and sal.branch_id = leek.branch_id and sal.name = 'Salad'
   and m.id = pr.menu_item_id and m.name ilike 'Unlimited%' and pr.basis = 'per_table'
   and leek.branch_id in (select id from branches where name ilike '%taft%');
-- Solo Sets and the Korean Leeks add-on: leeks → Korean Salad (same 21.7 g)
update portion_rules pr set item_id = ks.id
  from items leek, items ks
 where leek.id = pr.item_id and leek.name = 'Onion Leeks' and ks.branch_id = leek.branch_id and ks.name = 'Korean Salad'
   and leek.branch_id in (select id from branches where name ilike '%taft%');

-- prep recipes (Hundred Islands dressing and cucumber are not tracked: in the notes only)
insert into prep_recipes(branch_id, output_item_id, standard_output_qty, notes)
select o.branch_id, o.id, 455.733, 'Onion Leeks 300 g, White Onion 150 g, Hot Dip 5.7 g (one dip-plate portion)'
  from items o where o.name = 'Korean Salad' and o.branch_id in (select id from branches where name ilike '%taft%')
   and not exists (select 1 from prep_recipes r where r.output_item_id = o.id and r.is_active);
insert into prep_recipes(branch_id, output_item_id, standard_output_qty, notes)
select o.branch_id, o.id, 650, 'Cabbage 200 g, leftover Lettuce 300 g, Cucumber 150 g and Hundred Islands dressing (cucumber and dressing not tracked)'
  from items o where o.name = 'Salad' and o.branch_id in (select id from branches where name ilike '%taft%')
   and not exists (select 1 from prep_recipes r where r.output_item_id = o.id and r.is_active);
insert into prep_recipe_inputs(branch_id, recipe_id, item_id, qty)
select r.branch_id, r.id, i.id, x.qty
  from prep_recipes r join items o on o.id = r.output_item_id
  join (values ('Korean Salad', 'Onion Leeks', null::text, 300::numeric), ('Korean Salad', 'White Onion', null, 150), ('Korean Salad', 'Hot Dip Sauce', null, 5.733),
               ('Salad', 'Cabbage', null, 200), ('Salad', 'Lettuce', 'prepared', 300)) x(out_name, in_name, in_stage, qty) on x.out_name = o.name
  join items i on i.branch_id = r.branch_id and i.name = x.in_name and (x.in_stage is null or i.stage = x.in_stage) and i.is_active
 where r.is_active and r.branch_id in (select id from branches where name ilike '%taft%')
on conflict (recipe_id, item_id) do nothing;

-- NOCUTOFF-1
select app.patch_fn('public.post_refill_round(uuid,uuid,uuid,jsonb,timestamptz,uuid)',
  $old$  if v_at >= s.refill_cutoff_at and v_ovr is null then$old$,
  $new$  if v_at >= s.refill_cutoff_at and v_ovr is null and coalesce((v_set->>'refill_cutoff_enforced')::boolean, true) then$new$);
select app.patch_fn('public.post_refill_round(uuid,uuid,uuid,jsonb,timestamptz,uuid)',
  $old$  if v_late and app.now() >= s.refill_cutoff_at then$old$,
  $new$  if v_late and app.now() >= s.refill_cutoff_at and coalesce((v_set->>'refill_cutoff_enforced')::boolean, true) then$new$);
update branches set settings = settings || '{"refill_cutoff_enforced": false}'::jsonb where name ilike '%taft%';

-- DELIV-2: expiry from shelf life when not typed
select app.patch_fn('public.receive_deliveries(uuid,uuid,uuid,jsonb)',
  $old$      if i.tracks_expiry and nullif(l->>'expiry_date', '') is null then raise exception 'EXPIRY_REQUIRED: % needs an expiry date.', i.name; end if;
$old$, '');
select app.patch_fn('public.receive_delivery(uuid,uuid,uuid,jsonb)',
  $old$  v_batch uuid; v_sum numeric := 0;$old$, $new$  v_batch uuid; v_exp date; v_sum numeric := 0;$new$);
select app.patch_fn('public.receive_delivery(uuid,uuid,uuid,jsonb)',
  $old$    if i.tracks_expiry and (l->>'expiry_date') is null then
      raise exception 'EXPIRY_REQUIRED: % needs an expiry date.', i.name;
    end if;
    v_batch := app.add_stock(p_branch, i.id, 'delivery_in', v_qty, v_unit, (l->>'expiry_date')::date,$old$,
  $new$    v_exp := coalesce(nullif(l->>'expiry_date', '')::date,
                      case when i.tracks_expiry and i.shelf_life_days is not null then app.business_date(p_branch, v_at) + i.shelf_life_days end);
    v_batch := app.add_stock(p_branch, i.id, 'delivery_in', v_qty, v_unit, v_exp,$new$);
select app.patch_fn('public.receive_delivery(uuid,uuid,uuid,jsonb)',
  $old$    values (p_branch, v_id, i.id, v_qty, v_unit, v_total, (l->>'expiry_date')::date, v_batch);$old$,
  $new$    values (p_branch, v_id, i.id, v_qty, v_unit, v_total, v_exp, v_batch);$new$);
