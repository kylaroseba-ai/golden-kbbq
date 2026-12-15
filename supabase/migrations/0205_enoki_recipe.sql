-- Kyla, Dec 14: prep recipe for Enoki (enoki wrapped in daepae): Daepae 2,000 g + Enoki Mushroom 1 pack (≈150 g)
-- → about 2,150 g. Prep asks for the actual weight made; inputs are scaled to it.
insert into prep_recipes(branch_id, output_item_id, standard_output_qty, notes)
select o.branch_id, o.id, 2150, 'Daepae 2,000 g + Enoki Mushroom 1 pack (≈150 g)'
  from items o where o.name = 'Enoki' and o.stage = 'prepared' and o.branch_id in (select id from branches where name ilike '%taft%')
   and not exists (select 1 from prep_recipes r where r.output_item_id = o.id and r.is_active);
insert into prep_recipe_inputs(branch_id, recipe_id, item_id, qty)
select r.branch_id, r.id, i.id, x.qty
  from prep_recipes r join items o on o.id = r.output_item_id and o.name = 'Enoki' and o.stage = 'prepared'
  join (values ('Daepae', 2000::numeric), ('Enoki Mushroom', 1)) x(in_name, qty) on true
  join items i on i.branch_id = r.branch_id and i.name = x.in_name and i.is_active
 where r.is_active and r.branch_id in (select id from branches where name ilike '%taft%')
on conflict (recipe_id, item_id) do nothing;
