-- Taft: refills close 20 minutes before the 2-hour limit (was 45) — JD/Kyla, Dec 14.
-- Tables already open get the new cutoff too (only moving it later, never earlier).
update branches set settings = settings || '{"last_refill_cutoff_minutes_before_end": 20}'::jsonb where code = 'TAFT';
update table_sessions s set refill_cutoff_at = s.timer_ends_at - interval '20 minutes'
  from branches b
 where b.id = s.branch_id and b.code = 'TAFT' and s.status = 'open' and s.timer_ends_at is not null
   and s.refill_cutoff_at < s.timer_ends_at - interval '20 minutes';
