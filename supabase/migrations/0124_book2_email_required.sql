-- BOOK-2 (Kyla, Dec 4): online bookings need an email; the mobile number is optional until SMS is set up.
-- Staff bookings (phone / Facebook) keep their rules.

alter table reservations alter column phone drop not null;

-- Public booking: email required and checked; mobile optional but must be a PH mobile when given.
select app.patch_fn('public.create_public_reservation(text,jsonb)',
$o$  v_phone := app.normalize_ph_mobile(p_booking->>'phone');
  if v_phone is null then raise exception 'BAD_PHONE: Enter a PH mobile number like 0917 123 4567.'; end if;$o$,
$n$  if coalesce(trim(p_booking->>'email'), '') !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'BAD_EMAIL: Enter a valid email address so we can send your confirmation.';
  end if;
  v_phone := app.normalize_ph_mobile(p_booking->>'phone');
  if v_phone is null and coalesce(trim(p_booking->>'phone'), '') <> '' then
    raise exception 'BAD_PHONE: Enter a PH mobile number like 0917 123 4567, or leave it blank.';
  end if;$n$);

-- Rate limit by email (3 bookings per hour), since the mobile number may be blank.
select app.patch_fn('public.create_public_reservation(text,jsonb)',
$o$  if (select count(*) from reservations where phone = v_phone and created_at > app.now() - interval '1 hour') >= 3 then
    raise exception 'RATE_LIMIT: Too many bookings from this number. Please call us.';$o$,
$n$  if (select count(*) from reservations where lower(email) = lower(trim(p_booking->>'email')) and created_at > app.now() - interval '1 hour') >= 3 then
    raise exception 'RATE_LIMIT: Too many bookings from this email. Please call us.';$n$);

-- Store the email in lower case.
select app.patch_fn('public.create_public_reservation(text,jsonb)',
$o$v_phone, nullif(trim(p_booking->>'email'),''), v_party$o$,
$n$v_phone, lower(nullif(trim(p_booking->>'email'),'')), v_party$n$);

-- Messages: skip SMS when there is no mobile number (email is already skipped when there is no email).
select app.patch_fn('app.queue_message(reservations,text,timestamptz,text)',
$o$    if t.channel = 'email' and r.email is null then continue; end if;$o$,
$n$    if t.channel = 'email' and r.email is null then continue; end if;
    if t.channel = 'sms' and r.phone is null then continue; end if;$n$);

-- Staff "New booking" email: show the email, and the mobile only when given (a null would blank the whole text).
select app.patch_fn('app.on_new_reservation(reservations)',
$o$r.customer_name || ' (' || r.phone || ') booked '$o$,
$n$r.customer_name || ' (' || concat_ws(' · ', r.phone, r.email) || ') booked '$n$);

-- Taft's booking inbox (Cloudflare Email Routing forwards it to the owner's Gmail).
update branches set email = 'reservations@goldenkoreanbbq.com' where code = 'TAFT' and email is null;
