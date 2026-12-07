-- Dec 7 Taft answers (Kyla): MENU-2 typed prices, PAY-1 reference length, DISC-2 group discount,
-- CASH-0 blind close + reasons on cash in/out, CASH-1 cash endorsement form.

-- ───────── MENU-2: items whose price the cashier types when ordering (EXTRA items, Damaged Pot fee) ─────────
alter table menu_items add column open_price boolean not null default false;

create or replace function app.apply_open_price(p_line uuid, p_price text) returns void
language plpgsql as $$
declare ol order_lines; m menu_items; v numeric; pr record;
begin
  select * into ol from order_lines where id = p_line;
  select * into m from menu_items where id = ol.menu_item_id;
  if not m.open_price then return; end if;
  v := nullif(trim(coalesce(p_price, '')), '')::numeric;
  if v is null or v < 0 then raise exception 'PRICE_REQUIRED: Type the price for %.', m.name; end if;
  pr := app.price_line(ol.branch_id, v, ol.qty, ol.discount_type_id, m.vat_exempt);
  update order_lines set unit_price = v, gross_amount = pr.gross, discount_amount = pr.discount, net_amount = pr.net,
         vatable_sales = pr.vatable, vat_amount = pr.vat, vat_exempt_sales = pr.exempt
   where id = ol.id;
end $$;

