-- ZK-CLOSE-1: forgotten time-outs are closed every night, and a repeat scan after going home isn't a break.
-- 1. close_open_days(): for anyone whose day is still open after the business day ended, a time-out at their
--    shift end (or last entry), marked "set by system", with a manager notification (app.close_stale_day).
--    Run by a nightly job at 4:10 AM Manila (Supabase only), so the board and Day sheet are right in the morning.
-- 2. A scan within 60 minutes after a time-out in the last 30 minutes of the shift (or after it) is a repeat,
--    e.g. the scan reaching the system the next morning after a manager already entered the time-out.

create or replace function public.close_open_days() returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare r record; n int := 0;
begin
  for r in select distinct e.user_id, e.branch_id from time_entries e
            where e.occurred_at > app.now() - interval '3 days'
              and app.clock_status(e.user_id, e.branch_id) <> 'off' loop
    if app.close_stale_day(r.user_id, r.branch_id, app.now(), null) then n := n + 1; end if;
  end loop;
  return jsonb_build_object('closed', n);
end $$;
revoke execute on function public.close_open_days() from public;

create or replace function app.is_going_home_repeat(p_user uuid, p_branch uuid, p_at timestamptz) returns boolean
language plpgsql stable as $$
declare e time_entries; v_end timestamptz;
begin
  select * into e from time_entries where user_id = p_user and branch_id = p_branch and occurred_at < p_at
   order by occurred_at desc, created_at desc limit 1;
  if e.id is null or e.kind <> 'out' or p_at > e.occurred_at + interval '60 minutes' then return false; end if;
  select max(ends_at) into v_end from shift_schedules where user_id = p_user and branch_id = p_branch
     and app.business_date(p_branch, starts_at) = app.business_date(p_branch, e.occurred_at);
  return v_end is not null and e.occurred_at >= v_end - interval '30 minutes';
end $$;

select app.patch_fn('public.import_scans(jsonb,text,uuid)',
  $old$        v_result := 'duplicate'; v_note := 'Scanned again within 10 minutes.';
$old$,
  $new$        v_result := 'duplicate'; v_note := 'Scanned again within 10 minutes.';
      elsif app.is_going_home_repeat(v_user, v_branch, v_at) then
        v_result := 'duplicate'; v_note := 'Scanned again after timing out at the end of the shift.';
$new$);
