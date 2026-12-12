-- Supabase-only: ZK-CLOSE-1 nightly job, 4:10 AM Manila (20:10 UTC), after the 4 AM business-day cutoff.
revoke execute on function public.close_open_days() from authenticated, anon;
select cron.schedule('close-open-days', '10 20 * * *', $$ select public.close_open_days() $$);
