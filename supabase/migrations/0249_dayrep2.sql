-- DAYREP-2 (Kyla/Jenny, Dec 22): the opening cashier's cash stays in the drawer, so the closing cashier's starting cash
-- and count include it. The whole-day shift report added both counts and doubled it (₱22,516 instead of ₱18,622).
-- Cash carried in = the part of a shift's starting cash that is the previous shift's counted cash (same station, same day).
create or replace function app.carried_cash(p_shift uuid) returns numeric language sql stable as $$
  select coalesce((select greatest(0, least(cs.opening_float, prev.counted_cash))
    from cash_shifts cs cross join lateral (
      select x.counted_cash from cash_shifts x
       where x.terminal_id = cs.terminal_id and x.opened_at < cs.opened_at and x.closed_at is not null and x.voided_reason is null
         and app.business_date(x.branch_id, x.opened_at) = app.business_date(cs.branch_id, cs.opened_at)
       order by x.opened_at desc limit 1) prev
   where cs.id = p_shift), 0);
$$;

select app.patch_fn('public.get_day_shift_report(uuid,date)',
  $o$    if v is null then v := r;$o$,
  $n$    if app.carried_cash(s) > 0 then   -- already counted in the shift before
      r := r || jsonb_build_object('cash_drawer', app.jsonb_add(r->'cash_drawer',
        jsonb_build_object('starting_cash', -app.carried_cash(s), 'expected_cash', -app.carried_cash(s))
        || case when jsonb_typeof(r->'cash_drawer'->'actual_cash') = 'number' then jsonb_build_object('actual_cash', -app.carried_cash(s)) else '{}'::jsonb end));
    end if;
    if v is null then v := r;$n$);

-- the closing cashier hands over everything in the drawer, including the cash from the shift before
select app.patch_fn('public.get_cash_endorsement(uuid)',
  $o$then cs.counted_cash - cs.opening_float - x.petty - x.carry end,$o$,
  $n$then cs.counted_cash - cs.opening_float + app.carried_cash(cs.id) - x.petty - x.carry end,
      'carried_in', app.carried_cash(cs.id),$n$);
