-- ATT-PAY-1b: payroll hours for a pay period, in Zion's columns — per staff member: days worked, hours
-- worked, late, undertime, approved overtime (and OT still to approve), night differential, and days / OT /
-- night hours on special and regular holidays. Hours only: Zion applies the rates.
create table holidays (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid references branches,             -- null = all branches
  holiday_date date not null,
  kind text not null check (kind in ('special','regular')),
  name text not null,
  unique (branch_id, holiday_date)
);
alter table holidays enable row level security;
create policy read_all on holidays for select using (true);
insert into holidays(branch_id, holiday_date, kind, name) values
  (null, '2026-12-08', 'special', 'Feast of the Immaculate Conception'),
  (null, '2026-12-24', 'special', 'Christmas Eve'),
  (null, '2026-12-25', 'regular', 'Christmas Day'),
  (null, '2026-12-30', 'regular', 'Rizal Day'),
  (null, '2026-12-31', 'special', 'Last day of the year'),
  (null, '2027-01-01', 'regular', 'New Year''s Day');

create or replace function public.report_payroll_hours(p_branch uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare p record; d date; a jsonb; h holidays; v_rows jsonb := '[]'; v_days jsonb := '[]';
  t_days int; t_work int; t_late int; t_under int; t_ot int; t_pend int; t_nd int;
  sp_days int; sp_ot int; sp_nd int; rg_days int; rg_ot int; rg_nd int; v_ot int; b record;
begin
  perform app.require_role(null, p_branch, array['manager']);
  if p_to < p_from or p_to - p_from > 31 then raise exception 'BAD_INPUT: Pick a pay period of up to 31 days.'; end if;
  for p in select pr.id, pr.full_name, r.role from app.primary_roles r join profiles pr on pr.id = r.user_id
            where r.branch_id = p_branch and app.is_timed(pr.id, p_branch) order by pr.full_name loop
    select * into b from app.day_bounds(p_branch, p_from);
    if not exists (select 1 from time_entries e where e.user_id = p.id and e.branch_id = p_branch
                     and e.occurred_at >= b.day_from and e.occurred_at < (select day_to from app.day_bounds(p_branch, p_to)))
       and not exists (select 1 from shift_schedules s where s.user_id = p.id and s.branch_id = p_branch
                     and app.business_date(p_branch, s.starts_at) between p_from and p_to) then continue; end if;
    t_days := 0; t_work := 0; t_late := 0; t_under := 0; t_ot := 0; t_pend := 0; t_nd := 0;
    sp_days := 0; sp_ot := 0; sp_nd := 0; rg_days := 0; rg_ot := 0; rg_nd := 0;
    d := p_from;
    while d <= p_to loop
      a := app.day_attendance(p_branch, p.id, d);
      select * into h from holidays where holiday_date = d and (branch_id is null or branch_id = p_branch) order by branch_id nulls last limit 1;
      if a->>'first_in' is not null then
        v_ot := coalesce((a->>'ot_approved_minutes')::int, 0);
        t_days := t_days + 1; t_work := t_work + (a->>'worked_minutes')::int;
        t_late := t_late + coalesce((a->>'late_minutes')::int, 0); t_under := t_under + coalesce((a->>'undertime_minutes')::int, 0);
        t_ot := t_ot + v_ot; t_nd := t_nd + coalesce((a->>'night_minutes')::int, 0);
        if coalesce((a->>'ot_minutes')::int, 0) > 0 and a->'ot_approval' = 'null'::jsonb then t_pend := t_pend + (a->>'ot_minutes')::int; end if;
        if h.kind = 'special' then sp_days := sp_days + 1; sp_ot := sp_ot + v_ot; sp_nd := sp_nd + coalesce((a->>'night_minutes')::int, 0);
        elsif h.kind = 'regular' then rg_days := rg_days + 1; rg_ot := rg_ot + v_ot; rg_nd := rg_nd + coalesce((a->>'night_minutes')::int, 0); end if;
        v_days := v_days || jsonb_build_object('date', d, 'staff', p.full_name, 'holiday', h.kind, 'first_in', a->'first_in', 'last_out', a->'last_out',
          'worked', a->'worked_minutes', 'late', a->'late_minutes', 'undertime', a->'undertime_minutes', 'ot', a->'ot_minutes',
          'ot_approved', a->'ot_approved_minutes', 'night', a->'night_minutes', 'open', a->'open');
      end if;
      h := null;
      d := d + 1;
    end loop;
    v_rows := v_rows || jsonb_build_object('staff', p.full_name, 'role', p.role, 'days', t_days, 'worked_minutes', t_work,
      'late_minutes', t_late, 'undertime_minutes', t_under, 'ot_minutes', t_ot, 'ot_pending_minutes', t_pend, 'night_minutes', t_nd,
      'special_days', sp_days, 'special_ot_minutes', sp_ot, 'special_night_minutes', sp_nd,
      'regular_days', rg_days, 'regular_ot_minutes', rg_ot, 'regular_night_minutes', rg_nd);
  end loop;
  return jsonb_build_object('rows', v_rows, 'days', v_days,
    'holidays', coalesce((select jsonb_agg(jsonb_build_object('date', holiday_date, 'kind', kind, 'name', name) order by holiday_date)
                          from holidays where holiday_date between p_from and p_to and (branch_id is null or branch_id = p_branch)), '[]'));
end $$;
