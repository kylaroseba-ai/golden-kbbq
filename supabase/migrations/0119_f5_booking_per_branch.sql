-- F5: the public booking page serves every branch. Customers pick Taft or Candon, then one of that branch's
-- own packages (from its menu), instead of Candon's fixed list. Old bookings keep their package_interest value.
alter table reservations drop constraint reservations_package_interest_check;
alter table reservations add constraint reservations_package_interest_check
  check (package_interest in ('unli','lunch','not_sure','unli_pork','unli_beef_pork'));
alter table reservations add column package_menu_item_id uuid references menu_items;

-- 'unli' (any unlimited package) follows the unli booking hours, like the old Candon values
select app.patch_fn('app.slot_allowed(uuid,timestamptz,text)',
  'p_interest in (''unli_pork'',''unli_beef_pork'')', 'p_interest in (''unli'',''unli_pork'',''unli_beef_pork'')');

-- What a customer can book at a branch: its active unli packages, then its set meals (lunch hours).
create or replace function app.bookable_packages(p_branch uuid) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'price', m.price,
           'interest', case when m.item_type = 'unli_package' then 'unli' else 'lunch' end)
         order by (m.item_type <> 'unli_package'), m.sort_order, m.name), '[]')
    from menu_items m where m.branch_id = p_branch and m.is_active and m.item_type in ('unli_package','set_meal')
$$;

-- Public (no login): the branches a customer can book, with address, phone, hours and packages.
create or replace function public.public_branches() returns jsonb
language sql stable security definer set search_path = public, app as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', b.code, 'name', b.name, 'address', b.address, 'phone', b.contact_phone,
      'opening_time', app.setting(b.id, 'opening_time'), 'closing_time', app.setting(b.id, 'closing_time'),
      'lunch_from', app.setting(b.id, 'lunch_from'), 'lunch_to', app.setting(b.id, 'lunch_to'),
      'unli_from', app.setting(b.id, 'unli_from'), 'last_unli_seating_time', app.setting(b.id, 'last_unli_seating_time'),
      'closed_weekdays', app.setting(b.id, 'closed_weekdays'), 'packages', app.bookable_packages(b.id)) order by b.name), '[]')
    from branches b
   where coalesce((app.setting(b.id, 'online_booking_enabled'))::boolean, true)
$$;

-- The chosen package must belong to the branch; it decides the booking hours (unli or lunch).
select app.patch_fn('public.create_public_reservation(text,jsonb)',
  '  s := app.settings(b.id);
  if not coalesce((p_booking->>''consent_privacy'')',
  '  s := app.settings(b.id);
  if p_booking ? ''package_menu_item_id'' and nullif(p_booking->>''package_menu_item_id'', '''') is not null then
    select p->>''interest'' into v_err from jsonb_array_elements(app.bookable_packages(b.id)) p where p->>''id'' = p_booking->>''package_menu_item_id'';
    if v_err is null then raise exception ''BAD_INPUT: Pick one of this branch''''s packages.''; end if;
    p_booking := p_booking || jsonb_build_object(''package_interest'', v_err);
    v_err := null;
  else
    p_booking := p_booking - ''package_menu_item_id'';
  end if;
  if not coalesce((p_booking->>''consent_privacy'')');
select app.patch_fn('public.create_public_reservation(text,jsonb)',
  'reserved_for, package_interest, notes, source,', 'reserved_for, package_interest, package_menu_item_id, notes, source,');
select app.patch_fn('public.create_public_reservation(text,jsonb)',
  'coalesce(p_booking->>''package_interest'',''not_sure''), p_booking->>''notes'', ''web'', true,',
  'coalesce(p_booking->>''package_interest'',''not_sure''), (p_booking->>''package_menu_item_id'')::uuid, p_booking->>''notes'', ''web'', true,');

-- Staff phone/walk-in bookings take the same package list.
select app.patch_fn('public.create_staff_reservation(uuid,uuid,jsonb)',
  '  v_phone := coalesce(app.normalize_ph_mobile',
  '  if nullif(p_booking->>''package_menu_item_id'', '''') is not null then
    p_booking := p_booking || jsonb_build_object(''package_interest'', coalesce((select p->>''interest'' from jsonb_array_elements(app.bookable_packages(p_branch)) p
      where p->>''id'' = p_booking->>''package_menu_item_id''), ''not_sure''));
  end if;
  v_phone := coalesce(app.normalize_ph_mobile');
select app.patch_fn('public.create_staff_reservation(uuid,uuid,jsonb)',
  'reserved_for, package_interest, notes, source,', 'reserved_for, package_interest, package_menu_item_id, notes, source,');
select app.patch_fn('public.create_staff_reservation(uuid,uuid,jsonb)',
  'coalesce(p_booking->>''package_interest'',''not_sure''), p_booking->>''notes'', coalesce(',
  'coalesce(p_booking->>''package_interest'',''not_sure''), (select id from menu_items where branch_id = p_branch
      and id::text = p_booking->>''package_menu_item_id''), p_booking->>''notes'', coalesce(');
-- the reservation list shows the package's name
select app.patch_fn('public.get_reservations(uuid,date,date)',
  '''table_label'', (select label from dining_tables where id = r.table_id),',
  '''table_label'', (select label from dining_tables where id = r.table_id),
      ''package_name'', coalesce((select name from menu_items where id = r.package_menu_item_id),
        case r.package_interest when ''unli_pork'' then ''Unli Pork'' when ''unli_beef_pork'' then ''Unli Beef + Pork''
          when ''lunch'' then ''Lunch'' when ''unli'' then ''Unlimited'' else ''Not sure'' end),');
