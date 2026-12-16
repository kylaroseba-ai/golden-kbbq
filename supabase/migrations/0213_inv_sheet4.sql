-- INV-SHEET4-1 (Kyla, Dec 16): Taft's new count layout ("Sheet4"): counts by area (Kitchen / Dispatch / Cashier –
-- assistant manager), new kitchen stock items, trimmings → meatballs and marinated chicken → poppers chains.
-- An item counted in two areas (dip sauces; ready meats with a kitchen backup) gets one box per area; they add up.
alter table items add column count_areas text[] not null default '{kitchen}';

do $$
declare b uuid; c_frozen uuid; c_ready uuid; c_veg uuid; c_sauce uuid; c_pantry uuid; v_sup uuid;
begin
  for b in select id from branches where name ilike '%taft%' loop
    select id into c_frozen from item_categories where branch_id = b and name = 'Frozen Meats';
    select id into c_veg from item_categories where branch_id = b and name = 'Vegetables';
    select id into c_sauce from item_categories where branch_id = b and name = 'Sauces';
    select id into c_pantry from item_categories where branch_id = b and name = 'Pantry & Condiments';
    select id into c_ready from item_categories where branch_id = b and name = 'Kitchen Stock (Ready to Cook)';
    if c_ready is null then
      insert into item_categories(branch_id, name, sort_order) values (b, 'Kitchen Stock (Ready to Cook)', 1) returning id into c_ready;
    end if;
    select id into v_sup from suppliers where branch_id = b and name ilike '3KA%' limit 1;
    update items set name = 'Black Gloves' where branch_id = b and name = 'Blue Gloves'
       and not exists (select 1 from items x where x.branch_id = b and x.name = 'Black Gloves');
    update items set name = 'Garbage Bag XL' where branch_id = b and name = 'Garbage Bag L'
       and not exists (select 1 from items x where x.branch_id = b and x.name = 'Garbage Bag XL');
    update items set is_active = true where branch_id = b and name in ('Cornstarch', 'Ketchup');
    update items set base_unit = 'g', count_unit = 'kg', count_unit_factor = 1000 where branch_id = b and name = 'Butter' and base_unit = 'pc';
    update items set category_id = c_ready, station = 'kitchen' where branch_id = b and name = 'Steamed Egg';
    insert into items(branch_id, category_id, name, stage, base_unit, count_unit, count_unit_factor, station, default_supplier_id, tracks_expiry, shelf_life_days, is_active)
    select b, x.cat, x.name, x.stage, x.bu, x.cu, x.f, 'kitchen', x.sup, x.exp, x.shelf, true
      from (values (c_frozen, 'Trimmings (Meatballs)', 'prepared', 'g', 'kg', 1000::numeric, null::uuid, false, null::int),
                   (c_ready, 'Chicken Marinated', 'prepared', 'g', 'kg', 1000, null, false, null),
                   (c_ready, 'Meatballs (ready to cook)', 'prepared', 'g', 'kg', 1000, null, false, null),
                   (c_veg, 'Lettuce Small Leaves', 'raw', 'g', 'kg', 1000, v_sup, true, 5),
                   (c_veg, 'Cucumber', 'raw', 'g', 'kg', 1000, v_sup, true, 7),
                   (c_sauce, 'Thousand Island Dressing', 'raw', 'g', 'kg', 1000, null, false, null),
                   (c_pantry, 'Ice Cream Cone', 'supply', 'pc', 'pc', 1, null, false, null)) x(cat, name, stage, bu, cu, f, sup, exp, shelf)
     where not exists (select 1 from items i where i.branch_id = b and i.name = x.name);
    -- areas and the sheet's order
    update items i set count_areas = m.areas, sort_order = m.ord
      from (values
  ('Pork Belly (frozen)', 1, array['kitchen']::text[]),
  ('Pork Shoulder (frozen)', 2, array['kitchen']::text[]),
  ('Beef Shortplate (frozen)', 3, array['kitchen']::text[]),
  ('Chicken (frozen)', 4, array['kitchen']::text[]),
  ('Trimmings (Meatballs)', 5, array['kitchen']::text[]),
  ('Chicken Marinated', 6, array['kitchen']::text[]),
  ('Meatballs (ready to cook)', 7, array['kitchen']::text[]),
  ('Steamed Egg', 8, array['kitchen']::text[]),
  ('Lettuce (fresh)', 9, array['kitchen']::text[]),
  ('Lettuce Small Leaves', 10, array['kitchen']::text[]),
  ('White Onion', 11, array['kitchen']::text[]),
  ('Peeled Garlic', 12, array['kitchen']::text[]),
  ('Ginger', 13, array['kitchen']::text[]),
  ('Cabbage', 14, array['kitchen']::text[]),
  ('Carrots', 15, array['kitchen']::text[]),
  ('Onion Leeks', 16, array['kitchen']::text[]),
  ('Potato Marble (raw)', 17, array['kitchen']::text[]),
  ('Radish (fresh)', 18, array['kitchen']::text[]),
  ('Cucumber', 19, array['kitchen']::text[]),
  ('Enoki Mushroom', 20, array['kitchen']::text[]),
  ('Eggs', 21, array['kitchen']::text[]),
  ('Yangyum Meat Sauce', 22, array['kitchen']::text[]),
  ('Gochujang Meat Sauce', 23, array['kitchen']::text[]),
  ('Ssamjang Dip Sauce', 24, array['kitchen', 'dispatch']::text[]),
  ('Bulgogi Dip Sauce', 25, array['kitchen', 'dispatch']::text[]),
  ('Hot Dip Sauce', 26, array['kitchen', 'dispatch']::text[]),
  ('Coke 1.5 L', 27, array['kitchen']::text[]),
  ('Sprite 1.5 L', 28, array['kitchen']::text[]),
  ('Royal 1.5 L', 29, array['kitchen']::text[]),
  ('Apple Juice (1 L)', 30, array['kitchen']::text[]),
  ('Pineapple Juice (1 L)', 31, array['kitchen']::text[]),
  ('Soy Sauce', 32, array['kitchen']::text[]),
  ('Vinegar', 33, array['kitchen']::text[]),
  ('White Sugar', 34, array['kitchen']::text[]),
  ('Seasoning Salt', 35, array['kitchen']::text[]),
  ('Sesame Oil', 36, array['kitchen']::text[]),
  ('Cooking Oil', 37, array['kitchen']::text[]),
  ('Korean Fishcake (raw)', 38, array['kitchen']::text[]),
  ('Ice Cream Cone', 39, array['kitchen']::text[]),
  ('Ice Cream Powder', 40, array['kitchen']::text[]),
  ('Iced Tea Powder', 41, array['kitchen']::text[]),
  ('Melted Cheese', 42, array['kitchen']::text[]),
  ('Cornstarch', 43, array['kitchen']::text[]),
  ('Rice', 44, array['kitchen']::text[]),
  ('Butter', 45, array['kitchen']::text[]),
  ('Ketchup', 46, array['kitchen']::text[]),
  ('Pear Juice', 47, array['kitchen']::text[]),
  ('Rock Salt', 48, array['kitchen']::text[]),
  ('Mulyeot (corn syrup)', 49, array['kitchen']::text[]),
  ('Dashida', 50, array['kitchen']::text[]),
  ('MSG', 51, array['kitchen']::text[]),
  ('Cooking Alcohol', 52, array['kitchen']::text[]),
  ('Black Pepper', 53, array['kitchen']::text[]),
  ('Frying Powder', 54, array['kitchen']::text[]),
  ('Thick Chili Powder', 55, array['kitchen']::text[]),
  ('Chili Powder', 56, array['kitchen']::text[]),
  ('Chili Paste (gochujang)', 57, array['kitchen']::text[]),
  ('Ssamjang', 58, array['kitchen']::text[]),
  ('Kimchi (bulk)', 59, array['kitchen']::text[]),
  ('Glass Noodles', 60, array['kitchen']::text[]),
  ('Samgyupsal', 61, array['kitchen', 'dispatch']::text[]),
  ('Daepae', 62, array['kitchen', 'dispatch']::text[]),
  ('Enoki', 63, array['kitchen', 'dispatch']::text[]),
  ('Gochujang Samgyupsal', 64, array['kitchen', 'dispatch']::text[]),
  ('Yangyum Samgyupsal', 65, array['kitchen', 'dispatch']::text[]),
  ('Moksal', 66, array['kitchen', 'dispatch']::text[]),
  ('Plain Beef', 67, array['kitchen', 'dispatch']::text[]),
  ('Yangyum Woo Samgyupsal (beef)', 68, array['kitchen', 'dispatch']::text[]),
  ('Chicken Poppers', 69, array['dispatch']::text[]),
  ('Meatballs', 70, array['dispatch']::text[]),
  ('Potato Marble', 71, array['dispatch']::text[]),
  ('Fishcake', 72, array['dispatch']::text[]),
  ('Japchae', 73, array['dispatch']::text[]),
  ('Kimchi', 74, array['dispatch']::text[]),
  ('Radish', 75, array['dispatch']::text[]),
  ('Korean Salad', 76, array['dispatch']::text[]),
  ('Cheese', 77, array['dispatch']::text[]),
  ('Salad', 78, array['dispatch']::text[]),
  ('Thousand Island Dressing', 79, array['dispatch']::text[]),
  ('4 Division Bento', 80, array['dispatch']::text[]),
  ('5 Division Solo', 81, array['dispatch']::text[]),
  ('Meat Box (C201 clamshell)', 82, array['dispatch']::text[]),
  ('1000 ml Container', 83, array['dispatch']::text[]),
  ('390 cc Paper Bowl', 84, array['dispatch']::text[]),
  ('30 ml Sauce Cup', 85, array['dispatch']::text[]),
  ('Paper Bag #45', 86, array['dispatch']::text[]),
  ('Paper Bag #20', 87, array['dispatch']::text[]),
  ('Plastic Spoon', 88, array['dispatch']::text[]),
  ('Plastic Fork', 89, array['dispatch']::text[]),
  ('Meat Sticker', 90, array['dispatch']::text[]),
  ('Ice Cream Cup', 91, array['dispatch']::text[]),
  ('Ice Cream Spoon', 92, array['dispatch']::text[]),
  ('Kimchi Pouch 10×14', 93, array['dispatch']::text[]),
  ('Lettuce Pouch 8×12', 94, array['dispatch']::text[]),
  ('Pineapple Juice (can)', 95, array['cashier']::text[]),
  ('Coke (can)', 96, array['cashier']::text[]),
  ('Coke Zero (can)', 97, array['cashier']::text[]),
  ('Sprite (can)', 98, array['cashier']::text[]),
  ('Royal (can)', 99, array['cashier']::text[]),
  ('Bottled Water', 100, array['cashier']::text[]),
  ('Order Slip', 101, array['cashier']::text[]),
  ('Voucher', 102, array['cashier']::text[]),
  ('Dishwashing Liquid', 103, array['cashier']::text[]),
  ('Detergent Powder', 104, array['cashier']::text[]),
  ('Alcohol 70%', 105, array['cashier']::text[]),
  ('Wooden Chopstick', 106, array['cashier']::text[]),
  ('Garbage Bag XXL', 107, array['cashier']::text[]),
  ('Garbage Bag XL', 108, array['cashier']::text[]),
  ('Garbage Bag Small', 109, array['cashier']::text[]),
  ('Precut Napkin', 110, array['cashier']::text[]),
  ('Paper Towel', 111, array['cashier']::text[]),
  ('Roll Tissue', 112, array['cashier']::text[]),
  ('Sponge Scrubber', 113, array['cashier']::text[]),
  ('Steel Scrubber', 114, array['cashier']::text[]),
  ('Black Gloves', 115, array['cashier']::text[]),
  ('Plastic Gloves', 116, array['cashier']::text[]),
  ('Mop Handle', 117, array['cashier']::text[]),
  ('Mop Head', 118, array['cashier']::text[]),
  ('Thermal Roll', 119, array['cashier']::text[]),
  ('Sanitary Cap', 120, array['cashier']::text[]),
  ('Spit Guard Mask', 121, array['cashier']::text[]),
  ('Butane Gas', 122, array['cashier']::text[]),
  ('Vinyl Gloves', 123, array['cashier']::text[]),
  ('Face Mask', 124, array['cashier']::text[]),
  ('Premium Charcoal', 125, array['cashier']::text[]),
  ('Local Charcoal', 126, array['cashier']::text[]),
  ('LPG (50 kg tank)', 127, array['cashier']::text[]),
  ('Drinking Water (gallon)', 128, array['cashier']::text[]),
  ('Iced Tea Bottle', 129, array['cashier']::text[]),
  ('Tube Ice', 130, array['cashier']::text[]),
  ('Igniter', 131, array['cashier']::text[]),
  ('Aluminum Foil', 132, array['cashier']::text[]),
  ('Toothpick', 133, array['cashier']::text[]),
  ('Downy (fabric softener)', 134, array['cashier']::text[]),
  ('Spray Bottle', 135, array['cashier']::text[]),
  ('Blue Pail', 136, array['cashier']::text[]),
  ('Lettuce', 137, array['dispatch']::text[]),
  ('Net Sponge', 138, array['cashier']::text[]),
  ('Zonrox (bleach)', 139, array['cashier']::text[]),
  ('Sando Bag Mini', 140, array['dispatch']::text[]),
  ('Sando Bag Medium', 141, array['dispatch']::text[]),
  ('Sando Bag Large', 142, array['dispatch']::text[])) m(name, ord, areas)
     where i.branch_id = b and i.name = m.name;
  end loop;
