-- Kyla, Dec 17.
-- DIP-SPLIT-1: the three dips are refilled separately again (5.733 g each, the dip plate's 17.2 g ÷ 3).
update items set plate_group = null where plate_group = 'Dip plate';

-- VAT-2: VAT is worked out once on the bill (12/112 of the VAT-able total), not added up line by line,
-- so ₱2,900 → VAT ₱310.71 like Loyverse (line-by-line rounding gave ₱310.74).
create or replace function app.bill_totals(p_session uuid) returns jsonb language sql stable as $$
  with t as (
    select coalesce(sum(gross_amount),0) subtotal, coalesce(sum(discount_amount),0) disc,
           coalesce(sum(vatable_sales),0) + coalesce(sum(vat_amount),0) vat_gross,
           coalesce(sum(vat_exempt_sales),0) exempt, coalesce(sum(net_amount),0) total,
           coalesce(sum(qty) filter (where discount_type_id in (select id from discount_types where kind = 'sc_pwd_vat_exempt')),0) scpwd
      from order_lines where session_id = p_session and status = 'active')
  select jsonb_build_object(
    'subtotal', subtotal, 'discount_total', disc,
    'vatable_sales', round(vat_gross / 1.12, 2), 'vat_amount', vat_gross - round(vat_gross / 1.12, 2),
    'vat_exempt_sales', exempt, 'total', total, 'sc_pwd_pax', scpwd)
  from t
$$;

-- CASH-3: Paid in / Paid out are only real cash in / out (none any more); an expense part paid from the drawer is
-- its own line, and still lowers the expected cash (it left the drawer).
select app.patch_fn('public.get_shift_report(uuid)',
  $old$'paid_in', cs.cash_in, 'paid_out', cs.cash_out,$old$,
  $new$'paid_in', cs.cash_in, 'paid_out', cs.cash_out - coalesce((select sum(m.from_drawer) from cash_moves m where m.shift_id = cs.id and m.kind = 'expense'), 0),
      'expenses_from_drawer', coalesce((select sum(m.from_drawer) from cash_moves m where m.shift_id = cs.id and m.kind = 'expense'), 0),$new$);

-- RCPT-HIST-1: every receipt of a day, with how it was paid, and the day's payments by method.
create or replace function public.list_receipts(p_branch uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v_code text;
begin
  perform app.require_role(null, p_branch, array['cashier','manager']);
  select upper(left(code, 1)) into v_code from branches where id = p_branch;
  return jsonb_build_object(
    'receipts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', i.id, 'bill_no', coalesce(v_code || '-' || lpad(i.internal_no::text, 6, '0'), i.invoice_no::text, i.manual_booklet_no),
               'issued_at', i.issued_at, 'status', i.status, 'total', i.total, 'void_reason', i.void_reason,
               'table_label', app.table_labels(s.table_ids) || coalesce(' · ' || s.check_label, ''),
               'guests', (select coalesce(sum(pax_count), 0) from session_pax sp where sp.session_id = s.id),
               'payments', (select coalesce(jsonb_agg(jsonb_build_object('method', p.method, 'amount', p.amount, 'reference_no', p.reference_no) order by p.at), '[]')
                              from payments p where p.bill_id = i.bill_id))
             order by i.issued_at desc)
        from invoices i join bills b on b.id = i.bill_id join table_sessions s on s.id = b.session_id
       where i.branch_id = p_branch and i.business_date = p_date), '[]'),
    'by_method', coalesce((
      select jsonb_object_agg(method, amt) from (
        select p.method, sum(p.amount) amt from payments p join invoices i on i.bill_id = p.bill_id
         where i.branch_id = p_branch and i.business_date = p_date and i.status = 'issued' group by p.method) q), '{}'),
    'total', coalesce((select sum(total) from invoices where branch_id = p_branch and business_date = p_date and status = 'issued'), 0),
    'count', (select count(*) from invoices where branch_id = p_branch and business_date = p_date and status = 'issued'),
    'voided', (select count(*) from invoices where branch_id = p_branch and business_date = p_date and status = 'voided'));
end $$;
