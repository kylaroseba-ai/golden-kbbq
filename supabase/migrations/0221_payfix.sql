-- PAYFIX-1 (Kyla, Dec 16): fix a wrong receipt from the receipt screen (manager PIN, logged in invoice_corrections).
-- Fix payment: replace the payment lines (e.g. Cash → GCash with its reference); the amounts must still add up to the total.
-- Void & re-bill: the receipt is voided, its payments and SC/PWD IDs are kept in the log and taken off the shift, and the
-- table goes back to Bill out to be corrected and paid again (a new receipt number). Only while the payment's shift is open.
create table invoice_corrections (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references branches,
  invoice_id uuid not null references invoices,
  kind text not null check (kind in ('fix_payment', 'void_rebill')),
  reason text not null,
  old_payments jsonb not null,
  new_payments jsonb,
  sc_pwd jsonb,
  approved_by uuid references profiles,
  done_by uuid references profiles,
  created_at timestamptz not null default app.now()
);
alter table invoice_corrections enable row level security;

create or replace function app.invoice_for_fix(p_invoice_id uuid, p_token uuid, p_override uuid, out inv invoices, out v_actor uuid, out v_mgr uuid)
language plpgsql security definer set search_path = public, app as $$
begin
  select * into inv from invoices where id = p_invoice_id for update;
  if not found then raise exception 'NOT_FOUND: Receipt not found.'; end if;
  v_actor := app.require_role(p_token, inv.branch_id, array['cashier','manager']);
  if inv.status <> 'issued' then raise exception 'ALREADY_DONE: This receipt is already void.'; end if;
  if inv.invoice_no is not null then raise exception 'BAD_STATE: Official BIR invoices are voided with the Void button.'; end if;
  if exists (select 1 from payments p join cash_shifts cs on cs.id = p.shift_id where p.bill_id = inv.bill_id and cs.closed_at is not null) then
    raise exception 'SHIFT_CLOSED: That shift is already closed. A manager fixes it from the office.';
  end if;
  v_mgr := app.override_by(p_token, p_override, inv.branch_id);
  if v_mgr is null then raise exception 'NEEDS_MANAGER: Fixing a paid receipt needs a manager PIN.'; end if;
  perform set_config('app.actor', v_mgr::text, true);
end $$;

create or replace function public.fix_payment(p_token uuid, p_invoice_id uuid, p_payments jsonb, p_reason text, p_override uuid default null)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare f record; v_old jsonb; v_sum numeric := 0; x jsonb; v_shift uuid; v_term uuid;
begin
  select * into f from app.invoice_for_fix(p_invoice_id, p_token, p_override);
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED: Write what was wrong.'; end if;
  if jsonb_array_length(coalesce(p_payments, '[]')) = 0 then raise exception 'BAD_INPUT: Enter the payment.'; end if;
  for x in select * from jsonb_array_elements(p_payments) loop
    if x->>'method' not in ('cash','gcash','maya','card','bank') or coalesce((x->>'amount')::numeric, 0) <= 0 then raise exception 'BAD_INPUT: Check the payment lines.'; end if;
    if x->>'method' in ('gcash','maya','card','bank') and length(trim(coalesce(x->>'reference_no', ''))) < 4 then
      raise exception 'REFERENCE_REQUIRED: Enter at least the last 4 digits of the reference for %.', upper(x->>'method');
    end if;
    v_sum := v_sum + (x->>'amount')::numeric;
  end loop;
  if abs(v_sum - (f.inv).total) > 0.009 then raise exception 'BAD_INPUT: The payments add up to ₱%, the receipt is ₱%.', v_sum, (f.inv).total; end if;
  select shift_id, terminal_id into v_shift, v_term from payments where bill_id = (f.inv).bill_id order by at limit 1;
  select coalesce(jsonb_agg(to_jsonb(p) - 'branch_id'), '[]') into v_old from payments p where p.bill_id = (f.inv).bill_id;
  delete from payments where bill_id = (f.inv).bill_id;
  for x in select * from jsonb_array_elements(p_payments) loop
    insert into payments(branch_id, bill_id, terminal_id, shift_id, method, amount, reference_no, tendered, change, received_by)
    values ((f.inv).branch_id, (f.inv).bill_id, v_term, v_shift, x->>'method', (x->>'amount')::numeric, nullif(trim(x->>'reference_no'), ''),
            case when x->>'method' = 'cash' then (x->>'amount')::numeric end, case when x->>'method' = 'cash' then 0 end, f.v_actor);
  end loop;
  insert into invoice_corrections(branch_id, invoice_id, kind, reason, old_payments, new_payments, approved_by, done_by)
  values ((f.inv).branch_id, (f.inv).id, 'fix_payment', trim(p_reason), v_old, p_payments, f.v_mgr, f.v_actor);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.void_and_rebill(p_token uuid, p_invoice_id uuid, p_reason text, p_override uuid default null)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare f record; v_old jsonb; v_ids jsonb; s table_sessions;