end $$;

-- recipes: trimmings (from any frozen meat) → meatballs ready to cook → cooked meatballs; marinated chicken → poppers
insert into prep_recipes(branch_id, output_item_id, standard_output_qty, notes)
select o.branch_id, o.id, 1000, 'Trimmings from ' || m.name
  from items o join items m on m.branch_id = o.branch_id and m.name in ('Pork Shoulder (frozen)', 'Pork Belly (frozen)', 'Beef Shortplate (frozen)')
 where o.name = 'Trimmings (Meatballs)' and o.branch_id in (select id from branches where name ilike '%taft%')
   and not exists (select 1 from prep_recipes r where r.output_item_id = o.id and r.notes = 'Trimmings from ' || m.name and r.is_active);
insert into prep_recipe_inputs(branch_id, recipe_id, item_id, qty)
select r.branch_id, r.id, m.id, 1000 from prep_recipes r join items o on o.id = r.output_item_id and o.name = 'Trimmings (Meatballs)'
  join items m on m.branch_id = r.branch_id and r.notes = 'Trimmings from ' || m.name
 where r.is_active on conflict (recipe_id, item_id) do nothing;

-- Meatballs (ready to cook): the old Meatballs recipe, with Trimmings 1,000 g where Ground Meat was
insert into prep_recipes(branch_id, output_item_id, standard_output_qty, notes)
select o.branch_id, o.id, 2270, 'Trimmings 1,000 g, carrots, onions, leeks, eggs, seasoning'
  from items o where o.name = 'Meatballs (ready to cook)' and o.branch_id in (select id from branches where name ilike '%taft%')
   and not exists (select 1 from prep_recipes r where r.output_item_id = o.id and r.is_active);
