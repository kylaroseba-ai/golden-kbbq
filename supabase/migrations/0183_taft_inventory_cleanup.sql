-- Taft inventory = strictly what Taft counts on its sheet (Kyla, Dec 14). Taft rows only; nothing is deleted
-- except recipe inputs for untracked ingredients and the empty "Beverages & Desserts" category.
-- • Off: early placeholders Rice (cooked), Kimchi Soup, Salad (Kimchi Soup stays a ticket-only refill;
--   the tracked side is Korean Salad); untracked All-purpose Flour, Salt, Ketchup, Cornstarch;
--   cans no longer stocked: 7 Up, Mountain Dew, Mug Root Beer, Pepsi Blue, Pepsi Zero (items and menu buttons).
-- • Prep recipes (Chicken Poppers, Meatballs, Steamed Egg) no longer take flour / salt / ketchup / cornstarch.
-- • Rice: one item, "Rice" (was "Rice (uncooked)").
update items i set is_active = false from branches b
 where b.id = i.branch_id and b.code = 'TAFT'
   and i.name in ('Rice (cooked)', 'Kimchi Soup', 'Salad', 'All-purpose Flour', 'Salt', 'Ketchup', 'Cornstarch',
                  '7 Up (can)', 'Mountain Dew (can)', 'Mug Root Beer (can)', 'Pepsi Blue (can)', 'Pepsi Zero (can)');

update menu_items m set is_active = false from branches b
 where b.id = m.branch_id and b.code = 'TAFT' and m.name in ('7 Up', 'Mountain Dew', 'Mug Root Beer', 'Pepsi Blue', 'Pepsi Zero');

delete from prep_recipe_inputs x using items i, branches b
 where i.id = x.item_id and b.id = i.branch_id and b.code = 'TAFT' and i.name in ('All-purpose Flour', 'Salt', 'Ketchup', 'Cornstarch');

update items i set name = 'Rice' from branches b
 where b.id = i.branch_id and b.code = 'TAFT' and i.name = 'Rice (uncooked)'
   and not exists (select 1 from items x where x.branch_id = b.id and x.name = 'Rice');

delete from item_categories c using branches b
 where b.id = c.branch_id and b.code = 'TAFT' and c.name = 'Beverages & Desserts'
   and not exists (select 1 from items i where i.category_id = c.id);
