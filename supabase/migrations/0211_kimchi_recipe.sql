-- Kyla, Dec 15: prep recipe for Kimchi (side dish): portioned from Kimchi (bulk) as is, about 2,000 g a tray.
-- Prep asks for the actual weight made; the same weight comes off Kimchi (bulk).
insert into prep_recipes(branch_id, output_item_id, standard_output_qty, notes)
select o.branch_id, o.id, 2000, 'One tray ≈ 2,000 g, taken from Kimchi (bulk)'
  from items o where o.name = 'Kimchi' and o.stage = 'prepared' and o.branch_id in (select id from branches where name ilike '%taft%')
   and not exists (select 1 from prep_recipes r where r.output_item_id = o.id and r.is_active);
insert into prep_recipe_inputs(branch_id, recipe_id, item_id, qty)
select r.branch_id, r.id, i.id, 2000
  from prep_recipes r join items o on o.id = r.output_item_id and o.name = 'Kimchi' and o.stage = 'prepared'
  join items i on i.branch_id = r.branch_id and i.name = 'Kimchi (bulk)' and i.is_active
 where r.is_active and r.branch_id in (select id from branches where name ilike '%taft%')
on conflict (recipe_id, item_id) do nothing;
