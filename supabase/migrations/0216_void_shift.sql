-- SHIFT-VOID-1 (Kyla, Dec 16): a cashier shift opened by mistake (no sales, no moves) can be set aside with a reason.
-- It stays on record (its X-reading can't be deleted) but is left out of the day's forms, the whole-day shift report
-- and the recent shifts list.
alter table cash_shifts add column voided_reason text;
select app.patch_fn('public.get_day_endorsement(uuid,date)',
  $old$   where branch_id = p_branch and app.business_date(p_branch, opened_at) = p_date;$old$,
  $new$   where branch_id = p_branch and app.business_date(p_branch, opened_at) = p_date and voided_reason is null;$new$);
select app.patch_fn('public.get_day_shift_report(uuid,date)',
  $old$where branch_id = p_branch and app.business_date(p_branch, opened_at) = p_date order by opened_at loop$old$,
  $new$where branch_id = p_branch and app.business_date(p_branch, opened_at) = p_date and voided_reason is null order by opened_at loop$new$);
select app.patch_fn('public.list_recent_shifts(uuid,integer)',
  $old$from cash_shifts cs where cs.terminal_id = p_terminal_id and cs.closed_at is not null$old$,
  $new$from cash_shifts cs where cs.terminal_id = p_terminal_id and cs.closed_at is not null and cs.voided_reason is null$new$);
