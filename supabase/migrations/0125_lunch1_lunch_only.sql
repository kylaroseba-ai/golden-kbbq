-- LUNCH-1 (Kyla, Dec 4): set meals, bentos, solo sets and bowls can be ordered and booked any time the branch
-- is open, at both branches. Only menu items marked "Lunch only" keep the 11 AM – 3 PM window
-- (for Candon's lunch sets when its final menu arrives). Nothing is marked lunch-only yet.

alter table menu_items add column lunch_only boolean not null default false;

-- Ordering at the table: only lunch-only items are checked against the lunch window.
select app.patch_fn('app.add_order_line(table_sessions,uuid,numeric,uuid,uuid,timestamptz,uuid,uuid,uuid)',
  'v_err := app.check_time_window(p_session.branch_id, m.item_type, p_at);',
  'v_err := app.check_time_window(p_session.branch_id,
    case when m.item_type = ''set_meal'' and not m.lunch_only then ''set_meal_any_time'' else m.item_type end, p_at);');
select app.patch_fn('app.check_time_window(uuid,text,timestamptz)',
  $o$return 'Lunch sets are only served ' || (s->>'lunch_from') || '–' || (s->>'lunch_to') || '.';$o$,
  $n$return 'This item is lunch only (' || (s->>'lunch_from') || '–' || (s->>'lunch_to') || ').';$n$);

-- Booking: a set meal is booked any time the branch is open ('set'); a lunch-only item keeps lunch hours ('lunch').
alter table reservations drop constraint reservations_package_interest_check;
alter table reservations add constraint reservations_package_interest_check
  check (package_interest in ('unli','lunch','set','not_sure','unli_pork','unli_beef_pork'));

create or replace function app.bookable_packages(p_branch uuid) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'price', m.price,
           'interest', case when m.item_type = 'unli_package' then 'unli' when m.lunch_only then 'lunch' else 'set' end)
         order by (m.item_type <> 'unli_package'), m.sort_order, m.name), '[]')
    from menu_items m where m.branch_id = p_branch and m.is_active and m.item_type in ('unli_package','set_meal')
$$;

-- a set-meal booking holds its seats as long as a lunch booking (60 min), not the 2-hour unli seating
create or replace function app.seating_minutes(p_branch uuid, p_interest text) returns int language sql stable as $$
  select case when p_interest in ('lunch', 'set') then (app.setting(p_branch,'reservation_seating_minutes_lunch'))::int
              else (app.setting(p_branch,'reservation_seating_minutes_unli'))::int end
$$;

-- the reservation list names the new value
select app.patch_fn('public.get_reservations(uuid,date,date)',
  $o$when 'lunch' then 'Lunch' when 'unli' then 'Unlimited'$o$,
  $n$when 'lunch' then 'Lunch' when 'set' then 'Set meal' when 'unli' then 'Unlimited'$n$);

-- Setup → Menu: managers can tick "Lunch only".
select app.patch_fn('public.upsert_menu_item(uuid,uuid,jsonb)',
  $o$  if p_row ? 'solo_price' then$o$,
  $n$  if p_row ? 'lunch_only' then
    update menu_items set lunch_only = coalesce((p_row->>'lunch_only')::boolean, false) where id = v_id and branch_id = p_branch;
  end if;
  if p_row ? 'solo_price' then$n$);
