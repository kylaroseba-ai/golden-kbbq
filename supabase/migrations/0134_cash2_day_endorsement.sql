-- CASH-2 (Kyla, Dec 7): Taft's paper Cash Endorsement Form for the whole day — option (a): two cashier shifts a day
-- (opening and closing), each counted separately, printed together on one form. Page 1: cashiers, opening shift,
-- endorsement to the PM shift (name, time, change fund, petty cash), closing shift, expenses, supervisor. Page 2: staff
-- on duty, sales by item for Cash vs Online (count × price), actual receipt vs cash + online, bill/coin count,
-- endorsed by/to, less replenish petty, on-hand cash sale.

alter table cash_shifts add column assisted_by uuid references profiles;

drop function public.open_cash_shift(uuid, uuid, numeric, numeric, numeric);
create or replace function public.open_cash_shift(p_token uuid, p_terminal_id uuid, p_opening_float numeric,
  p_change_fund numeric default null, p_petty_cash_fund numeric default null, p_assisted_by uuid default null)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare term pos_terminals; v_actor uuid; v_id uuid;
begin
  select * into term from pos_terminals where id = p_terminal_id;
  if not found then
    raise exception 'NO_TERMINAL: No cashier station here. Register the counter tablet as a Cashier device (Setup → Devices).';
  end if;
  if exists (select 1 from devices d where d.auth_user_id = auth.uid() and d.revoked_at is null)
     and term.device_id is distinct from (select d.id from devices d where d.auth_user_id = auth.uid() and d.revoked_at is null limit 1) then
    raise exception 'WRONG_DEVICE: Open the shift on the cashier station (%).', term.terminal_code;
  end if;
  v_actor := app.require_role(p_token, term.branch_id, array['cashier','manager']);
  if exists (select 1 from cash_shifts where terminal_id = term.id and closed_at is null) then
    raise exception 'SHIFT_OPEN: A shift is already open on this terminal.';
  end if;
  if p_assisted_by is not null and app.role_of(p_assisted_by, term.branch_id) is null then
    raise exception 'BAD_INPUT: "Assisted by" must be on this branch''s team.';
  end if;
  insert into cash_shifts(branch_id, terminal_id, cashier_id, opening_float, change_fund, petty_cash_fund, assisted_by)
  values (term.branch_id, term.id, v_actor, coalesce(p_opening_float, 0), p_change_fund, p_petty_cash_fund, p_assisted_by)
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

-- Row on page 2 for an order line: the same names as Taft's sales sheet
create or replace function app.sales_row(m menu_items, d discount_types, p_unit numeric) returns text language sql stable as $$
  select case
    when m.item_type = 'unli_package' then
      case when m.solo_price is not null and p_unit = m.solo_price
             then case when d.kind = 'sc_pwd_vat_exempt' then 'Solo diner Senior/PWD' else 'Solo diner' end
           when d.kind = 'sc_pwd_vat_exempt' then 'Senior/PWD'
           when d.id is null or d.kind = 'none' then 'Unlimited'
           else d.name end
    when m.item_type = 'set_meal' then split_part(m.name, ' – ', 1) || case when d.kind = 'sc_pwd_vat_exempt' then ' Senior/PWD' else '' end
    when m.item_type = 'drink' then 'Beverages'
    else m.name end
$$;

create or replace function public.get_day_endorsement(p_branch uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v jsonb; v_shifts uuid[];
begin
  perform app.require_role(null, p_branch, array['cashier','manager']);
  select coalesce(array_agg(id order by opened_at), '{}') into v_shifts from cash_shifts
   where branch_id = p_branch and app.business_date(p_branch, opened_at) = p_date;
  with bills_paid as (   -- each bill paid in the day's shifts, and whether it was cash, online or both
    select i.bill_id, bool_and(p.method = 'cash') all_cash, bool_and(p.method <> 'cash') all_online
      from payments p join invoices i on i.bill_id = p.bill_id
     where p.shift_id = any(v_shifts) and i.status = 'issued' group by i.bill_id),
  lines as (
    select app.sales_row(m, d, o.unit_price) as label, o.qty, o.net_amount,
           round(o.net_amount / nullif(o.qty, 0), 2) as each_price,
           case when bp.all_cash then 'cash' when bp.all_online then 'online' else 'split' end as col
      from bills_paid bp join bills b on b.id = bp.bill_id join order_lines o on o.session_id = b.session_id and o.status = 'active'
      join menu_items m on m.id = o.menu_item_id left join discount_types d on d.id = o.discount_type_id),
  rows as (
    select label, each_price,
           sum(qty) filter (where col = 'cash') cash_qty, sum(net_amount) filter (where col = 'cash') cash_amount,
           sum(qty) filter (where col = 'online') online_qty, sum(net_amount) filter (where col = 'online') online_amount,
           sum(qty) filter (where col = 'split') split_qty, sum(net_amount) filter (where col = 'split') split_amount
      from lines group by label, each_price)
  select jsonb_build_object(
    'branch', (select name from branches where id = p_branch), 'business_date', p_date,
    'shifts', coalesce((select jsonb_agg(public.get_cash_endorsement(s) || jsonb_build_object(
        'assisted_by', (select full_name from profiles where id = cs.assisted_by),
        'refunds', (public.get_shift_report(s)->'sales_summary'->>'refunds')::numeric)
        order by cs.opened_at) from unnest(v_shifts) s join cash_shifts cs on cs.id = s), '[]'),
    'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.label, r.each_price desc) from rows r), '[]'),
    'staff_on_duty', coalesce((select jsonb_agg(distinct p.full_name) from time_entries e join profiles p on p.id = e.user_id
        where e.branch_id = p_branch and e.kind = 'in' and app.business_date(p_branch, e.occurred_at) = p_date), '[]'))
    into v;
  return v;
end $$;

-- People on this branch's team, for "Assisted by" when opening a shift
create or replace function public.list_shift_people(p_branch uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
begin
  perform app.require_role(null, p_branch, array['cashier','manager']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name)
    from profiles p where p.is_active and app.is_timed(p.id, p_branch)), '[]');
end $$;
