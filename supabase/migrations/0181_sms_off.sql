-- SMS isn't set up yet: no SMS is queued for bookings until a branch turns sms_enabled on, so booking lists
-- don't show "SMS not set up". Email confirmations work as before (staff can add the guest's email).
select app.patch_fn('app.queue_message(reservations,text,timestamptz,text)',
  $o$    if t.channel = 'sms' and r.phone is null then continue; end if;$o$,
  $n$    if t.channel = 'sms' and (r.phone is null or not coalesce((app.setting(r.branch_id, 'sms_enabled') #>> '{}')::boolean, false)) then continue; end if;$n$);
-- SMS already waiting or marked "not set up" are dropped
update outbound_messages set status = 'cancelled' where channel = 'sms' and (status = 'queued' or (status = 'failed' and error like 'Not sent%'));
