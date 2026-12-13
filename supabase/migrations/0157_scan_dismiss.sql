-- Managers can dismiss a "needs checking" scan with a reason (it stays in the list as Ignored).
create or replace function public.dismiss_scan(p_branch uuid, p_zk_number int, p_scanned_at timestamptz, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare v_mgr uuid; n int;
begin
  v_mgr := app.require_role(null, p_branch, array['manager']);
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED: Give a reason.'; end if;
  update zk_scans set result = 'ignored', note = 'Dismissed by ' || (select full_name from profiles where id = v_mgr) || ': ' || trim(p_reason)
   where branch_id = p_branch and zk_number = p_zk_number and scanned_at = p_scanned_at and result = 'flagged';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'NOT_FOUND: That scan isn''t waiting to be checked.'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- Taft TEST data from before ZK-BREAK-1 (Dec 10–12 until 5 PM): a time-out followed by a time-in the same day
-- was a break (Option B), e.g. Robinson Dec 10 5:57 PM. Does nothing on a system without those entries.
with pairs as (
  select o.id out_id, n.id in_id
    from time_entries o join branches b on b.id = o.branch_id
    join lateral (select * from time_entries x where x.user_id = o.user_id and x.branch_id = o.branch_id and x.occurred_at > o.occurred_at
                   order by x.occurred_at, x.created_at limit 1) n on true
   where b.name ilike '%taft%' and o.kind = 'out' and n.kind = 'in' and o.occurred_at < '2026-12-12 17:00+08'
     and app.business_date(o.branch_id, o.occurred_at) = app.business_date(o.branch_id, n.occurred_at))
update time_entries e set kind = case when e.id = p.out_id then 'break_start' else 'break_end' end,
       late_minutes = null, schedule_id = case when e.id = p.in_id then null else e.schedule_id end,
       note = coalesce(e.note || ' · ', '') || 'Read as a break (out and back the same day)'
  from pairs p where e.id in (p.out_id, p.in_id);

-- the two Dec 10 scans Kyla reviewed
update zk_scans s set result = 'ignored', note = case s.zk_number when 4 then 'Dismissed: not needed (reviewed by Kyla, Dec 12)'
                                                       else 'Dismissed: start of break, already recorded at 5:57 PM (reviewed by Kyla, Dec 12)' end
  from branches b
 where b.id = s.branch_id and b.name ilike '%taft%' and s.result = 'flagged'
   and ((s.zk_number = 4 and s.scanned_at between '2026-12-10 16:01:00+08' and '2026-12-10 16:01:59+08')
     or (s.zk_number = 7 and s.scanned_at between '2026-12-10 17:57:00+08' and '2026-12-10 17:57:59+08'));
