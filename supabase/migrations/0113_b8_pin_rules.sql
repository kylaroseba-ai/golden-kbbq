-- B8: staff PINs are exactly 4 digits (replaces SPEC "4–6 digits"). Besides the existing per-person lockout
-- (5 wrong PINs → that person locked 15 min on that device), a device-wide lock stops guessing across names:
-- 10 wrong PINs on one device within 10 minutes lock the whole device for pin_lockout_minutes (15).
alter table devices add column pin_locked_until timestamptz;

create table pin_failures (
  id bigint generated always as identity primary key,
  device_id uuid not null references devices,
  user_id uuid references profiles,
  at timestamptz not null default app.now()
);
create index on pin_failures (device_id, at);
alter table pin_failures enable row level security;   -- server-only; no read policy

select app.patch_fn('public.set_pin(uuid,uuid,uuid,text)',
  'if p_pin !~ ''^[0-9]{4,6}$'' then raise exception ''BAD_PIN: PIN must be 4 to 6 digits.''; end if;',
  'if p_pin !~ ''^[0-9]{4}$'' then raise exception ''BAD_PIN: PIN must be exactly 4 digits.''; end if;');

-- device lock check, before anything else
select app.patch_fn('public.verify_pin(uuid,uuid,text,text)',
  '  if not found then raise exception ''FORBIDDEN: This device is not registered or was revoked.''; end if;
',
  '  if not found then raise exception ''FORBIDDEN: This device is not registered or was revoked.''; end if;
  if d.pin_locked_until is not null and d.pin_locked_until > app.now() then
    raise exception ''DEVICE_LOCKED: Too many wrong PINs on this device. Try again after % or ask a manager to unlock it.'',
      to_char(d.pin_locked_until at time zone ''Asia/Manila'', ''FMHH12:MI AM'');
  end if;
');

-- record each wrong PIN; lock the device at 10 within 10 minutes
select app.patch_fn('public.verify_pin(uuid,uuid,text,text)',
  '  if p.pin_hash is null or app.hash_pin(p.pin_salt, p_pin) <> p.pin_hash then
',
  '  if p.pin_hash is null or app.hash_pin(p.pin_salt, p_pin) <> p.pin_hash then
    insert into pin_failures(device_id, user_id) values (d.id, p.id);
    if (select count(*) from pin_failures where device_id = d.id and at > app.now() - interval ''10 minutes'') >= 10 then
      update devices set pin_locked_until = app.now() + make_interval(mins => v_lock) where id = d.id;
      delete from pin_failures where device_id = d.id;
      perform app.notify(d.branch_id, array[''manager''], ''pin_lockout'', ''Device locked: '' || d.label,
        ''10 wrong PINs within 10 minutes. Locked for '' || v_lock || '' minutes.'', ''devices'', d.id, ''high'');
      return jsonb_build_object(''ok'', false, ''error'', ''DEVICE_LOCKED'', ''message'', ''Too many wrong PINs on this device. Locked for '' || v_lock || '' minutes.'');
    end if;
');

select app.patch_fn('public.list_devices(uuid)',
  '''terminal'', (select terminal_code from pos_terminals t where t.device_id = d.id))',
  '''terminal'', (select terminal_code from pos_terminals t where t.device_id = d.id),
      ''pin_locked_until'', case when d.pin_locked_until > app.now() then d.pin_locked_until end)');

create or replace function public.unlock_device(p_token uuid, p_device_id uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare d devices;
begin
  select * into d from devices where id = p_device_id;
  if not found then raise exception 'NOT_FOUND: Device not found.'; end if;
  perform app.require_role(p_token, d.branch_id, array['manager']);
  update devices set pin_locked_until = null where id = d.id;
  delete from pin_failures where device_id = d.id;
  return jsonb_build_object('ok', true);
end $$;
