-- B1: a missing cashier station gives a clear message, and a shared device opens shifts only on its own station.
select app.patch_fn('public.open_cash_shift(uuid,uuid,numeric)',
  '  select * into term from pos_terminals where id = p_terminal_id;
',
  '  select * into term from pos_terminals where id = p_terminal_id;
  if not found then
    raise exception ''NO_TERMINAL: No cashier station here. Register the counter tablet as a Cashier device (Setup → Devices).'';
  end if;
  if exists (select 1 from devices d where d.auth_user_id = auth.uid() and d.revoked_at is null)
     and term.device_id is distinct from (select d.id from devices d where d.auth_user_id = auth.uid() and d.revoked_at is null limit 1) then
    raise exception ''WRONG_DEVICE: Open the shift on the cashier station (%).'', term.terminal_code;
  end if;
');
