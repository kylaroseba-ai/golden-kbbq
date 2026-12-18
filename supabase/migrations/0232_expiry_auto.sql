-- EXPIRY-AUTO-1 (Kyla, Dec 18): stock added without an expiry date (mainly a count that finds more than expected, and manual
-- adjustments) gets one from the item's shelf life — received business day + shelf_life_days — when the item tracks expiry.
-- Deliveries (DELIV-2) and prep already set their own date; returned stock (voids) is unchanged.
select app.patch_fn('app.add_stock(uuid,uuid,text,numeric,numeric,date,text,uuid,text,uuid,uuid,timestamptz)',
  $o$  values (p_branch, p_item, p_source_type, p_source_id, p_at, p_expiry, p_qty, p_qty, coalesce(p_unit_cost, v_avg))$o$,
  $n$  values (p_branch, p_item, p_source_type, p_source_id, p_at,
          coalesce(p_expiry, case when p_type in ('delivery_in', 'count_adjustment', 'opening_balance', 'manual_adjustment') then
            (select app.business_date(p_branch, p_at) + i.shelf_life_days from items i where i.id = p_item and i.tracks_expiry and i.shelf_life_days is not null) end),
          p_qty, p_qty, coalesce(p_unit_cost, v_avg))$n$);
