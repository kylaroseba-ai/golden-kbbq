-- TEST only. Taft's daily sales sheets as closed bills, so the Sales report can be checked against the Excel.
-- Each sheet row (one table) → a closed session, its lines, bill, internal receipt and payment. No stock is deducted
-- (the opening stock is the Oct 29 count). A day already imported is skipped.
do $do$
declare d jsonb := :DATA; v_branch uuid; v_tz text; v_vat boolean; dy jsonb; bl jsonb; l jsonb; k int;
  v_menu jsonb; v_disc jsonb; v_kind jsonb; v_tables jsonb; v_first uuid; v_pkg uuid; v_unli uuid;
  v_sess uuid; v_bill uuid; v_at timestamptz; v_date date; v_mid uuid; v_did uuid;
  g numeric; nt numeric; vt numeric; vat numeric; ex numeric;
  s_g numeric; s_d numeric; s_vt numeric; s_vat numeric; s_ex numeric; v_days int := 0; v_bills int := 0;
  c_note constant text := 'Imported from Taft daily sales sheet';
begin
  select id, timezone into v_branch, v_tz from branches where code = 'TAFT';
  v_vat := coalesce((app.setting(v_branch, 'vat_registered'))::boolean, false);
  select jsonb_object_agg(name, id) into v_menu from (select distinct on (name) name, id from menu_items where branch_id = v_branch order by name, is_active desc) m;
  select jsonb_object_agg(name, id), jsonb_object_agg(name, kind) into v_disc, v_kind from discount_types where branch_id = v_branch;
  select jsonb_object_agg(label, id) into v_tables from dining_tables where branch_id = v_branch and is_active;
  select id into v_first from dining_tables where branch_id = v_branch and is_active order by sort_order limit 1;
  v_unli := (v_menu->>'Unlimited Korean Grill')::uuid;

  for dy in select * from jsonb_array_elements(d->'days') loop
    v_date := (dy->>'date')::date;
    continue when exists (select 1 from table_sessions where branch_id = v_branch and business_date = v_date and notes = c_note);
    v_days := v_days + 1; k := 0;
    for bl in select * from jsonb_array_elements(dy->'bills') loop
      k := k + 1;
      -- the sheets have no real times: spread the day's tables from 11:00, 20 minutes apart
      v_at := (v_date + coalesce((bl->>'time')::time, time '11:00' + make_interval(mins => least(k - 1, 33) * 20))) at time zone v_tz;
      v_pkg := case when exists (select 1 from jsonb_array_elements(bl->'lines') x where x->>'menu' = 'Unlimited Korean Grill') then v_unli end;
      v_sess := gen_random_uuid();
      insert into table_sessions(id, branch_id, business_date, table_ids, package_id, opened_at, status, closed_at, notes)
      values (v_sess, v_branch, v_date, array[coalesce((v_tables->>(bl->>'table'))::uuid, v_first)], v_pkg, v_at, 'closed',
              v_at + interval '90 minutes', c_note);

      -- pax by discount type (unli lines); tables with only sets/add-ons count their # of pax as regular
      insert into session_pax(branch_id, session_id, discount_type_id, menu_item_id, pax_count)
      select v_branch, v_sess, (v_disc->>(x->>'disc'))::uuid, v_unli, sum((x->>'qty')::numeric)::int
        from jsonb_array_elements(bl->'lines') x where x->>'menu' = 'Unlimited Korean Grill' group by x->>'disc'
      having sum((x->>'qty')::numeric) > 0;
      if v_pkg is null and (bl->>'pax')::int > 0 then
        insert into session_pax(branch_id, session_id, discount_type_id, pax_count) values (v_branch, v_sess, (v_disc->>'Regular')::uuid, (bl->>'pax')::int);
      end if;

      s_g := 0; s_d := 0; s_vt := 0; s_vat := 0; s_ex := 0;
      for l in select * from jsonb_array_elements(bl->'lines') loop
        v_mid := (v_menu->>(l->>'menu'))::uuid;
        if v_mid is null then raise exception 'Menu item % missing — run taft_setup.sql first', l->>'menu'; end if;
        v_did := (v_disc->>(l->>'disc'))::uuid;
        g := round((l->>'full')::numeric * (l->>'qty')::numeric, 2);
        nt := round((l->>'price')::numeric * (l->>'qty')::numeric, 2);           -- what the sheet charged
        if v_kind->>(l->>'disc') = 'sc_pwd_vat_exempt' then vt := 0; vat := 0; ex := nt;
        elsif v_vat then vat := round(nt / 1.12 * 0.12, 2); vt := nt - vat; ex := 0;
        else vt := 0; vat := 0; ex := nt; end if;
        insert into order_lines(branch_id, session_id, menu_item_id, qty, unit_price, discount_type_id, gross_amount, discount_amount,
          net_amount, vatable_sales, vat_amount, vat_exempt_sales, occurred_at)
        values (v_branch, v_sess, v_mid, (l->>'qty')::numeric, (l->>'full')::numeric, v_did, g, g - nt, nt, vt, vat, ex, v_at + interval '5 minutes');
        s_g := s_g + g; s_d := s_d + (g - nt); s_vt := s_vt + vt; s_vat := s_vat + vat; s_ex := s_ex + ex;
      end loop;

      -- the bill total is the cash-in amount written on the sheet
      insert into bills(branch_id, session_id, subtotal, discount_total, vatable_sales, vat_amount, vat_exempt_sales, total, printed_count, finalized_at)
      values (v_branch, v_sess, s_g, s_d, s_vt, s_vat, s_ex, (bl->>'cash_in')::numeric, 1, v_at + interval '85 minutes')
      returning id into v_bill;
      insert into invoices(branch_id, bill_id, issued_at, business_date, vatable_sales, vat_amount, vat_exempt_sales, discount_total, total)
      values (v_branch, v_bill, v_at + interval '88 minutes', v_date, s_vt, s_vat, s_ex, s_d, (bl->>'cash_in')::numeric);
      if (bl->>'cash_in')::numeric > 0 then
        insert into payments(branch_id, bill_id, method, amount, at)
        values (v_branch, v_bill, bl->>'method', (bl->>'cash_in')::numeric, v_at + interval '88 minutes');
      end if;
      v_bills := v_bills + 1;
    end loop;
  end loop;
  raise notice 'Sales history: % days, % bills imported', v_days, v_bills;
end $do$;
