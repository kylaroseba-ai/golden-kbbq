-- Kyla, Dec 18: the "Kitchen Stock (Ready to Cook)" category is empty (Chicken Marinated and Meatballs (ready to cook) were
-- switched off on Dec 17). Their records move to Frozen Meats / Side Dishes, then the empty category is removed.
do $$
declare c record; v_frozen uuid; v_side uuid;
begin
  for c in select id, branch_id from item_categories where name = 'Kitchen Stock (Ready to Cook)' loop
    if exists (select 1 from items where category_id = c.id and is_active) then continue; end if;   -- only when empty
    select id into v_frozen from item_categories where branch_id = c.branch_id and name = 'Frozen Meats';
    select id into v_side from item_categories where branch_id = c.branch_id and name = 'Side Dishes';
    update items set category_id = case when name ilike 'chicken%' then coalesce(v_frozen, v_side) else coalesce(v_side, v_frozen) end
     where category_id = c.id;
    delete from item_categories where id = c.id;
  end loop;
end $$;