begin
  select * into f from app.invoice_for_fix(p_invoice_id, p_token, p_override);
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED: Write what was wrong.'; end if;
  select ts.* into s from table_sessions ts join bills b on b.session_id = ts.id where b.id = (f.inv).bill_id;
  select coalesce(jsonb_agg(to_jsonb(p) - 'branch_id'), '[]') into v_old from payments p where p.bill_id = (f.inv).bill_id;
  select coalesce(jsonb_agg(to_jsonb(r) - 'branch_id'), '[]') into v_ids from sc_pwd_records r where r.bill_id = (f.inv).bill_id;
  delete from payments where bill_id = (f.inv).bill_id;
  delete from sc_pwd_records where bill_id = (f.inv).bill_id;
  update invoices set status = 'voided', void_reason = 'Void & re-bill: ' || trim(p_reason), voided_by = f.v_mgr, voided_at = app.now() where id = (f.inv).id;
  insert into invoice_corrections(branch_id, invoice_id, kind, reason, old_payments, sc_pwd, approved_by, done_by)
  values ((f.inv).branch_id, (f.inv).id, 'void_rebill', trim(p_reason), v_old, v_ids, f.v_mgr, f.v_actor);
  -- the table goes back to Bill out
  update table_sessions set status = 'billing', closed_at = null where id = s.id;
  update dining_tables set status = 'billing' where id = any(s.table_ids);
  return jsonb_build_object('ok', true, 'session_id', s.id);
end $$;

-- paying again after a void & re-bill reuses the table's bill
select app.patch_fn('public.settle_bill(uuid,uuid,uuid,jsonb,jsonb,uuid,text)',
  $old$  insert into bills(id, branch_id, session_id, subtotal, discount_total, vatable_sales, vat_amount, vat_exempt_sales, total)
  values (v_bill, s.branch_id, s.id, (v_tot->>'subtotal')::numeric, (v_tot->>'discount_total')::numeric, (v_tot->>'vatable_sales')::numeric,
          (v_tot->>'vat_amount')::numeric, (v_tot->>'vat_exempt_sales')::numeric, (v_tot->>'total')::numeric);$old$,
  $new$  insert into bills(id, branch_id, session_id, subtotal, discount_total, vatable_sales, vat_amount, vat_exempt_sales, total)
  values (v_bill, s.branch_id, s.id, (v_tot->>'subtotal')::numeric, (v_tot->>'discount_total')::numeric, (v_tot->>'vatable_sales')::numeric,
          (v_tot->>'vat_amount')::numeric, (v_tot->>'vat_exempt_sales')::numeric, (v_tot->>'total')::numeric)
  on conflict (session_id) do update set subtotal = excluded.subtotal, discount_total = excluded.discount_total, vatable_sales = excluded.vatable_sales,
     vat_amount = excluded.vat_amount, vat_exempt_sales = excluded.vat_exempt_sales, total = excluded.total, finalized_at = app.now()
  returning id into v_bill;$new$);
