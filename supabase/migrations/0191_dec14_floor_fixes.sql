-- Dec 14 go-live fixes (Kyla, approved):
-- NOLIMIT-1     a branch setting of 0 meat plates per round means no limit; Taft is set to 0.
-- ENOKI-PCS-1   an item can be refilled by the piece (items.refill_unit = 'pc'); Taft's Enoki is 17.4 g a piece
--               (52.2 g plate ÷ 3 pieces). The kitchen ticket says "Enoki (pcs)".
-- LETTUCE-1     Taft's prepared Lettuce is prepped and counted in cups: 1 cup = 39.6 g = one refill plate.
-- DRAWER-CLOSE-1 starting the closing count opens the drawer for the cashier's own open shift, no manager PIN; logged.
-- DAYSUM-1      the day's sales summary can be printed on the receipt printer.
-- COUNT-2       Taft does closing counts only; the count form shows opening / new delivery or prep / closing / usage.

-- NOLIMIT-1
select app.patch_fn('public.post_refill_round(uuid,uuid,uuid,jsonb,timestamptz,uuid)',
  $old$  if v_meat > v_limit then$old$,
  $new$  if coalesce(v_limit, 0) > 0 and v_meat > v_limit then$new$);
update branches set settings = settings || '{"max_meat_plates_per_round": 0, "counts_closing_only": true}'::jsonb
 where name ilike '%taft%';

-- ENOKI-PCS-1
alter table items add column refill_unit text check (refill_unit in ('pc'));
select app.patch_fn('public.post_refill_round(uuid,uuid,uuid,jsonb,timestamptz,uuid)',
  $old$    values (s.branch_id, v_ticket, i.name, (x->>'plates')::int, i.id, i.is_meat, 'refill_lines', v_line, i.station);$old$,
  $new$    values (s.branch_id, v_ticket, i.name || case when i.refill_unit = 'pc' then ' (pcs)' else '' end, (x->>'plates')::int, i.id, i.is_meat, 'refill_lines', v_line, i.station);$new$);
update items i set refill_unit = 'pc', grams_per_plate = 17.4 from branches b
 where b.id = i.branch_id and b.name ilike '%taft%' and i.name = 'Enoki';

-- LETTUCE-1
update items i set count_unit = 'cup', count_unit_factor = 39.6, grams_per_plate = 39.6 from branches b
 where b.id = i.branch_id and b.name ilike '%taft%' and i.name = 'Lettuce' and i.stage = 'prepared';

-- DRAWER-CLOSE-1
create or replace function public.open_drawer_for_close(p_token uuid, p_shift_id uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare cs cash_shifts; v_actor uuid; v_id uuid;
begin
  select * into cs from cash_shifts where id = p_shift_id;
  if not found or cs.closed_at is not null then raise exception 'NOT_FOUND: This shift is not open.'; end if;
  v_actor := app.require_role(p_token, cs.branch_id, array['cashier','manager']);
  insert into print_jobs(branch_id, kind, shift_id, payload, open_drawer, reason, approved_by, requested_by)
  values (cs.branch_id, 'drawer', cs.id, '{"lines": []}', true, 'Opened for closing count', v_actor, v_actor) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

-- DAYSUM-1
alter table print_jobs drop constraint print_jobs_kind_check;
alter table print_jobs add constraint print_jobs_kind_check
  check (kind in ('receipt','store_copy','bill','shift_report','endorsement','day_summary','drawer','test'));
select app.patch_fn('public.enqueue_print(uuid,uuid,text,uuid,jsonb)',
  $old$  if p_kind not in ('receipt','bill','shift_report','endorsement','test') then$old$,
  $new$  if p_kind not in ('receipt','bill','shift_report','endorsement','day_summary','test') then$new$);

-- COUNT-2: today's movements per item for the count form (opening = stock before today, new = deliveries + prep)
create or replace function public.get_count_sheet(p_branch uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v_day date;
begin
  perform app.assert_branch(p_branch);
  v_day := app.business_date(p_branch);
  return jsonb_build_object('business_date', v_day, 'items', coalesce((
    select jsonb_agg(jsonb_build_object('item_id', i.id,
             'now', coalesce(l.qty_on_hand, 0),
             'opening', coalesce(l.qty_on_hand, 0) - coalesce(m.today, 0),
             'new', coalesce(m.added, 0)))
      from items i left join item_stock_levels l on l.item_id = i.id
      left join (select item_id, sum(qty_delta) today,
                        sum(qty_delta) filter (where movement_type in ('delivery_in','production_in')) added
                   from stock_movements where branch_id = p_branch and business_date = v_day group by item_id) m on m.item_id = i.id
     where i.branch_id = p_branch and i.is_active), '[]'));
end $$;
