-- SCHED-1: import one week from Taft's schedule Excel. The browser reads the file and sends the shifts;
-- this replaces the week's shifts in one step (shifts that already have a time-in keep theirs).
create or replace function public.import_schedule_week(p_token uuid, p_branch uuid, p_week_start date, p_rows jsonb, p_replace boolean default true)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare v_mgr uuid; x jsonb; v_user uuid; v_from timestamptz; v_to timestamptz; n_del int := 0; n_ins int := 0; v_skip jsonb := '[]';
begin
  v_mgr := app.require_role(p_token, p_branch, array['manager']);
  if extract(isodow from p_week_start) <> 1 then raise exception 'BAD_INPUT: The week must start on a Monday.'; end if;
  if p_replace then
    delete from shift_schedules s
     where s.branch_id = p_branch and app.business_date(p_branch, s.starts_at) between p_week_start and p_week_start + 6
       and not exists (select 1 from time_entries e where e.schedule_id = s.id);
    get diagnostics n_del = row_count;
  end if;
  for x in select value from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    v_user := (x->>'user_id')::uuid; v_from := (x->>'starts_at')::timestamptz; v_to := (x->>'ends_at')::timestamptz;
    if app.role_of(v_user, p_branch) is null then
      v_skip := v_skip || jsonb_build_object('user_id', v_user, 'starts_at', v_from, 'why', 'Not on this branch'); continue;
    end if;
    if v_to <= v_from or app.business_date(p_branch, v_from) not between p_week_start and p_week_start + 6 then
      v_skip := v_skip || jsonb_build_object('user_id', v_user, 'starts_at', v_from, 'why', 'Outside the week'); continue;
    end if;
    if exists (select 1 from shift_schedules where user_id = v_user and branch_id = p_branch and starts_at < v_to and ends_at > v_from) then
      v_skip := v_skip || jsonb_build_object('user_id', v_user, 'starts_at', v_from, 'why', 'Already has a shift then'); continue;
    end if;
    insert into shift_schedules(branch_id, user_id, starts_at, ends_at, break_minutes, position, notes, created_by)
    values (p_branch, v_user, v_from, v_to, coalesce((x->>'break_minutes')::int, 60), nullif(x->>'position', ''), 'Imported from the schedule Excel', v_mgr);
    n_ins := n_ins + 1;
  end loop;
  return jsonb_build_object('deleted', n_del, 'imported', n_ins, 'skipped', v_skip);
end $$;
