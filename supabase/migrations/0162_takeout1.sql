-- TAKEOUT-1: take-out orders without using a dining table. Each take-out is a session on a hidden
-- "Take-out N" slot (reused when free), sales channel take_out, no package or timer, with the ₱15 take-out
-- container added automatically. Ordering, billing, receipts, stock and kitchen tickets work as for a table.
-- (Sets can already be ordered any time — LUNCH-1; only items marked "lunch only" are limited.)
alter table dining_tables add column is_takeout boolean not null default false;
alter table table_sessions drop constraint table_sessions_sales_channel_check;
alter table table_sessions add constraint table_sessions_sales_channel_check check (sales_channel in ('walk_in','reservation','delivery','take_out'));

create or replace function public.open_takeout(p_client_uuid uuid, p_token uuid, p_branch uuid, p_session_id uuid, p_name text default null)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare v_actor uuid; v_tid uuid; v_n int; v_reg uuid; v_cont uuid; s table_sessions; v_label text; r jsonb := app.idem_get(p_client_uuid);
begin
  if r is not null then return r; end if;
  v_actor := app.require_role(p_token, p_branch, array['server','cashier','manager']);
  select t.id into v_tid from dining_tables t
   where t.branch_id = p_branch and t.is_takeout and t.is_active
     and not exists (select 1 from table_sessions x where x.branch_id = p_branch and x.status in ('open','billing') and t.id = any(x.table_ids))
   order by t.sort_order limit 1 for update skip locked;
  if v_tid is null then
    select count(*) + 1 into v_n from dining_tables where branch_id = p_branch and is_takeout;
    insert into dining_tables(branch_id, label, seats, zone, sort_order, is_takeout, status)
    values (p_branch, 'Take-out ' || v_n, 0, 'Take-out', 1000 + v_n, true, 'free') returning id into v_tid;   -- 0 seats: not booking capacity
  end if;
  update dining_tables set status = 'free' where id = v_tid;
  select id into v_reg from discount_types where branch_id = p_branch and kind = 'none' and is_active order by sort_order limit 1;
  perform public.open_session(gen_random_uuid(), p_token, p_branch, p_session_id, array[v_tid], null,
    jsonb_build_array(jsonb_build_object('discount_type_id', v_reg, 'pax_count', 1)), null, null, null);
  update table_sessions set sales_channel = 'take_out', notes = nullif(trim(coalesce(p_name, '')), '') where id = p_session_id returning * into s;
  select id into v_cont from menu_items where branch_id = p_branch and is_active and item_type = 'fee' and name ilike 'take-out container' limit 1;
  if v_cont is not null then perform app.add_order_line(s, v_cont, 1, null, v_actor, app.now(), null, null, null); end if;
  select label into v_label from dining_tables where id = v_tid;
  return app.idem_put(p_client_uuid, p_branch, 'open_takeout', jsonb_build_object('id', s.id, 'label', v_label));
end $$;

-- the floor lists take-out slots separately (only while they have an order)
select app.patch_fn('public.get_floor(uuid)',
  $old$      'id', t.id, 'label', t.label, 'seats', t.seats,$old$,
  $new$      'id', t.id, 'label', t.label, 'is_takeout', t.is_takeout, 'seats', t.seats,$new$);
select app.patch_fn('public.get_floor(uuid)',
  $old$          'table_label', app.table_labels(s.table_ids),$old$,
  $new$          'table_label', app.table_labels(s.table_ids), 'customer', s.notes, 'sales_channel', s.sales_channel,$new$);

-- a paid take-out frees its slot (no "tap when cleaned")
create or replace function app.takeout_never_dirty() returns trigger language plpgsql as $$
begin
  if new.is_takeout and new.status = 'dirty' then new.status := 'free'; end if;
  return new;
end $$;
create trigger takeout_never_dirty before update of status on dining_tables for each row execute function app.takeout_never_dirty();

-- Sales summary: dine-in vs take-out
select app.patch_fn('app.report_sales_summary__impl(uuid,date,date)',
  $old$    'pax_by_type', coalesce($old$,
  $new$    'by_channel', coalesce((select jsonb_object_agg(ch, jsonb_build_object('bills', n, 'net', amt)) from (
      select case when s.sales_channel = 'take_out' then 'take_out' else 'dine_in' end ch, count(distinct s.id) n, coalesce(sum(i.total), 0) amt
        from table_sessions s join bills b on b.session_id = s.id join invoices i on i.bill_id = b.id and i.status = 'issued'
       where s.branch_id = p_branch and s.business_date between p_from and p_to group by 1) x), '{}'),
    'pax_by_type', coalesce($new$);

-- take-out isn't counted as guests (average per guest stays a dine-in figure)
select app.patch_fn('app.report_sales_summary__impl(uuid,date,date)',
  $old$where s2.branch_id = p_branch and s2.business_date = s.business_date and s2.status = 'closed'$old$,
  $new$where s2.branch_id = p_branch and s2.business_date = s.business_date and s2.status = 'closed' and s2.sales_channel <> 'take_out'$new$);
select app.patch_fn('app.report_sales_summary__impl(uuid,date,date)',
  $old$join table_sessions s on s.id = p.session_id where s.branch_id = p_branch and s.business_date between p_from and p_to and s.status = 'closed'$old$,
  $new$join table_sessions s on s.id = p.session_id where s.branch_id = p_branch and s.business_date between p_from and p_to and s.status = 'closed' and s.sales_channel <> 'take_out'$new$);

