-- JD's fixes after testing (Dec 12).

-- JD-2: drinks go to the Dispatch checklist (dispatch records the drinks inventory)
update menu_items m set needs_kitchen = true, station = 'dispatch' from branches b
 where b.id = m.branch_id and b.name ilike '%taft%' and m.item_type = 'drink';

-- JD-3: once the kitchen or dispatch marks an item served, nobody can void it from the bill (owners included)
select app.patch_fn('public.void_order_line(uuid,uuid,text,uuid)',
  $old$  if v_served then
    v_mgr := app.override_by(p_token, p_override, ol.branch_id);
    if v_mgr is null then raise exception 'NEEDS_MANAGER: Already served — manager PIN needed.'; end if;
  else$old$,
  $new$  if v_served then
    raise exception 'SERVED: Already served by the kitchen or dispatch — it can''t be removed from the bill.';
  else$new$);

-- JD-4: the 2-hour unli timer starts 10 minutes after the table opens (time to set up the charcoal)
select app.patch_fn('public.open_session(uuid,uuid,uuid,uuid,uuid[],uuid,jsonb,uuid,timestamptz,uuid)',
  $old$v_timer int; v_cut int;$old$, $new$v_timer int; v_cut int; v_grace int;$new$);
select app.patch_fn('public.open_session(uuid,uuid,uuid,uuid,uuid[],uuid,jsonb,uuid,timestamptz,uuid)',
  $old$    v_cut := (app.setting(p_branch, 'last_refill_cutoff_minutes_before_end'))::int;$old$,
  $new$    v_cut := (app.setting(p_branch, 'last_refill_cutoff_minutes_before_end'))::int;
    v_grace := coalesce((app.setting(p_branch, 'unli_timer_grace_minutes') #>> '{}')::int, 0);$new$);
select app.patch_fn('public.open_session(uuid,uuid,uuid,uuid,uuid[],uuid,jsonb,uuid,timestamptz,uuid)',
  $old$v_timer, v_at + make_interval(mins => v_timer), v_at + make_interval(mins => v_timer - v_cut),$old$,
  $new$v_timer, v_at + make_interval(mins => v_timer + coalesce(v_grace, 0)), v_at + make_interval(mins => v_timer + coalesce(v_grace, 0) - v_cut),$new$);
update branches set settings = settings || '{"unli_timer_grace_minutes": 10}'::jsonb where not (settings ? 'unli_timer_grace_minutes');

-- JD-5: overtime counts in full 30-minute blocks — time after the shift and unused break, each rounded down
select app.patch_fn('app.day_attendance(uuid,uuid,date)',
  $old$      v_ot := v_after + v_unused;$old$,
  $new$      v_ot := (v_after / 30) * 30 + (v_unused / 30) * 30;$new$);

-- JD-7: the overlap message says which shift is in the way
select app.patch_fn('public.upsert_shift(uuid,uuid,jsonb)',
  $old$    raise exception 'OVERLAP: This person already has a shift at that time.';$old$,
  $new$    raise exception 'OVERLAP: This person already has a shift then: %.', (select to_char(starts_at at time zone 'Asia/Manila', 'Dy Mon FMDD, FMHH12:MI AM') || ' – ' ||
      to_char(ends_at at time zone 'Asia/Manila', 'FMHH12:MI AM') from shift_schedules where user_id = v_user and branch_id = p_branch and id <> v_id
       and starts_at < v_to and ends_at > v_from order by starts_at limit 1);$new$);

-- JD-7: the shift JD saved as 12:00 AM by mistake (Mary Rose, Dec 14) — TEST only
delete from shift_schedules s using profiles p
 where p.id = s.user_id and p.full_name ilike 'Mary Rose%' and s.starts_at = '2026-12-14 00:00:00+08'
   and not exists (select 1 from time_entries e where e.schedule_id = s.id);
