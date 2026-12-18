-- EXPENSES-1 (Kyla, Dec 18): the monthly expenses sheet in the system. Cashiers and managers enter every expense (cash, GCash,
-- bank…) with its category (Ingredients / Meal allowance / LPG / Supplies / Etc), voucher #, where, and receipt details.
-- A cash expense taken from the drawer is ALSO a cashier-shift expense (petty cash / drawer, manager PIN) — typed once, linked.
create table expenses (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references branches,
  business_date date not null,
  particulars text not null,
  place text,
  voucher_no text,
  pay_method text not null default 'cash' check (pay_method in ('cash','gcash','maya','bank','card','other','unknown')),
  category text not null check (category in ('ingredients','meal_allowance','lpg','supplies','other')),
  amount numeric(12,2) not null check (amount > 0),
  vat numeric(12,2),
  or_no text,
  invoice_no text,
  note text,
  cash_move_id uuid references cash_moves,
  source text not null default 'app' check (source in ('app','import')),
  client_uuid uuid unique,
  created_by uuid references profiles,
  created_at timestamptz not null default app.now(),
  updated_by uuid references profiles,
  updated_at timestamptz,
  voided_at timestamptz,
  voided_by uuid references profiles,
  void_reason text
);
create index on expenses(branch_id, business_date);
create unique index expenses_cash_move on expenses(cash_move_id) where cash_move_id is not null;
alter table expenses enable row level security;
create policy branch_read on expenses for select using (branch_id in (select app.my_branches()));

-- the shift's cash_move now returns the id of the row it made, so an expense can point at it
select app.patch_fn('public.cash_move(uuid,uuid,text,numeric,text,uuid)',
  $o$declare cs cash_shifts; v_actor uuid; v_ovr uuid; v_left numeric := 0; v_from_drawer numeric := 0;$o$,
  $n$declare cs cash_shifts; v_actor uuid; v_ovr uuid; v_left numeric := 0; v_from_drawer numeric := 0; v_move uuid;$n$);
select app.patch_fn('public.cash_move(uuid,uuid,text,numeric,text,uuid)',
  $o$  values (cs.branch_id, cs.id, p_kind, p_amount, trim(p_purpose), v_ovr, v_actor, v_from_drawer);$o$,
  $n$  values (cs.branch_id, cs.id, p_kind, p_amount, trim(p_purpose), v_ovr, v_actor, v_from_drawer) returning id into v_move;$n$);
select app.patch_fn('public.cash_move(uuid,uuid,text,numeric,text,uuid)',
  $o$  return jsonb_build_object('ok', true, 'from_petty', p_amount - v_from_drawer, 'from_sales', v_from_drawer);$o$,
  $n$  return jsonb_build_object('ok', true, 'id', v_move, 'from_petty', p_amount - v_from_drawer, 'from_sales', v_from_drawer);$n$);

create or replace function app.expense_json(e expenses) returns jsonb language sql stable security definer set search_path = public, app as $$
  select to_jsonb(e) - 'client_uuid' || jsonb_build_object(
    'created_by_name', (select full_name from profiles where id = e.created_by),
    'voided_by_name', (select full_name from profiles where id = e.voided_by),
    'shift', e.cash_move_id is not null)
$$;

