-- ATT-PAY-1a: the day sheet for payroll — per person and business day: time in, breaks, time out, hours
-- worked, late, undertime, overtime and night-differential minutes — and same-day OT approval.
-- Rules (Kyla, Dec 12): OT = time after the shift end + unused scheduled break; breaks unpaid; no late grace;
-- leaving before the shift end = undertime; night differential = minutes worked 10 PM–6 AM. Hours only, no pesos.

create table ot_approvals (
  branch_id uuid not null references branches,
  user_id uuid not null references profiles,
  business_date date not null,
  computed_minutes integer not null,
  approved_minutes integer not null,
  status text not null check (status in ('approved','rejected')),
  reason text,
  decided_by uuid references profiles,
  decided_at timestamptz not null default app.now(),
  primary key (branch_id, user_id, business_date)
);
alter table ot_approvals enable row level security;
create policy branch_read on ot_approvals for select using (branch_id in (select app.my_branches()));
create trigger audit_ot_approvals after insert or update or delete on ot_approvals for each row execute function app.audit_trigger();

create or replace function app.day_attendance(p_branch uuid, p_user uuid, p_date date) returns jsonb
language plpgsql stable as $$
declare b record; e record; v_start timestamptz; v_brk timestamptz; v_worked numeric := 0; v_break numeric := 0; v_nd numeric := 0;
  v_first_in timestamptz; v_last_out timestamptz; v_late int; sh record; v_sched_min int; v_sched_break int;
  v_ot int; v_under int; v_unused int; v_after int; v_end timestamptz; v_open boolean := false; tz text;
  nd_a timestamptz; nd_b timestamptz; nd_c timestamptz; nd_d timestamptz; a jsonb;
begin
  select * into b from app.day_bounds(p_branch, p_date);
  select timezone into tz from branches where id = p_branch;
  -- night-differential windows touching this business day: (date 00:00–06:00) and (date 22:00–next 06:00)
  nd_a := (p_date::timestamp) at time zone tz; nd_b := (p_date + time '06:00') at time zone tz;
  nd_c := (p_date + time '22:00') at time zone tz; nd_d := ((p_date + 1) + time '06:00') at time zone tz;
  v_end := least(b.day_to, app.now());
  if app.clock_status_at(p_user, p_branch, b.day_from) = 'working' then v_start := b.day_from; end if;
  for e in select kind, occurred_at, late_minutes from time_entries where user_id = p_user and branch_id = p_branch
             and occurred_at >= b.day_from and occurred_at < b.day_to order by occurred_at, created_at loop
    if e.kind = 'in' then v_first_in := coalesce(v_first_in, e.occurred_at); v_late := coalesce(v_late, e.late_minutes); end if;
    if e.kind in ('in','break_end') then
      if e.kind = 'break_end' and v_brk is not null then v_break := v_break + extract(epoch from e.occurred_at - v_brk) / 60; v_brk := null; end if;
      v_start := coalesce(v_start, e.occurred_at);
    elsif v_start is not null then
      v_worked := v_worked + extract(epoch from e.occurred_at - v_start) / 60;
      v_nd := v_nd + greatest(0, extract(epoch from least(e.occurred_at, nd_b) - greatest(v_start, nd_a)) / 60)
                   + greatest(0, extract(epoch from least(e.occurred_at, nd_d) - greatest(v_start, nd_c)) / 60);
      v_start := null;
      if e.kind = 'break_start' then v_brk := e.occurred_at; end if;
      if e.kind = 'out' then v_last_out := e.occurred_at; end if;
    end if;
  end loop;
  if v_start is not null then   -- still working
    v_open := true;
    v_worked := v_worked + greatest(0, extract(epoch from v_end - v_start) / 60);
    v_nd := v_nd + greatest(0, extract(epoch from least(v_end, nd_b) - greatest(v_start, nd_a)) / 60)
                 + greatest(0, extract(epoch from least(v_end, nd_d) - greatest(v_start, nd_c)) / 60);
  end if;
  if v_brk is not null then v_open := true; end if;
  select min(starts_at) starts_at, max(ends_at) ends_at, sum(extract(epoch from ends_at - starts_at) / 60)::int span,
         sum(break_minutes)::int brk, string_agg(position, ', ') pos, count(*) n
    into sh from shift_schedules where user_id = p_user and branch_id = p_branch and app.business_date(p_branch, starts_at) = p_date;
  if sh.n > 0 then
    v_sched_break := sh.brk; v_sched_min := sh.span - sh.brk;
    if v_first_in is not null and v_last_out is not null and not v_open then
      v_after := greatest(0, floor(extract(epoch from v_last_out - sh.ends_at) / 60))::int;
      v_under := greatest(0, floor(extract(epoch from sh.ends_at - v_last_out) / 60))::int;
      v_unused := greatest(0, v_sched_break - round(v_break)::int);
      v_ot := v_after + v_unused;
    end if;
  end if;
  select to_jsonb(o) into a from ot_approvals o where o.branch_id = p_branch and o.user_id = p_user and o.business_date = p_date;
  return jsonb_build_object(
    'first_in', v_first_in, 'last_out', v_last_out, 'open', v_open,
    'worked_minutes', round(v_worked)::int, 'break_minutes', round(v_break)::int, 'night_minutes', round(v_nd)::int,
    'shift_start', sh.starts_at, 'shift_end', sh.ends_at, 'position', sh.pos, 'scheduled_minutes', v_sched_min, 'scheduled_break', v_sched_break,
    'late_minutes', case when sh.n > 0 then coalesce(v_late, 0) end, 'undertime_minutes', v_under,
    'ot_minutes', v_ot, 'ot_after_shift', v_after, 'ot_unused_break', v_unused,
    'ot_approval', a,
    'ot_approved_minutes', case when a is null then null when a->>'status' = 'approved' then (a->>'approved_minutes')::int else 0 end);
