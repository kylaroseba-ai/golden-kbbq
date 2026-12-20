-- CASH-4 (Kyla, Dec 20): the close screen shows Total → Less: replenish → Ending, like the cashier's paper slip.
-- close_preview gives the screen the replenish amount (and what it was for), and — only when a count is passed —
-- whether the count is short by about the replenish (the old habit of taking it out first). It never returns the
-- expected cash, so the count stays blind.
create or replace function public.close_preview(p_token uuid, p_shift_id uuid, p_counted numeric default null) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare cs cash_shifts; v_take numeric; v_expected numeric; v_items jsonb;
begin
  select * into cs from cash_shifts where id = p_shift_id;
  if not found then raise exception 'NOT_FOUND: Shift not found.'; end if;
  perform app.require_role(p_token, cs.branch_id, array['cashier','manager']);
  -- same as the slip's replenish_take: petty cash part of this shift's expenses + what the last shift left unrefilled
  v_take := coalesce((select sum(amount - from_drawer) from cash_moves where shift_id = cs.id and kind = 'expense'), 0)
            + greatest(0, 1000 - least(coalesce(nullif(cs.petty_cash_fund, 0), 1000), 1000));
  v_items := coalesce((select jsonb_agg(jsonb_build_object('purpose', m.purpose, 'amount', m.amount - m.from_drawer) order by m.created_at)
              from cash_moves m where m.shift_id = cs.id and m.kind = 'expense' and m.amount - m.from_drawer > 0), '[]');
  if p_counted is null or v_take <= 0 then
    return jsonb_build_object('replenish', v_take, 'items', v_items, 'looks_taken_out', false);
  end if;
  v_expected := cs.opening_float + cs.cash_in - cs.cash_out + coalesce((select sum(amount) from payments where shift_id = cs.id and method = 'cash'), 0);
  return jsonb_build_object('replenish', v_take, 'items', v_items,
    'looks_taken_out', abs((p_counted - v_expected) + v_take) <= 5 and abs(p_counted - v_expected) > 5);
end $$;