insert into prep_recipe_inputs(branch_id, recipe_id, item_id, qty)
select r.branch_id, r.id, pi.item_id, pi.qty
  from prep_recipes r join items o on o.id = r.output_item_id and o.name = 'Meatballs (ready to cook)'
  join items oldo on oldo.branch_id = r.branch_id and oldo.name = 'Meatballs'
  join prep_recipes oldr on oldr.output_item_id = oldo.id and oldr.is_active
  join prep_recipe_inputs pi on pi.recipe_id = oldr.id
 where r.is_active on conflict (recipe_id, item_id) do nothing;
insert into prep_recipe_inputs(branch_id, recipe_id, item_id, qty)
select r.branch_id, r.id, t.id, 1000 from prep_recipes r join items o on o.id = r.output_item_id and o.name = 'Meatballs (ready to cook)'
  join items t on t.branch_id = r.branch_id and t.name = 'Trimmings (Meatballs)' where r.is_active on conflict (recipe_id, item_id) do nothing;

-- Chicken Marinated: the old Chicken Poppers recipe (chicken + seasoning)
insert into prep_recipes(branch_id, output_item_id, standard_output_qty, notes)
select o.branch_id, o.id, 800, 'Chicken 600 g, soy sauce, sugar, dashida'
  from items o where o.name = 'Chicken Marinated' and o.branch_id in (select id from branches where name ilike '%taft%')
   and not exists (select 1 from prep_recipes r where r.output_item_id = o.id and r.is_active);
