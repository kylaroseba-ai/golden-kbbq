-- Ground Meat isn't on Taft's count sheet (Kyla, Dec 14): switched off at Taft.
update items i set is_active = false from branches b
 where b.id = i.branch_id and b.code = 'TAFT' and i.name = 'Ground Meat';
