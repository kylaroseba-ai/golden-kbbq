-- EXPENSE-2 (Kyla, Dec 16): an expense comes out of the petty cash while it lasts; whatever is over comes out of the
-- sales cash in the drawer (no more ₱1,000 block). On the slip, "Less replenish" = all expenses (+ any petty cash the
-- last shift spent and didn't refill), and the slip says how much to take out of the drawer to bring petty cash back
-- to ₱1,000. The part paid from sales already left the drawer, so it isn't taken twice or counted as short.
alter table cash_moves add column from_drawer numeric(12,2) not null default 0;

create or replace function public.cash_move(p_token uuid, p_shift_id uuid, p_kind text, p_amount numeric, p_purpose text, p_override uuid default null)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare cs cash_shifts; v_actor uuid; v_ovr uuid; v_left numeric := 0; v_from_drawer numeric := 0;
begin
  select * into cs from cash_shifts where id = p_shift_id for update;
  if not found then raise exception 'NOT_FOUND: Shift not found.'; end if;
  v_actor := app.require_role(p_token, cs.branch_id, array['cashier','manager']);
  if cs.closed_at is not null then raise exception 'ALREADY_DONE: This shift is closed.'; end if;
  if p_kind not in ('cash_in','cash_out','expense') then raise exception 'BAD_INPUT: Unknown cash movement.'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'BAD_INPUT: Enter an amount above zero.'; end if;
  if length(trim(coalesce(p_purpose, ''))) < 3 then raise exception 'PURPOSE_REQUIRED: Write what the money is for.'; end if;
  -- money leaving (cash out, expenses) needs a manager; a manager's own PIN session counts
  if p_kind in ('cash_out','expense') then
    v_ovr := app.require_override(p_override, cs.branch_id);
    if v_ovr is null then
      if app.role_of(v_actor, cs.branch_id) in ('manager','owner','admin') then v_ovr := v_actor;
      else raise exception 'NEEDS_MANAGER: % needs a manager PIN.', case p_kind when 'expense' then 'An expense' else 'Cash out' end; end if;
    end if;
  end if;
  if p_kind = 'expense' then
    v_left := greatest(0, least(coalesce(nullif(cs.petty_cash_fund, 0), 1000), 1000)
              - coalesce((select sum(amount - from_drawer) from cash_moves where shift_id = cs.id and kind = 'expense'), 0));
    v_from_drawer := greatest(0, p_amount - v_left);
  end if;
  insert into cash_moves(branch_id, shift_id, kind, amount, purpose, approved_by, created_by, from_drawer)
  values (cs.branch_id, cs.id, p_kind, p_amount, trim(p_purpose), v_ovr, v_actor, v_from_drawer);
  -- drawer totals: an expense's petty cash part doesn't touch the drawer; its sales part does
  if p_kind = 'cash_in' then update cash_shifts set cash_in = cash_in + p_amount where id = cs.id;
  elsif p_kind = 'cash_out' then update cash_shifts set cash_out = cash_out + p_amount where id = cs.id;
  elsif v_from_drawer > 0 then update cash_shifts set cash_out = cash_out + v_from_drawer where id = cs.id; end if;
  return jsonb_build_object('ok', true, 'from_petty', p_amount - v_from_drawer, 'from_sales', v_from_drawer);
end $$;

-- closing: "already took the replenish out" adds back what was taken (petty cash part + last shift's carry)
select app.patch_fn('public.close_cash_shift(uuid,uuid,numeric,jsonb,uuid,numeric,numeric,text,boolean)',
  $old$    v_counted := v_counted + coalesce((select sum(amount) from cash_moves where shift_id = cs.id and kind = 'expense'), 0);$old$,
  $new$    v_counted := v_counted + coalesce((select sum(amount - from_drawer) from cash_moves where shift_id = cs.id and kind = 'expense'), 0)
                       + greatest(0, 1000 - least(coalesce(nullif(cs.petty_cash_fund, 0), 1000), 1000));$new$);

-- the slip's numbers (later keys win in jsonb_build_object)
select app.patch_fn('public.get_cash_endorsement(uuid)',
  $old$    'approved_by', (select full_name from profiles where id = cs.approved_by), 'approved_at', cs.approved_at);$old$,
  $new$    'approved_by', (select full_name from profiles where id = cs.approved_by), 'approved_at', cs.approved_at)
    || (select jsonb_build_object(
      'petty_start', x.start, 'expenses_from_petty', x.petty, 'expenses_from_sales', x.sales, 'replenish_carry', x.carry,
      'petty_left', x.start - x.petty,
      'replenish_petty', v_expenses + x.carry,          -- Less replenish: all expenses + what the last shift left unrefilled
      'replenish_take', x.petty + x.carry,              -- taken out of the drawer at closing to bring petty cash to ₱1,000
      'cash_to_turn_over', case when cs.counted_cash is not null then cs.counted_cash - cs.opening_float - x.petty - x.carry end,
      'moves', coalesce((select jsonb_agg(jsonb_build_object('kind', m.kind, 'amount', m.amount, 'purpose', m.purpose, 'from_sales', m.from_drawer,
                  'approved_by', (select full_name from profiles where id = m.approved_by),
                  'by', (select full_name from profiles where id = m.created_by), 'at', m.created_at) order by m.created_at)
                from cash_moves m where m.shift_id = cs.id), '[]'))
      from (select least(coalesce(nullif(cs.petty_cash_fund, 0), 1000), 1000) start,
                   coalesce((select sum(amount - from_drawer) from cash_moves where shift_id = cs.id and kind = 'expense'), 0) petty,
                   coalesce((select sum(from_drawer) from cash_moves where shift_id = cs.id and kind = 'expense'), 0) sales,
                   greatest(0, 1000 - least(coalesce(nullif(cs.petty_cash_fund, 0), 1000), 1000)) carry) x);$new$);

-- the open shift's expenses carry their sales part too (the expense form shows how much petty cash is left)
select app.patch_fn('public.get_open_shift(uuid)',
  $old$jsonb_build_object('kind', m.kind, 'amount', m.amount, 'purpose', m.purpose,$old$,
  $new$jsonb_build_object('kind', m.kind, 'amount', m.amount, 'purpose', m.purpose, 'from_sales', m.from_drawer,$new$);
