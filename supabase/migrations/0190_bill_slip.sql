-- BILL-SLIP-1: "Print bill" — a bill slip on the receipt printer before bill-out (like a bill-out card).
-- Not a receipt: no drawer, no sale, the table stays open. Servers may print it too (it prints at the counter).
alter table print_jobs drop constraint print_jobs_kind_check;
alter table print_jobs add constraint print_jobs_kind_check check (kind in ('receipt','store_copy','bill','shift_report','endorsement','drawer','test'));

select app.patch_fn('public.enqueue_print(uuid,uuid,text,uuid,jsonb)',
  $old$  v_actor := app.require_role(p_token, p_branch, array['cashier','manager']);
  if p_kind not in ('receipt','shift_report','endorsement','test') then raise exception 'BAD_INPUT: Unknown printout.'; end if;$old$,
  $new$  v_actor := app.require_role(p_token, p_branch, case when p_kind = 'bill' then array['cashier','manager','server'] else array['cashier','manager'] end);
  if p_kind not in ('receipt','bill','shift_report','endorsement','test') then raise exception 'BAD_INPUT: Unknown printout.'; end if;
  if p_kind = 'bill' and not exists (select 1 from table_sessions where id = p_ref_id and branch_id = p_branch and status in ('open','billing')) then
    raise exception 'NOT_FOUND: This table is not open.';
  end if;$new$);