select app.patch_fn('public.post_order_lines(uuid,uuid,uuid,jsonb,timestamptz,uuid)',
  '    perform app.apply_choice(v_line, nullif(x->>''choice_item_id'', '''')::uuid, v_actor, v_at);',
  '    perform app.apply_choice(v_line, nullif(x->>''choice_item_id'', '''')::uuid, v_actor, v_at);
    perform app.apply_open_price(v_line, x->>''price'');');

select app.patch_fn('public.upsert_menu_item(uuid,uuid,jsonb)',
  '  if p_row ? ''solo_price'' then',
  '  if p_row ? ''open_price'' then
    update menu_items set open_price = coalesce((p_row->>''open_price'')::boolean, false) where id = v_id and branch_id = p_branch;
  end if;
  if p_row ? ''solo_price'' then');

-- ───────── PAY-1: non-cash payments need a reference of at least 4 characters ─────────
select app.patch_fn('public.settle_bill(uuid,uuid,uuid,jsonb,jsonb,uuid,text)',
  'if x->>''method'' <> ''cash'' and coalesce(trim(x->>''reference_no''),'''') = '''' then
      raise exception ''REFERENCE_REQUIRED: Enter the reference no. for %.'', upper(x->>''method'');',
  'if x->>''method'' <> ''cash'' and length(coalesce(trim(x->>''reference_no''),'''')) < 4 then
      raise exception ''REFERENCE_REQUIRED: Enter the % reference no. (at least the last 4 digits).'', upper(x->>''method'');');

-- ───────── DISC-2: group discount by number of guests with no other discount ─────────
-- A discount type with group_min_pax is a group tier (e.g. 4 → 5%, 6 → 7%, 10 → 10%). The cashier turns it on at bill-out;
-- it goes on the Unlimited lines of guests who have no other discount. Senior/PWD, kids, etc. don't count and keep theirs.
alter table discount_types add column group_min_pax int check (group_min_pax > 0);

create or replace function app.is_plain_or_group(p_discount uuid) returns boolean
language sql stable as $$
  select p_discount is null or exists (select 1 from discount_types d where d.id = p_discount and (d.kind = 'none' or d.group_min_pax is not null))
$$;

create or replace function public.set_group_discount(p_token uuid, p_session_id uuid, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare s table_sessions; v_n numeric; v_tier discount_types; v_plain uuid; l record; pr record; v_disc uuid;
begin
  select * into s from table_sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND: Table session not found.'; end if;
  perform app.require_role(p_token, s.branch_id, array['cashier','manager']);
  if s.status not in ('open','billing') then raise exception 'SESSION_CLOSED: This bill is already settled.'; end if;
  select coalesce(sum(o.qty), 0) into v_n from order_lines o join menu_items m on m.id = o.menu_item_id
   where o.session_id = s.id and o.status = 'active' and m.item_type = 'unli_package' and app.is_plain_or_group(o.discount_type_id);
  if p_on then
    select * into v_tier from discount_types where branch_id = s.branch_id and is_active and group_min_pax is not null and group_min_pax <= v_n
     order by group_min_pax desc limit 1;
    if not found then
      raise exception 'GROUP_TOO_SMALL: Group discount starts at % guests without another discount (this table has %).',
        coalesce((select min(group_min_pax) from discount_types where branch_id = s.branch_id and is_active and group_min_pax is not null), 0), v_n;
    end if;
  end if;
  select id into v_plain from discount_types where branch_id = s.branch_id and kind = 'none' order by sort_order limit 1;
  v_disc := case when p_on then v_tier.id else v_plain end;
  for l in select o.*, m.vat_exempt from order_lines o join menu_items m on m.id = o.menu_item_id
            where o.session_id = s.id and o.status = 'active' and m.item_type = 'unli_package' and app.is_plain_or_group(o.discount_type_id) loop
    pr := app.price_line(s.branch_id, l.unit_price, l.qty, v_disc, l.vat_exempt);
    update order_lines set discount_type_id = v_disc, gross_amount = pr.gross, discount_amount = pr.discount, net_amount = pr.net,
           vatable_sales = pr.vatable, vat_amount = pr.vat, vat_exempt_sales = pr.exempt
     where id = l.id;
  end loop;
  return app.bill_totals(s.id) || jsonb_build_object('group_discount', case when p_on then v_tier.name end, 'group_guests', v_n);
end $$;

-- ───────── CASH-0 / CASH-1: cash shift ─────────
alter table cash_shifts
  add column change_fund numeric(12,2),
  add column petty_cash_fund numeric(12,2),
  add column denominations jsonb,
  add column endorsed_to uuid references profiles,
  add column endorsed_change_fund numeric(12,2),
  add column endorsed_petty_cash numeric(12,2),
  add column notes text,
  add column approved_by uuid references profiles,
  add column approved_at timestamptz;

-- every cash in / cash out / petty-cash expense, with its purpose and who approved it
create table cash_moves (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references branches,
  shift_id uuid not null references cash_shifts,
  kind text not null check (kind in ('cash_in','cash_out','expense')),
  amount numeric(12,2) not null check (amount > 0),
  purpose text not null,
  approved_by uuid references profiles,
  created_by uuid references profiles,
  created_at timestamptz not null default app.now()
);
create index on cash_moves(shift_id);
alter table cash_moves enable row level security;   -- read through the RPCs below

drop function public.cash_move(uuid, uuid, numeric);
create or replace function public.cash_move(p_token uuid, p_shift_id uuid, p_kind text, p_amount numeric, p_purpose text, p_override uuid default null)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare cs cash_shifts; v_actor uuid; v_ovr uuid;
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
  insert into cash_moves(branch_id, shift_id, kind, amount, purpose, approved_by, created_by)
  values (cs.branch_id, cs.id, p_kind, p_amount, trim(p_purpose), v_ovr, v_actor);
  -- drawer totals: expenses come out of the petty cash fund, not the drawer
  if p_kind = 'cash_in' then update cash_shifts set cash_in = cash_in + p_amount where id = cs.id;
  elsif p_kind = 'cash_out' then update cash_shifts set cash_out = cash_out + p_amount where id = cs.id; end if;
  return jsonb_build_object('ok', true);
end $$;

-- the open shift no longer shows cash sales: the cashier counts first (blind close); the report shows the expected amount after
create or replace function public.get_open_shift(p_terminal_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare cs cash_shifts;
begin
  select * into cs from cash_shifts where terminal_id = p_terminal_id and closed_at is null order by opened_at desc limit 1;
  if not found then return null; end if;
  perform app.assert_branch(cs.branch_id);
  return (to_jsonb(cs) - 'expected_cash' - 'over_short') || jsonb_build_object(
    'cashier_name', (select full_name from profiles where id = cs.cashier_id),
    'moves', coalesce((select jsonb_agg(jsonb_build_object('kind', m.kind, 'amount', m.amount, 'purpose', m.purpose,
                'approved_by', (select full_name from profiles where id = m.approved_by), 'at', m.created_at) order by m.created_at)
              from cash_moves m where m.shift_id = cs.id), '[]'));
end $$;

drop function public.open_cash_shift(uuid, uuid, numeric);
create or replace function public.open_cash_shift(p_token uuid, p_terminal_id uuid, p_opening_float numeric,
  p_change_fund numeric default null, p_petty_cash_fund numeric default null)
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
  insert into cash_shifts(branch_id, terminal_id, cashier_id, opening_float, change_fund, petty_cash_fund)
  values (term.branch_id, term.id, v_actor, coalesce(p_opening_float, 0), p_change_fund, p_petty_cash_fund)
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

drop function public.close_cash_shift(uuid, uuid, numeric);
create or replace function public.close_cash_shift(p_token uuid, p_shift_id uuid, p_counted_cash numeric default null,
  p_denominations jsonb default null, p_endorsed_to uuid default null, p_endorsed_change_fund numeric default null,
  p_endorsed_petty_cash numeric default null, p_notes text default null)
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
  update cash_shifts set closed_at = app.now(), counted_cash = v_counted, expected_cash = v_expected, over_short = v_counted - v_expected,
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

-- manager checks the closed shift and signs it (their PIN session on the cashier tablet)
create or replace function public.approve_cash_shift(p_token uuid, p_shift_id uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare cs cash_shifts; v_actor uuid;
begin
  select * into cs from cash_shifts where id = p_shift_id for update;
  if not found then raise exception 'NOT_FOUND: Shift not found.'; end if;
  v_actor := app.require_role(p_token, cs.branch_id, array['manager']);
  if cs.closed_at is null then raise exception 'BAD_INPUT: Close the shift before signing it.'; end if;
  if cs.approved_at is not null then raise exception 'ALREADY_DONE: This shift is already signed.'; end if;
  update cash_shifts set approved_by = v_actor, approved_at = app.now() where id = cs.id;
  return jsonb_build_object('ok', true);
end $$;

-- everything on Taft's paper Cash Endorsement Form, worked out from the shift
create or replace function public.get_cash_endorsement(p_shift_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare cs cash_shifts; rep jsonb; v_expenses numeric; v_online numeric; v_cash numeric; v_net numeric;
begin
  select * into cs from cash_shifts where id = p_shift_id;
  if not found then raise exception 'NOT_FOUND: Shift not found.'; end if;
  perform app.require_role(null, cs.branch_id, array['cashier','manager']);
  rep := public.get_shift_report(p_shift_id);
  select coalesce(sum(amount), 0) into v_expenses from cash_moves where shift_id = cs.id and kind = 'expense';
  v_cash := coalesce((rep->'by_method'->>'cash')::numeric, 0);
  v_online := coalesce((select sum(value::numeric) from jsonb_each_text(rep->'by_method') where key <> 'cash'), 0);
  v_net := (rep->'sales_summary'->>'net_sales')::numeric;
  return rep || jsonb_build_object(
    'business_date', app.business_date(cs.branch_id, cs.opened_at),
    'change_fund', cs.change_fund, 'petty_cash_fund', cs.petty_cash_fund,
    'moves', coalesce((select jsonb_agg(jsonb_build_object('kind', m.kind, 'amount', m.amount, 'purpose', m.purpose,
                'approved_by', (select full_name from profiles where id = m.approved_by),
                'by', (select full_name from profiles where id = m.created_by), 'at', m.created_at) order by m.created_at)
              from cash_moves m where m.shift_id = cs.id), '[]'),
    'expenses_total', v_expenses,
    'pos_sales', v_net,
    'cash_sales', v_cash, 'online_sales', v_online,
    'actual_cash_plus_online', case when cs.counted_cash is not null
        then cs.counted_cash - cs.opening_float - cs.cash_in + cs.cash_out + v_online end,
    'over_short', cs.over_short,
    'denominations', cs.denominations,
    'counted_cash', cs.counted_cash,
    'replenish_petty', v_expenses,
    'cash_to_turn_over', case when cs.counted_cash is not null then cs.counted_cash - cs.opening_float - v_expenses end,
    'endorsed_to', (select full_name from profiles where id = cs.endorsed_to),
    'endorsed_change_fund', cs.endorsed_change_fund, 'endorsed_petty_cash', cs.endorsed_petty_cash,
    'notes', cs.notes,
    'approved_by', (select full_name from profiles where id = cs.approved_by), 'approved_at', cs.approved_at);
end $$;

-- people the cashier can endorse the drawer to
create or replace function public.list_endorse_candidates(p_branch uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
begin
  perform app.assert_branch(p_branch);
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name)
    from profiles p
   where exists (select 1 from user_branch_roles r where r.user_id = p.id and r.branch_id = p_branch and r.role in ('cashier','manager'))), '[]');
end $$;

-- MENU-2: sets come in one button per meat ("Solo Set – Samgyupsal" …); the booking page still offers one "Solo Set"
create or replace function app.bookable_packages(p_branch uuid) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'name', q.name, 'price', q.price, 'interest', q.interest)
           order by q.is_set, q.sort_order, q.name), '[]')
    from (
      select distinct on (case when m.item_type = 'set_meal' then split_part(m.name, ' – ', 1) else m.id::text end)
             m.id, case when m.item_type = 'set_meal' then split_part(m.name, ' – ', 1) else m.name end as name, m.price,
             case when m.item_type = 'unli_package' then 'unli' when m.lunch_only then 'lunch' else 'set' end as interest,
             m.item_type <> 'unli_package' as is_set, m.sort_order
        from menu_items m where m.branch_id = p_branch and m.is_active and m.item_type in ('unli_package','set_meal')
       order by (case when m.item_type = 'set_meal' then split_part(m.name, ' – ', 1) else m.id::text end), m.sort_order, m.name
    ) q
$$;
