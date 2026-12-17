-- INV-EXCEL-2 (Kyla, Dec 17): Taft's count sheet is back to one list (the DEC 16 tab): sections in the Excel's order,
-- the ready-to-serve meats counted at Dispatch + Kitchen, everything else one box. Items no longer on the sheet are
-- switched off, and the in-between prep steps go: Chicken Poppers from chicken + marinade, Meatballs from Trimmings.
do $$
declare b uuid; c_pantry uuid; c_side uuid;
begin
  for b in select id from branches where name ilike '%taft%' loop
    -- Chicken Poppers and Meatballs made straight from the raw inputs again (copy of the ready-to-cook recipes)
    insert into prep_recipes(branch_id, output_item_id, standard_output_qty, notes)
    select b, o.id, src.standard_output_qty, src.notes
      from items o join items s on s.branch_id = b and s.name = case o.name when 'Meatballs' then 'Meatballs (ready to cook)' else 'Chicken Marinated' end
      join prep_recipes src on src.output_item_id = s.id and src.is_active
     where o.branch_id = b and o.name in ('Meatballs', 'Chicken Poppers')
       and not exists (select 1 from prep_recipes r join prep_recipe_inputs x on x.recipe_id = r.id join items xi on xi.id = x.item_id
                        where r.output_item_id = o.id and r.is_active and xi.name in ('Trimmings (Meatballs)', 'Chicken (frozen)'));
    insert into prep_recipe_inputs(branch_id, recipe_id, item_id, qty)
    select b, r.id, x.item_id, x.qty
      from prep_recipes r join items o on o.id = r.output_item_id and o.name in ('Meatballs', 'Chicken Poppers')
      join items s on s.branch_id = b and s.name = case o.name when 'Meatballs' then 'Meatballs (ready to cook)' else 'Chicken Marinated' end
      join prep_recipes src on src.output_item_id = s.id and src.is_active and src.notes = r.notes
      join prep_recipe_inputs x on x.recipe_id = src.id
     where r.branch_id = b and r.is_active on conflict (recipe_id, item_id) do nothing;
    -- the weight-for-weight steps and the in-between items go
    update prep_recipes r set is_active = false from items o
     where o.id = r.output_item_id and r.branch_id = b and r.is_active
       and (o.name in ('Meatballs (ready to cook)', 'Chicken Marinated', 'Cucumber', 'Lettuce Small Leaves', 'Thousand Island Dressing')
            or exists (select 1 from prep_recipe_inputs x join items xi on xi.id = x.item_id
                        where x.recipe_id = r.id and xi.name in ('Meatballs (ready to cook)', 'Chicken Marinated')));
    update items set is_active = false
     where branch_id = b and name in ('Meatballs (ready to cook)', 'Chicken Marinated', 'Cucumber', 'Lettuce Small Leaves', 'Thousand Island Dressing');

    -- sections in the Excel's order; Steamed Egg back under Side Dishes, the bottled drinks under the local ingredients
    update item_categories c set sort_order = m.ord from (values
      ('Frozen Meats', 1), ('Ready-to-Serve Meats', 2), ('Vegetables', 3), ('Side Dishes', 4), ('Sauces', 5), ('Pantry & Condiments', 6),
      ('Korean Ingredients', 7), ('Drinks', 8), ('Janitorial & Cleaning', 9), ('Charcoal, Gas & Ice', 10), ('Take-out & Delivery Packaging', 11),
      ('Kitchen Stock (Ready to Cook)', 12)) m(name, ord)
     where c.branch_id = b and c.name = m.name;
    select id into c_side from item_categories where branch_id = b and name = 'Side Dishes';
    select id into c_pantry from item_categories where branch_id = b and name = 'Pantry & Condiments';
    update items set category_id = c_side where branch_id = b and name = 'Steamed Egg' and c_side is not null;
    update items set category_id = c_pantry where branch_id = b and c_pantry is not null
       and name in ('Coke 1.5 L', 'Sprite 1.5 L', 'Royal 1.5 L', 'Apple Juice (1 L)', 'Pineapple Juice (1 L)');

    -- one box each, except the ready-to-serve meats: Dispatch + Kitchen (the sheet's two columns, CLOSING = their total)
    update items set count_areas = case when name in ('Samgyupsal', 'Daepae', 'Enoki', 'Gochujang Samgyupsal', 'Yangyum Samgyupsal', 'Moksal',
        'Plain Beef', 'Yangyum Woo Samgyupsal (beef)') then array['dispatch', 'kitchen'] else array['kitchen'] end
     where branch_id = b;
    update items i set sort_order = m.ord from (values
  ('Pork Belly (frozen)', 1),
  ('Pork Shoulder (frozen)', 2),
  ('Beef Shortplate (frozen)', 3),
  ('Chicken (frozen)', 4),
  ('Trimmings (Meatballs)', 5),
  ('Samgyupsal', 6),
  ('Daepae', 7),
  ('Enoki', 8),
  ('Gochujang Samgyupsal', 9),
  ('Yangyum Samgyupsal', 10),
  ('Moksal', 11),
  ('Plain Beef', 12),
  ('Yangyum Woo Samgyupsal (beef)', 13),
  ('Lettuce (fresh)', 14),
  ('White Onion', 15),
  ('Peeled Garlic', 16),
  ('Ginger', 17),
  ('Cabbage', 18),
  ('Carrots', 19),
  ('Onion Leeks', 20),
  ('Potato Marble (raw)', 21),
  ('Radish (fresh)', 22),
  ('Enoki Mushroom', 23),
  ('Eggs', 24),
  ('Chicken Poppers', 25),
  ('Meatballs', 26),
  ('Potato Marble', 27),
  ('Fishcake', 28),
  ('Japchae', 29),
  ('Kimchi', 30),
  ('Radish', 31),
  ('Korean Salad', 32),
  ('Salad', 33),
  ('Cheese', 34),
  ('Steamed Egg', 35),
  ('Lettuce', 36),
  ('Yangyum Meat Sauce', 37),
  ('Gochujang Meat Sauce', 38),
  ('Ssamjang Dip Sauce', 39),
  ('Bulgogi Dip Sauce', 40),
  ('Hot Dip Sauce', 41),
  ('Coke 1.5 L', 42),
  ('Sprite 1.5 L', 43),
  ('Royal 1.5 L', 44),
  ('Apple Juice (1 L)', 45),
  ('Pineapple Juice (1 L)', 46),
  ('Soy Sauce', 47),
  ('Vinegar', 48),
  ('White Sugar', 49),
  ('Seasoning Salt', 50),
  ('Sesame Oil', 51),
  ('Cooking Oil', 52),
  ('Korean Fishcake (raw)', 53),
  ('Ice Cream Cone', 54),
  ('Ice Cream Powder', 55),
  ('Iced Tea Powder', 56),
  ('Melted Cheese', 57),
  ('Cornstarch', 58),
  ('Rice', 59),
  ('Butter', 60),
  ('Ketchup', 61),
  ('Pear Juice', 62),
  ('Rock Salt', 63),
  ('Mulyeot (corn syrup)', 64),
  ('Dashida', 65),
  ('MSG', 66),
  ('Cooking Alcohol', 67),
  ('Black Pepper', 68),
  ('Frying Powder', 69),
  ('Thick Chili Powder', 70),
  ('Chili Powder', 71),
  ('Chili Paste (gochujang)', 72),
  ('Ssamjang', 73),
  ('Kimchi (bulk)', 74),
  ('Glass Noodles', 75),
  ('Pineapple Juice (can)', 76),
  ('Coke (can)', 77),
  ('Coke Zero (can)', 78),
  ('Sprite (can)', 79),
  ('Royal (can)', 80),
  ('Bottled Water', 81),
  ('Order Slip', 82),
  ('Voucher', 83),
  ('Dishwashing Liquid', 84),
  ('Detergent Powder', 85),
  ('Zonrox (bleach)', 86),
  ('Alcohol 70%', 87),
  ('Wooden Chopstick', 88),
  ('Garbage Bag XXL', 89),
  ('Garbage Bag XL', 90),
  ('Garbage Bag Small', 91),
  ('Precut Napkin', 92),
  ('Paper Towel', 93),
  ('Roll Tissue', 94),
  ('Sponge Scrubber', 95),
  ('Net Sponge', 96),
  ('Steel Scrubber', 97),
  ('Black Gloves', 98),
  ('Plastic Gloves', 99),
  ('Mop Handle', 100),
  ('Mop Head', 101),
  ('Thermal Roll', 102),
  ('Sanitary Cap', 103),
  ('Spit Guard Mask', 104),
  ('Butane Gas', 105),
  ('Vinyl Gloves', 106),
  ('Face Mask', 107),
  ('Premium Charcoal', 108),
  ('Local Charcoal', 109),
  ('LPG (50 kg tank)', 110),
  ('Drinking Water (gallon)', 111),
  ('Iced Tea Bottle', 112),
  ('Tube Ice', 113),
  ('Igniter', 114),
  ('Aluminum Foil', 115),
  ('Toothpick', 116),
  ('Downy (fabric softener)', 117),
  ('Spray Bottle', 118),
  ('Blue Pail', 119),
  ('4 Division Bento', 120),
  ('5 Division Solo', 121),
  ('Meat Box (C201 clamshell)', 122),
  ('1000 ml Container', 123),
  ('390 cc Paper Bowl', 124),
  ('30 ml Sauce Cup', 125),
  ('Paper Bag #45', 126),
  ('Paper Bag #20', 127),
  ('Plastic Spoon', 128),
  ('Plastic Fork', 129),
  ('Meat Sticker', 130),
  ('Ice Cream Cup', 131),
  ('Ice Cream Spoon', 132),
  ('Kimchi Pouch 10×14', 133),
  ('Lettuce Pouch 8×12', 134),
  ('Sando Bag Mini', 135),
  ('Sando Bag Medium', 136),
  ('Sando Bag Large', 137)) m(name, ord)
     where i.branch_id = b and i.name = m.name;
  end loop;
end $$;
