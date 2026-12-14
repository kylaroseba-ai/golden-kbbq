-- Kyla, Dec 14:
-- CLOCK-HIDE-1  a branch can make the fingerprint scanner the only time clock (pin_clock_disabled): the app's Time clock
--               is hidden and clock_event refuses, so nobody can time in from a phone at home. Taft is set so.
-- BILL-SLIP-2   Print bill first asks about discounts; servers may change guest types too (logged).
select app.patch_fn('public.clock_event(uuid,uuid,uuid,text,timestamptz,text)',
  $old$  v_actor := app.require_role(p_token, p_branch, array['server','cashier','kitchen','utility','manager']);$old$,
  $new$  v_actor := app.require_role(p_token, p_branch, array['server','cashier','kitchen','utility','manager']);
  if coalesce((app.settings(p_branch)->>'pin_clock_disabled')::boolean, false) then
    raise exception 'USE_SCANNER: Time in and out on the fingerprint scanner.';
  end if;$new$);
update branches set settings = settings || '{"pin_clock_disabled": true}'::jsonb where name ilike '%taft%';

select app.patch_fn('public.swap_guest_type(uuid,uuid,uuid,uuid,uuid,integer,uuid)',
  $old$  v_actor := app.require_role(p_token, s.branch_id, array['cashier','manager']);$old$,
  $new$  v_actor := app.require_role(p_token, s.branch_id, array['server','cashier','manager']);$new$);
