-- SALAD-1 follow-up: where a branch had no "Salad" item (TEST), create it like Korean Salad, then move the first
-- serving's former leeks line (Unlimited package, per table, 21.7 g) to Salad and add its prep recipe. Safe to re-run.
insert into items(branch_id, category_id, name, stage, base_unit, count_unit, count_unit_factor, station, is_refillable, grams_per_plate, sort_order, is_active)
select ks.branch_id, ks.category_id, 'Salad', 'prepared', 'g', 'kg', 1000, ks.station, true, 22.8, ks.sort_order + 1, true
  from items ks where ks.name = 'Korean Salad' and ks.branch_id in (select id from branches where name ilike '%taft%')
   and not exists (select 1 from items x where x.branch_id = ks.branch_id and x.name = 'Salad');
insert into package_refill_items(branch_id, package_id, item_id)
select pri.branch_id, pri.package_id, sal.id from package_refill_items pri join items ks on ks.id = pri.item_id and ks.name = 'Korean Salad'
  join items sal on sal.branch_id = ks.branch_id and sal.name = 'Salad'
 where ks.branch_id in (select id from branches where name ilike '%taft%')
on conflict do nothing;
update portion_rules pr set item_id = sal.id, qty = 22.8
  from items ks, items sal, menu_items m
 where ks.id = pr.item_id and ks.name = 'Korean Salad' and pr.qty = 21.7 and pr.basis = 'per_table'
   and sal.branch_id = ks.branch_id and sal.name = 'Salad' and m.id = pr.menu_item_id and m.name ilike 'Unlimited%'
   and ks.branch_id in (select id from branches where name ilike '%taft%');
insert into prep_recipes(branch_id, output_item_id, standard_output_qty, notes)
select o.branch_id, o.id, 650, 'Cabbage 200 g, leftover Lettuce 300 g, Cucumber 150 g and Hundred Islands dressing (cucumber and dressing not tracked)'
  from items o where o.name = 'Salad' and o.branch_id in (select id from branches where name ilike '%taft%')
   and not exists (select 1 from prep_recipes r where r.output_item_id = o.id and r.is_active);
insert into prep_recipe_inputs(branch_id, recipe_id, item_id, qty)
select r.branch_id, r.id, i.id, x.qty
  from prep_recipes r join items o on o.id = r.output_item_id and o.name = 'Salad'
  join (values ('Cabbage', null::text, 200::numeric), ('Lettuce', 'prepared', 300)) x(in_name, in_stage, qty) on true
  join items i on i.branch_id = r.branch_id and i.name = x.in_name and (x.in_stage is null or i.stage = x.in_stage) and i.is_active
 where r.is_active and r.branch_id in (select id from branches where name ilike '%taft%')
on conflict (recipe_id, item_id) do nothing;
