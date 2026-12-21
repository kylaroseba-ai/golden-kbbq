-- ALLMEAT-1 (Kyla, Dec 21): an "All meats" refill = 1 plate of every meat in stock, shown on the dispatch
-- ticket as one "All meats" line. Each meat is still its own refill line and deducted at its own plate weight;
-- the ticket line just remembers which group it was sent in.
alter table kitchen_ticket_lines add column if not exists plate_group text;

-- only "All meats", and only on meat items
select app.patch_fn('public.post_refill_round(uuid,uuid,uuid,jsonb,timestamptz,uuid)',
  $o$if i.is_meat then v_meat := v_meat + (x->>'plates')::int; end if;$o$,
  $n$if nullif(x->>'group', '') is not null and (x->>'group' <> 'All meats' or not i.is_meat) then
      raise exception 'BAD_INPUT: Only meats can be sent as All meats.';
    end if;
    if i.is_meat then v_meat := v_meat + (x->>'plates')::int; end if;$n$);
select app.patch_fn('public.post_refill_round(uuid,uuid,uuid,jsonb,timestamptz,uuid)',
  $o$insert into kitchen_ticket_lines(branch_id, ticket_id, label, qty, item_id, is_meat, ref_table, ref_id, station)$o$,
  $n$insert into kitchen_ticket_lines(branch_id, ticket_id, label, qty, item_id, is_meat, ref_table, ref_id, station, plate_group)$n$);
select app.patch_fn('public.post_refill_round(uuid,uuid,uuid,jsonb,timestamptz,uuid)',
  $o$'refill_lines', v_line, i.station);$o$,
  $n$'refill_lines', v_line, i.station, nullif(x->>'group', ''));$n$);

-- the station screens get the line's own group first (All meats), else the item's (dips)
select app.patch_fn('public.get_kitchen_queue(uuid)',
  $o$'plate_group', i.plate_group$o$,
  $n$'plate_group', coalesce(l.plate_group, i.plate_group)$n$);
