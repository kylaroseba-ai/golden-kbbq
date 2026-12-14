-- Kyla, Dec 14: Enoki goes back to per-plate refills (52.2 g a plate), not pieces.
update items i set refill_unit = null, grams_per_plate = 52.2 from branches b
 where b.id = i.branch_id and b.name ilike '%taft%' and i.name = 'Enoki';
