-- SCHED-1b: when a shift is imported, added or edited, a time-in already recorded inside it is linked to it
-- and its late minutes are worked out (no grace period). No "late" notification for these past time-ins.
create or replace function app.link_shift_time_ins() returns trigger language plpgsql as $$
declare v_grace int := (app.attendance_defaults()->>'late_grace_minutes')::int; v_in uuid;
begin
  -- the time-in already linked to this shift follows a changed start time
  update time_entries e set late_minutes = case when m > v_grace then m else 0 end
    from (select id, greatest(0, floor(extract(epoch from occurred_at - new.starts_at) / 60))::int m from time_entries
           where schedule_id = new.id and kind = 'in') x
   where e.id = x.id;
  -- otherwise the first unlinked time-in inside the shift (from 3 h before it starts until it ends)
  if not exists (select 1 from time_entries where schedule_id = new.id and kind = 'in') then
    select id into v_in from time_entries
     where user_id = new.user_id and branch_id = new.branch_id and kind = 'in' and schedule_id is null
       and occurred_at between new.starts_at - interval '3 hours' and new.ends_at
     order by occurred_at limit 1;
    if v_in is not null then
      update time_entries set schedule_id = new.id,
             late_minutes = case when greatest(0, floor(extract(epoch from occurred_at - new.starts_at) / 60))::int > v_grace
                                 then greatest(0, floor(extract(epoch from occurred_at - new.starts_at) / 60))::int else 0 end
       where id = v_in;
    end if;
  end if;
  return new;
end $$;

create trigger link_shift_time_ins after insert or update of starts_at, ends_at, user_id on shift_schedules
  for each row execute function app.link_shift_time_ins();

-- shifts already in the system: link their time-ins once
update shift_schedules set starts_at = starts_at
 where exists (select 1 from time_entries e where e.user_id = shift_schedules.user_id and e.branch_id = shift_schedules.branch_id
                 and e.kind = 'in' and e.schedule_id is null
                 and e.occurred_at between shift_schedules.starts_at - interval '3 hours' and shift_schedules.ends_at);
