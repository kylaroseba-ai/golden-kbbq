-- RCPT-2: every first print of a receipt also prints a STORE COPY for the board (as Loyverse did).
-- The store copy never opens the drawer, isn't counted as a reprint, and isn't shown as the receipt's
-- print status. Branch setting receipt_store_copy (default on) can turn it off.

alter table print_jobs drop constraint print_jobs_kind_check;
alter table print_jobs add constraint print_jobs_kind_check check (kind in ('receipt','store_copy','shift_report','endorsement','drawer','test'));

select app.patch_fn('public.enqueue_print(uuid,uuid,text,uuid,jsonb)',
  $old$  return jsonb_build_object('id', v_id, 'open_drawer', v_drawer, 'reprint', v_reprint);$old$,
  $new$  if p_kind = 'receipt' and not v_reprint and coalesce((app.setting(p_branch, 'receipt_store_copy') #>> '{}')::boolean, true) then
    insert into print_jobs(branch_id, kind, ref_id, shift_id, payload, open_drawer, is_reprint, requested_by, created_at)
    values (p_branch, 'store_copy', p_ref_id, v_shift,
            jsonb_set(p_payload, '{lines}', '[{"t": "*** STORE COPY ***", "a": "c", "b": true}]'::jsonb || (p_payload->'lines')),
            false, false, v_actor, app.now() + interval '1 millisecond');
  end if;
  return jsonb_build_object('id', v_id, 'open_drawer', v_drawer, 'reprint', v_reprint);$new$);

-- the receipt's print status shows the customer copy only
select app.patch_fn('public.get_print_status(uuid)',
  $old$  select branch_id into v_branch from print_jobs where ref_id = p_ref_id limit 1;$old$,
  $new$  select branch_id into v_branch from print_jobs where ref_id = p_ref_id and kind <> 'store_copy' limit 1;$new$);
select app.patch_fn('public.get_print_status(uuid)',
  $old$          from print_jobs where ref_id = p_ref_id), '[]');$old$,
  $new$          from print_jobs where ref_id = p_ref_id and kind <> 'store_copy'), '[]');$new$);