create or replace function public.list_expenses(p_branch uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
begin
  perform app.require_role(null, p_branch, array['cashier','manager']);
  return coalesce((select jsonb_agg(app.expense_json(e) order by e.business_date, nullif(regexp_replace(coalesce(e.voucher_no, ''), '\D', '', 'g'), '')::numeric nulls last, e.created_at)
    from expenses e where e.branch_id = p_branch and e.business_date between p_from and p_to), '[]');
end $$;

create or replace function public.save_expense(p_client_uuid uuid, p_token uuid, p_branch uuid, p_e jsonb, p_override uuid default null) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare r jsonb := app.idem_get(p_client_uuid); v_actor uuid; e expenses; v_id uuid := nullif(p_e->>'id', '')::uuid;
  v_amount numeric := nullif(p_e->>'amount', '')::numeric; v_pay text := coalesce(nullif(p_e->>'pay_method', ''), 'cash');
  v_cat text := nullif(p_e->>'category', ''); v_part text := trim(coalesce(p_e->>'particulars', '')); v_date date := coalesce(nullif(p_e->>'business_date', '')::date, app.business_date(p_branch));
  v_shift uuid := nullif(p_e->>'shift_id', '')::uuid; v_move jsonb;
begin
  if r is not null then return r; end if;
  v_actor := app.require_role(p_token, p_branch, array['cashier','manager']);
  if length(v_part) < 2 then raise exception 'BAD_INPUT: Write what the expense is for.'; end if;
  if v_cat is null or v_cat not in ('ingredients','meal_allowance','lpg','supplies','other') then raise exception 'BAD_INPUT: Pick a category.'; end if;
  if v_pay not in ('cash','gcash','maya','bank','card','other') then raise exception 'BAD_INPUT: Pick how it was paid.'; end if;
  if coalesce(v_amount, 0) <= 0 then raise exception 'BAD_INPUT: Enter an amount above zero.'; end if;
  perform set_config('app.actor', v_actor::text, true);
  if v_id is not null then
    select * into e from expenses where id = v_id and branch_id = p_branch for update;
    if not found then raise exception 'NOT_FOUND: Expense not found.'; end if;
    if e.voided_at is not null then raise exception 'ALREADY_DONE: This expense is voided.'; end if;
    if e.cash_move_id is not null and (v_amount <> e.amount or v_pay <> e.pay_method or v_date <> e.business_date) then
      raise exception 'BAD_INPUT: This expense came out of the cashier drawer — its amount, payment and date can''t change here.';
    end if;
    update expenses set business_date = v_date, particulars = v_part, place = nullif(trim(coalesce(p_e->>'place', '')), ''),
           voucher_no = nullif(trim(coalesce(p_e->>'voucher_no', '')), ''), pay_method = v_pay, category = v_cat, amount = v_amount,
           vat = nullif(p_e->>'vat', '')::numeric, or_no = nullif(trim(coalesce(p_e->>'or_no', '')), ''), invoice_no = nullif(trim(coalesce(p_e->>'invoice_no', '')), ''),
           note = nullif(trim(coalesce(p_e->>'note', '')), ''), updated_by = v_actor, updated_at = app.now()
     where id = v_id returning * into e;
  else
    if v_shift is not null then
      -- cash taken from the drawer: the same rules as the shift's Expense button (petty cash first, manager PIN)
      if v_pay <> 'cash' then raise exception 'BAD_INPUT: Only cash comes out of the drawer.'; end if;
      v_move := public.cash_move(p_token, v_shift, 'expense', v_amount, v_part, p_override);
      v_date := app.business_date(p_branch);
    end if;
    insert into expenses(branch_id, business_date, particulars, place, voucher_no, pay_method, category, amount, vat, or_no, invoice_no, note,
                         cash_move_id, client_uuid, created_by)
    values (p_branch, v_date, v_part, nullif(trim(coalesce(p_e->>'place', '')), ''), nullif(trim(coalesce(p_e->>'voucher_no', '')), ''), v_pay, v_cat, v_amount,
            nullif(p_e->>'vat', '')::numeric, nullif(trim(coalesce(p_e->>'or_no', '')), ''), nullif(trim(coalesce(p_e->>'invoice_no', '')), ''),
            nullif(trim(coalesce(p_e->>'note', '')), ''), (v_move->>'id')::uuid, p_client_uuid, v_actor)
    returning * into e;
  end if;
  return app.idem_put(p_client_uuid, p_branch, 'save_expense', app.expense_json(e) || jsonb_build_object('from_petty', v_move->'from_petty', 'from_sales', v_move->'from_sales'));
end $$;

create or replace function public.void_expense(p_token uuid, p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare e expenses; v_actor uuid;
begin
  select * into e from expenses where id = p_id for update;
  if not found then raise exception 'NOT_FOUND: Expense not found.'; end if;
  v_actor := app.require_role(p_token, e.branch_id, array['cashier','manager']);
  if e.voided_at is not null then raise exception 'ALREADY_DONE: This expense is already voided.'; end if;
  if e.cash_move_id is not null then raise exception 'BAD_INPUT: This expense came out of the cashier drawer — it stays on the shift. Ask a manager to correct the shift.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'BAD_INPUT: Give a reason.'; end if;
  perform set_config('app.actor', v_actor::text, true);
  update expenses set voided_at = app.now(), voided_by = v_actor, void_reason = trim(p_reason) where id = p_id returning * into e;
  return app.expense_json(e);
end $$;

-- cash expenses already logged on cashier shifts since go-live get an Expenses line too (category guessed; edit it there)
insert into expenses(branch_id, business_date, particulars, pay_method, category, amount, cash_move_id, created_by, created_at)
select m.branch_id, app.business_date(m.branch_id, m.created_at), m.purpose, 'cash',
       case when m.purpose ~* 'staff meal|meal' then 'meal_allowance' when m.purpose ~* 'lpg|gas' then 'lpg'
            when m.purpose ~* 'water|zonrox|pride|surf|powder|tissue|soap|gloves|supplies|cups|plates' then 'supplies'
            when m.purpose ~* 'enoki|meat|vegetable|kimchi|rice|egg|cheese|sauce|oil' then 'ingredients' else 'other' end,
       m.amount, m.id, m.created_by, m.created_at
  from cash_moves m where m.kind = 'expense' and not exists (select 1 from expenses e where e.cash_move_id = m.id);
