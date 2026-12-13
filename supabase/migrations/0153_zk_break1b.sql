-- ZK-BREAK-1b: a forgotten time-out no longer spills into the next day, and missing scans are filled in
-- where they fit.
-- 1. If someone's last entry is from an earlier business day and still open (working / on a break), their
--    next scan or tablet "Time in" first closes that day: a time-out at their scheduled shift end (or at their
--    last entry if later / no shift), marked for the manager to check, with a notification.
-- 2. A scan is only "older than entries on record" if those entries are on the same business day. A first scan
--    of the day that comes before entries that don't start with a time-in becomes the day's time-in.

create or replace function app.close_stale_day(p_user uuid, p_branch uuid, p_at timestamptz, p_dev uuid) returns boolean
language plpgsql as $$
declare e time_entries; v_end timestamptz; v_close timestamptz; v_name text;
begin
  select * into e from time_entries where user_id = p_user and branch_id = p_branch and occurred_at < p_at
   order by occurred_at desc, created_at desc limit 1;
  if e.id is null or e.kind = 'out' or app.business_date(p_branch, e.occurred_at) >= app.business_date(p_branch, p_at) then return false; end if;
  select max(ends_at) into v_end from shift_schedules where user_id = p_user and branch_id = p_branch
     and app.business_date(p_branch, starts_at) = app.business_date(p_branch, e.occurred_at);
  v_close := greatest(e.occurred_at, least(coalesce(v_end, e.occurred_at), p_at - interval '1 second'));
  if e.kind = 'break_start' then
    insert into time_entries(branch_id, user_id, kind, occurred_at, device_id, note)
    values (p_branch, p_user, 'break_end', v_close, p_dev, 'No time out — closed by the system; check it');
  end if;
  insert into time_entries(branch_id, user_id, kind, occurred_at, device_id, note)
  values (p_branch, p_user, 'out', v_close, p_dev,
          'No time out — closed by the system at ' || case when v_end is not null and v_close = v_end then 'the shift end' else 'the last scan' end || '; check it');
  select full_name into v_name from profiles where id = p_user;
  perform app.notify(p_branch, array['manager'], 'scan_flagged', v_name || ' didn''t time out on ' || to_char(app.business_date(p_branch, e.occurred_at), 'FMMon FMDD'),
    'Closed at ' || to_char(v_close at time zone 'Asia/Manila', 'FMHH12:MI AM') || ' by the system. Correct it in Time clock → Team if needed.', 'profiles', p_user);
  return true;
end $$;

-- the first scan of a day, before entries that don't start with a time-in (e.g. a flagged time-in re-checked later)
create or replace function app.is_missing_time_in(p_user uuid, p_branch uuid, p_at timestamptz) returns boolean
language plpgsql stable as $$
declare b record; f time_entries;
begin
  select * into b from app.day_bounds(p_branch, app.business_date(p_branch, p_at));
  if exists (select 1 from time_entries where user_id = p_user and branch_id = p_branch and occurred_at >= b.day_from and occurred_at < p_at) then return false; end if;
  select * into f from time_entries where user_id = p_user and branch_id = p_branch and occurred_at > p_at and occurred_at < b.day_to
   order by occurred_at, created_at limit 1;
  return f.id is not null and f.kind <> 'in';
end $$;

select app.patch_fn('public.import_scans(jsonb,text,uuid)',
  $old$v_pressed text; v_reopened uuid;$old$,
  $new$v_pressed text; v_reopened uuid; v_closed boolean;$new$);
select app.patch_fn('public.import_scans(jsonb,text,uuid)',
  $old$      elsif exists (select 1 from time_entries where user_id = v_user and branch_id = v_branch and occurred_at > v_at) then$old$,
  $new$      elsif exists (select 1 from time_entries where user_id = v_user and branch_id = v_branch and occurred_at > v_at
                      and app.business_date(v_branch, occurred_at) = app.business_date(v_branch, v_at))
            and not app.is_missing_time_in(v_user, v_branch, v_at) then$new$);
select app.patch_fn('public.import_scans(jsonb,text,uuid)',
  $old$        v_pressed := case v_punch when 0$old$,
  $new$        v_closed := app.close_stale_day(v_user, v_branch, v_at, v_dev);
        if v_closed then v_status := 'off'; end if;
        v_pressed := case v_punch when 0$new$);

-- tablet / phone: same for "Time in" the next day
select app.patch_fn('public.clock_event(uuid,uuid,uuid,text,timestamptz,text)',
  $old$  v_status := app.clock_status(v_actor, p_branch);$old$,
  $new$  if app.close_stale_day(v_actor, p_branch, v_at, (select id from devices where auth_user_id = auth.uid())) then
    if p_kind <> 'in' then
      return app.idem_put(p_client_uuid, p_branch, 'clock_event', jsonb_build_object('status', 'off', 'closed_yesterday', true,
        'message', 'You didn''t time out last time — it was closed for you. Tap Time in to start today.'));
    end if;
  end if;
  v_status := app.clock_status(v_actor, p_branch);$new$);
