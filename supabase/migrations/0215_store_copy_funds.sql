-- Kyla, Dec 16:
-- RCPT-3  customers don't take a receipt (they get the bill slip before bill-out), so a paid bill prints ONE copy,
--         marked STORE COPY, for the board. It still opens the drawer for cash. A reprint (a customer who asks for a
--         receipt) prints the normal receipt. Branch setting receipt_store_only.
-- FUNDS-1 opening a shift pre-fills the change fund and petty cash (Taft: ₱2,100 and ₱1,000).
select app.patch_fn('public.enqueue_print(uuid,uuid,text,uuid,jsonb)',
  $old$  insert into print_jobs(branch_id, kind, ref_id, shift_id, payload, open_drawer, is_reprint, requested_by)
  values (p_branch, p_kind, p_ref_id, v_shift, p_payload, v_drawer, v_reprint, v_actor) returning id into v_id;
  if p_kind = 'receipt' and not v_reprint and coalesce((app.setting(p_branch, 'receipt_store_copy') #>> '{}')::boolean, true) then$old$,
  $new$  if p_kind = 'receipt' and not v_reprint and coalesce((app.setting(p_branch, 'receipt_store_only') #>> '{}')::boolean, false) then
    p_payload := jsonb_set(p_payload, '{lines}', '[{"t": "*** STORE COPY ***", "a": "c", "b": true}]'::jsonb || (p_payload->'lines'));
  end if;
  insert into print_jobs(branch_id, kind, ref_id, shift_id, payload, open_drawer, is_reprint, requested_by)
  values (p_branch, p_kind, p_ref_id, v_shift, p_payload, v_drawer, v_reprint, v_actor) returning id into v_id;
  if p_kind = 'receipt' and not v_reprint and coalesce((app.setting(p_branch, 'receipt_store_copy') #>> '{}')::boolean, true)
     and not coalesce((app.setting(p_branch, 'receipt_store_only') #>> '{}')::boolean, false) then$new$);
update branches set settings = settings || '{"receipt_store_only": true, "default_change_fund": 2100, "default_petty_cash_fund": 1000}'::jsonb
 where name ilike '%taft%';
