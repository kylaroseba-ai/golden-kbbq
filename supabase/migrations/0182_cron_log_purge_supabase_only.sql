-- Supabase-only: the job log grows by ~1,440 rows a day (booking alerts run every minute) and slowed the database.
-- Keep 3 days of it; clear the rest now and every night at 5:00 AM Manila (21:00 UTC). Only the job log — no business data.
delete from cron.job_run_details where end_time < now() - interval '3 days';
select cron.schedule('purge-cron-history', '0 21 * * *', $$ delete from cron.job_run_details where end_time < now() - interval '3 days' $$);
