-- The "Beverages & Desserts" category only held two switched-off placeholders (Soft drinks, Ice cream).
-- File them under Drinks (still off) and remove the empty category from Taft's list (Kyla, Dec 14).
update items i set category_id = d.id
  from branches b, item_categories c, item_categories d
 where b.code = 'TAFT' and c.branch_id = b.id and c.name = 'Beverages & Desserts' and d.branch_id = b.id and d.name = 'Drinks'
   and i.category_id = c.id and not i.is_active;
delete from item_categories c using branches b
 where b.id = c.branch_id and b.code = 'TAFT' and c.name = 'Beverages & Desserts'
   and not exists (select 1 from items i where i.category_id = c.id);
