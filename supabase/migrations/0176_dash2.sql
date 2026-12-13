-- DASH-2: sales at a glance on the dashboard (like Loyverse's back office): receipts, net sales and average
-- sale for today / last 7 days / last 30 days with the change against the period before, net sales per hour
-- (today) or per day, top items, and payment methods. From issued receipts only.
create or replace function public.get_sales_overview(p_branch uuid, p_range text default 'today') returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v_days int := case p_range when 'week' then 7 when 'month' then 30 else 1 end;
  v_to date := app.business_date(p_branch); v_from date; p_from date; p_to date; tz text;
begin
  perform app.require_role(null, p_branch, array['manager']);
  if p_range not in ('today','week','month') then raise exception 'BAD_INPUT: today, week or month.'; end if;
  select timezone into tz from branches where id = p_branch;
  v_from := v_to - (v_days - 1); p_to := v_from - 1; p_from := p_to - (v_days - 1);
  return jsonb_build_object('range', p_range, 'from', v_from, 'to', v_to, 'prev_from', p_from, 'prev_to', p_to,
    'now', (select jsonb_build_object('bills', count(*), 'net', coalesce(sum(i.total), 0), 'discounts', coalesce(sum(i.discount_total), 0))
              from invoices i where i.branch_id = p_branch and i.status = 'issued' and i.business_date between v_from and v_to),
    'prev', (select jsonb_build_object('bills', count(*), 'net', coalesce(sum(i.total), 0))
              from invoices i where i.branch_id = p_branch and i.status = 'issued' and i.business_date between p_from and p_to),
    'series', case when v_days = 1 then
        coalesce((select jsonb_agg(jsonb_build_object('key', h, 'net', coalesce(x.net, 0), 'bills', coalesce(x.bills, 0)) order by h)
          from generate_series(10, 23) h left join (
            select extract(hour from i.issued_at at time zone tz)::int hr, sum(i.total) net, count(*) bills from invoices i
             where i.branch_id = p_branch and i.status = 'issued' and i.business_date = v_to group by 1) x on x.hr = h), '[]')
      else
        coalesce((select jsonb_agg(jsonb_build_object('key', d::date, 'net', coalesce(x.net, 0), 'bills', coalesce(x.bills, 0)) order by d)
          from generate_series(v_from, v_to, interval '1 day') d left join (
            select i.business_date bd, sum(i.total) net, count(*) bills from invoices i
             where i.branch_id = p_branch and i.status = 'issued' and i.business_date between v_from and v_to group by 1) x on x.bd = d::date), '[]')
      end,
    'top_items', coalesce((select jsonb_agg(t order by (t->>'net')::numeric desc) from (
        select jsonb_build_object('name', m.name, 'qty', sum(o.qty), 'net', sum(o.net_amount)) t
          from invoices i join bills b on b.id = i.bill_id join order_lines o on o.session_id = b.session_id and o.status = 'active'
          join menu_items m on m.id = o.menu_item_id
         where i.branch_id = p_branch and i.status = 'issued' and i.business_date between v_from and v_to
         group by m.name order by sum(o.net_amount) desc limit 8) q), '[]'),
    'payments', coalesce((select jsonb_object_agg(method, amt) from (
        select p.method, sum(p.amount) amt from invoices i join payments p on p.bill_id = i.bill_id
         where i.branch_id = p_branch and i.status = 'issued' and i.business_date between v_from and v_to group by p.method) q), '{}'));
end $$;
