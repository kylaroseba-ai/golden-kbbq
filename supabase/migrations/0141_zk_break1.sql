-- ZK-BREAK-1: the Taft ZKTeco only offers Check-In / Check-Out (and OT keys), and staff use
-- Check-Out / Check-In for their breaks. Scans are now read by the person's status, not the key:
--   not timed in → time in · working → time out · on a break (tablet) → end of break
--   timed out earlier the same business day and scans again → that time-out becomes the start of a
--   break and this scan ends it (never marked late).
-- While someone is out after a check-out, boards show "Checked out · may be on break"; after their
-- scheduled break (+10 min) it shows "Didn't come back from break". A check-out in the last 30 minutes
-- of the shift (or after it) counts as going home. No grace period for late (owner's rule).

create or replace function app.attendance_defaults() returns jsonb language sql immutable as $$
  select jsonb_build_object('late_grace_minutes', 0, 'absent_after_minutes', 60)
$$;

-- If the person's last entry before p_at is a time-out from the same business day, turn it into the
-- start of a break and return its id (the caller then records the end of the break at p_at).
create or replace function app.reopen_break(p_user uuid, p_branch uuid, p_at timestamptz) returns uuid
language plpgsql as $$
declare e time_entries;
begin
  select * into e from time_entries where user_id = p_user and branch_id = p_branch and occurred_at < p_at
   order by occurred_at desc, created_at desc limit 1;
  if e.id is null or e.kind <> 'out' or app.business_date(p_branch, e.occurred_at) <> app.business_date(p_branch, p_at) then
    return null;
  end if;
  update time_entries set kind = 'break_start',
         note = coalesce(e.note || ' · ', '') || 'Read as a break: came back the same day'
   where id = e.id;
  return e.id;
end $$;

-- "Checked out · may be on break": the person's last entry is a time-out today that isn't the end of
-- their shift. overdue = longer than the scheduled break + 10 minutes.
create or replace function app.away_info(p_user uuid, p_branch uuid) returns jsonb
language plpgsql stable as $$
declare e time_entries; sh shift_schedules;
begin
  select * into e from time_entries where user_id = p_user and branch_id = p_branch
   order by occurred_at desc, created_at desc limit 1;
  if e.id is null or e.kind <> 'out' or app.business_date(p_branch, e.occurred_at) <> app.business_date(p_branch) then
    return null;
  end if;
  select * into sh from shift_schedules where user_id = p_user and branch_id = p_branch
     and starts_at <= e.occurred_at and app.business_date(p_branch, starts_at) = app.business_date(p_branch, e.occurred_at)
   order by starts_at desc limit 1;
  if sh.id is not null and e.occurred_at >= sh.ends_at - interval '30 minutes' then return null; end if;   -- went home
  return jsonb_build_object('since', e.occurred_at, 'break_minutes', sh.break_minutes,
    'overdue', sh.id is not null and app.now() > e.occurred_at + make_interval(mins => sh.break_minutes + 10));
end $$;

-- ZKTeco scans: by status, not by key. A second scan within 10 minutes is a repeat.
select app.patch_fn('public.import_scans(jsonb,text,uuid)',
  $old$  v_last timestamptz; v_result text;$old$,
  $new$  v_last timestamptz; v_result text; v_pressed text; v_reopened uuid;$new$);
select app.patch_fn('public.import_scans(jsonb,text,uuid)',
  $old$      if v_last is not null and v_at >= v_last and v_at < v_last + interval '2 minutes' then
        v_result := 'duplicate'; v_note := 'Scanned again within 2 minutes.';
      elsif v_kind is null then
        v_result := 'flagged'; v_note := 'Unknown key on the time clock (state ' || coalesce(v_punch::text, '—') || ').';
      elsif v_kind = 'in' and v_status <> 'off' then
        v_result := 'flagged'; v_note := 'Check-in, but already timed in.';
      elsif v_kind = 'break_start' and v_status <> 'working' then
        v_result := 'flagged'; v_note := 'Break-out, but not timed in.';
      elsif v_kind = 'break_end' and v_status <> 'on_break' then
        v_result := 'flagged'; v_note := 'Break-in (end break), but no break was started.';
      elsif v_kind = 'out' and v_status = 'off' then
        v_result := 'flagged'; v_note := 'Check-out, but not timed in.';
$old$,
  $new$      if v_last is not null and v_at >= v_last and v_at < v_last + interval '10 minutes' then
        v_result := 'duplicate'; v_note := 'Scanned again within 10 minutes.';
$new$);
select app.patch_fn('public.import_scans(jsonb,text,uuid)',
  $old$        if v_kind = 'out' and v_status = 'on_break' then
          insert into time_entries(branch_id, user_id, kind, occurred_at, device_id, note)
          values (v_branch, v_user, 'break_end', v_at, v_dev, 'ZKTeco: check-out during a break ends the break');
        end if;
$old$,
  $new$        v_pressed := case v_punch when 0 then 'Check-In' when 1 then 'Check-Out' when 4 then 'OT-In' when 5 then 'OT-Out'
                                  when 2 then 'Break-Out' when 3 then 'Break-In' else 'key ' || coalesce(v_punch::text, '—') end;
        v_kind := case v_status when 'working' then 'out' when 'on_break' then 'break_end' else 'in' end;
        v_reopened := null;
        if v_kind = 'in' then
          v_reopened := app.reopen_break(v_user, v_branch, v_at);
          if v_reopened is not null then v_kind := 'break_end'; end if;
        end if;
        v_note := 'Pressed ' || v_pressed || '; read as ' ||
          case v_kind when 'in' then 'time in' when 'out' then 'time out (or start of a break)'
                      when 'break_end' then 'back from break' else v_kind end || '.';
$new$);

-- Tablet / phone "Time in" after a same-day time-out is "Back from break".
select app.patch_fn('public.clock_event(uuid,uuid,uuid,text,timestamptz,text)',
  $old$  -- timing out from a break ends the break first$old$,
  $new$  if p_kind = 'in' and app.reopen_break(v_actor, p_branch, v_at) is not null then p_kind := 'break_end'; end if;
  -- timing out from a break ends the break first$new$);

-- Boards and "My time" show who may be on a break.
select app.patch_fn('public.get_my_time(uuid,uuid)',
  $old$    'status', app.clock_status(v_user, p_branch),$old$,
  $new$    'status', app.clock_status(v_user, p_branch),
    'away', app.away_info(v_user, p_branch),$new$);
select app.patch_fn('app.get_live_shifts__impl(uuid,date)',
  $old$      'clock', app.clock_status(p.id, p_branch),$old$,
  $new$      'clock', app.clock_status(p.id, p_branch),
      'away', case when v_date = app.business_date(p_branch) then app.away_info(p.id, p_branch) end,$new$);
select app.patch_fn('app.get_live_shifts__impl(uuid,date)',
  $old$           when (x->>'timed_in_today')::boolean then 'done'$old$,
  $new$           when jsonb_typeof(x->'away') = 'object' then case when (x->'away'->>'overdue')::boolean then 'away_overdue' else 'away' end
           when (x->>'timed_in_today')::boolean then 'done'$new$);
select app.patch_fn('app.get_live_shifts__impl(uuid,date)',
  $old$      'on_break', (select count(*) from jsonb_array_elements(v_rows) x where x->>'clock' = 'on_break'),$old$,
  $new$      'on_break', (select count(*) from jsonb_array_elements(v_rows) x where x->>'clock' = 'on_break'),
      'away', (select count(*) from jsonb_array_elements(v_rows) x where x->>'status' in ('away','away_overdue')),$new$);