end $$;

create or replace function public.get_day_sheet(p_branch uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare b record;
begin
  perform app.require_role(null, p_branch, array['manager']);
  select * into b from app.day_bounds(p_branch, p_date);
  return jsonb_build_object('business_date', p_date, 'staff', coalesce((select jsonb_agg(x order by x->>'sort', x->>'full_name') from (
    select jsonb_build_object('user_id', p.id, 'full_name', p.full_name, 'role', r.role,
             'entries', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'occurred_at', e.occurred_at, 'manual', e.entered_by is not null, 'note', e.note) order by e.occurred_at)
                from time_entries e where e.user_id = p.id and e.branch_id = p_branch and e.occurred_at >= b.day_from and e.occurred_at < b.day_to), '[]'),
             'sort', coalesce((select min(starts_at)::text from shift_schedules s where s.user_id = p.id and s.branch_id = p_branch and app.business_date(p_branch, s.starts_at) = p_date), 'z'))
           || app.day_attendance(p_branch, p.id, p_date) x
      from app.primary_roles r join profiles p on p.id = r.user_id
     where r.branch_id = p_branch and p.is_active and app.is_timed(p.id, p_branch)
       and (exists (select 1 from shift_schedules s where s.user_id = p.id and s.branch_id = p_branch and app.business_date(p_branch, s.starts_at) = p_date)
         or exists (select 1 from time_entries e where e.user_id = p.id and e.branch_id = p_branch and e.occurred_at >= b.day_from and e.occurred_at < b.day_to))) q), '[]'));
end $$;

-- Manager approves (optionally a different number of minutes) or rejects a day's overtime.
create or replace function public.decide_ot(p_branch uuid, p_user uuid, p_date date, p_status text, p_minutes int default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare v_mgr uuid; d jsonb; v_min int;
begin
  v_mgr := app.require_role(null, p_branch, array['manager']);
  if p_status not in ('approved','rejected') then raise exception 'BAD_INPUT: Approve or reject.'; end if;
  d := app.day_attendance(p_branch, p_user, p_date);
  if (d->>'ot_minutes') is null then raise exception 'BAD_INPUT: No overtime to decide for this day (needs a shift and a time out).'; end if;
  v_min := case when p_status = 'rejected' then 0 else coalesce(p_minutes, (d->>'ot_minutes')::int) end;
  if v_min < 0 then raise exception 'BAD_INPUT: Minutes can''t be negative.'; end if;
  if (p_status = 'rejected' or v_min <> (d->>'ot_minutes')::int) and coalesce(trim(p_reason), '') = '' then
    raise exception 'REASON_REQUIRED: Give a reason when rejecting or changing the overtime.';
  end if;
  insert into ot_approvals(branch_id, user_id, business_date, computed_minutes, approved_minutes, status, reason, decided_by)
  values (p_branch, p_user, p_date, (d->>'ot_minutes')::int, v_min, p_status, nullif(trim(p_reason), ''), v_mgr)
  on conflict (branch_id, user_id, business_date) do update set computed_minutes = excluded.computed_minutes,
    approved_minutes = excluded.approved_minutes, status = excluded.status, reason = excluded.reason,
    decided_by = excluded.decided_by, decided_at = app.now();
  return jsonb_build_object('ok', true, 'approved_minutes', v_min);
end $$;
