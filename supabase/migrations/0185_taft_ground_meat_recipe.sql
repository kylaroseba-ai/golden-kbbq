-- Ground Meat isn't tracked at Taft, so Meatballs prep no longer takes it off stock (Kyla, Dec 14).
delete from prep_recipe_inputs x using items i, branches b
 where i.id = x.item_id and b.id = i.branch_id and b.code = 'TAFT' and i.name = 'Ground Meat';