insert into prep_recipe_inputs(branch_id, recipe_id, item_id, qty)
select r.branch_id, r.id, pi.item_id, pi.qty
  from prep_recipes r join items o on o.id = r.output_item_id and o.name = 'Chicken Marinated'
  join items oldo on oldo.branch_id = r.branch_id and oldo.name = 'Chicken Poppers'
  join prep_recipes oldr on oldr.output_item_id = oldo.id and oldr.is_active
  join prep_recipe_inputs pi on pi.recipe_id = oldr.id
 where r.is_active on conflict (recipe_id, item_id) do nothing;

-- the cooked side dishes now come from the ready-to-cook stock, weight for weight
update prep_recipes r set is_active = false from items o
 where o.id = r.output_item_id and o.name in ('Meatballs', 'Chicken Poppers') and r.is_active
   and o.branch_id in (select id from branches where name ilike '%taft%')
   and not exists (select 1 from prep_recipe_inputs pi join items ii on ii.id = pi.item_id where pi.recipe_id = r.id and ii.name in ('Meatballs (ready to cook)', 'Chicken Marinated'));
insert into prep_recipes(branch_id, output_item_id, standard_output_qty, notes)
select o.branch_id, o.id, 1000, case o.name when 'Meatballs' then 'Cooked from Meatballs (ready to cook)' else 'Fried from Chicken Marinated' end
  from items o where o.name in ('Meatballs', 'Chicken Poppers') and o.branch_id in (select id from branches where name ilike '%taft%')
   and not exists (select 1 from prep_recipes r where r.output_item_id = o.id and r.is_active);
insert into prep_recipe_inputs(branch_id, recipe_id, item_id, qty)
select r.branch_id, r.id, src.id, 1000
  from prep_recipes r join items o on o.id = r.output_item_id and o.name in ('Meatballs', 'Chicken Poppers')
  join items src on src.branch_id = r.branch_id and src.name = case o.name when 'Meatballs' then 'Meatballs (ready to cook)' else 'Chicken Marinated' end
 where r.is_active on conflict (recipe_id, item_id) do nothing;
