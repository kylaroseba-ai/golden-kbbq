-- REPLENISH-1 (Kyla, Dec 15): Dec 14's closing showed ₱395 short because ₱394 was taken out of the drawer to refill petty
-- cash before counting. At close the cashier now says whether the replenish is already out of the drawer; if so, it is
-- added back for the over/short check (the counted cash is what was in the drawer plus the replenish), and the slip shows
-- "Replenish petty cash (already taken out)".
alter table cash_shifts add column replenished_out boolean not null default false;
drop function public.close_cash_shift(uuid, uuid, numeric, jsonb, uuid, numeric, numeric, text);
create or replace function public.close_cash_shift(p_token uuid, p_shift_id uuid, p_counted_cash numeric default null,
  p_denominations jsonb default null, p_endorsed_to uuid default null, p_endorsed_change_fund numeric default null,
  p_endorsed_petty_cash numeric default null, p_notes text default null, p_replenished boolean default false)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare cs cash_shifts; v_cash numeric; v_expected numeric; v_totals jsonb; v_id uuid; v_counted numeric; d record;
begin
  select * into cs from cash_shifts where id = p_shift_id for update;
  if not found then raise exception 'NOT_FOUND: Shift not found.'; end if;
  perform app.require_role(p_token, cs.branch_id, array['cashier','manager']);
  if cs.closed_at is not null then raise exception 'ALREADY_DONE: Shift already closed.'; end if;
  -- bill and coin count: the counted cash is their total
  if p_denominations is not null and jsonb_typeof(p_denominations) = 'object' then
    v_counted := 0;
    for d in select key, value from jsonb_each_text(p_denominations) loop
      if d.key::numeric <= 0 or coalesce(nullif(d.value, ''), '0')::numeric < 0 then raise exception 'BAD_INPUT: Check the bill and coin count.'; end if;
      v_counted := v_counted + d.key::numeric * coalesce(nullif(d.value, ''), '0')::numeric;
    end loop;
    v_counted := round(v_counted, 2);
  else
    v_counted := p_counted_cash;
  end if;
  if v_counted is null then raise exception 'BAD_INPUT: Count the cash in the drawer first.'; end if;
  if p_endorsed_to is not null and app.role_of(p_endorsed_to, cs.branch_id) is null then
    raise exception 'BAD_INPUT: Endorse to someone on this branch''s team.';
  end if;
  select coalesce(sum(amount),0) into v_cash from payments where shift_id = cs.id and method = 'cash';
  v_expected := cs.opening_float + cs.cash_in - cs.cash_out + v_cash;
  -- REPLENISH-1: if the petty cash was already refilled from the drawer before counting, that money still counts as sales
  if coalesce(p_replenished, false) then
    v_counted := v_counted + coalesce((select sum(amount) from cash_moves where shift_id = cs.id and kind = 'expense'), 0);
  end if;
  update cash_shifts set closed_at = app.now(), counted_cash = v_counted, replenished_out = coalesce(p_replenished, false), expected_cash = v_expected, over_short = v_counted - v_expected,
         denominations = p_denominations, endorsed_to = p_endorsed_to, endorsed_change_fund = p_endorsed_change_fund,
         endorsed_petty_cash = p_endorsed_petty_cash, notes = nullif(trim(coalesce(p_notes, '')), '')
   where id = cs.id;
  v_totals := app.payment_totals(cs.id, null, null, null) || jsonb_build_object(
    'opening_float', cs.opening_float, 'cash_in', cs.cash_in, 'cash_out', cs.cash_out,
    'expected_cash', v_expected, 'counted_cash', v_counted, 'over_short', v_counted - v_expected,
    'invoices', (select count(*) from invoices i join payments p on p.bill_id = i.bill_id where p.shift_id = cs.id),
    'gross', (select coalesce(sum(distinct_total),0) from (select distinct i.id, i.total distinct_total from invoices i join payments p on p.bill_id = i.bill_id where p.shift_id = cs.id and i.status='issued') q));
  insert into x_readings(branch_id, shift_id, terminal_id, totals) values (cs.branch_id, cs.id, cs.terminal_id, v_totals) returning id into v_id;
  return jsonb_build_object('x_reading_id', v_id, 'totals', v_totals, 'shift_id', cs.id);
end $$;

select app.patch_fn('public.get_cash_endorsement(uuid)',
  $old$    'replenish_petty', v_expenses,$old$,
  $new$    'replenish_petty', v_expenses, 'replenished_out', cs.replenished_out,$new$);
