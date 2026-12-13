-- RECHECK-1: re-read a day's flagged ZKTeco scans with the current rules (ZK-BREAK-1). Manager only.
-- Each flagged scan is taken out and brought in again in time order; existing time entries and recorded
-- scans are never changed. A scan older than entries already on record stays flagged (add it by hand).
alter table zk_scans drop constraint zk_scans_source_check;
alter table zk_scans add constraint zk_scans_source_check check (source in ('bridge','usb','recheck'));

select app.patch_fn('public.import_scans(jsonb,text,uuid)',
  $old$  elsif p_source = 'usb' then$old$,
  $new$  elsif p_source in ('usb','recheck') then$new$);

create or replace function public.recheck_scans(p_branch uuid, p_date date) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare b record; v_scans jsonb; n int; r jsonb;
begin
  perform app.require_role(null, p_branch, array['manager']);
  select * into b from app.day_bounds(p_branch, p_date);
  select coalesce(jsonb_agg(jsonb_build_object('zk_number', zk_number, 'scanned_at', scanned_at, 'punch', punch) order by scanned_at), '[]'), count(*)
    into v_scans, n
    from zk_scans where branch_id = p_branch and result = 'flagged' and scanned_at >= b.day_from and scanned_at < b.day_to;
  if n = 0 then return jsonb_build_object('rechecked', 0, 'recorded', 0, 'flagged', 0); end if;
  delete from zk_scans where branch_id = p_branch and result = 'flagged' and scanned_at >= b.day_from and scanned_at < b.day_to;
  r := public.import_scans(v_scans, 'recheck', p_branch);
  return jsonb_build_object('rechecked', n, 'recorded', r->'recorded', 'flagged', r->'flagged');
end $$;
