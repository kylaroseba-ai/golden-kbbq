-- RES-TABLE-1: hold tables for a booking. A cashier/manager picks the table(s) for a reservation (big groups:
-- several, merged). Held tables show the booking on the floor; one tap on a held table opens them merged with
-- the headcount filled in. While held (from one seating before the booking until the no-show grace after it),
-- opening a held table for someone else needs a manager PIN. No-show / cancel releases them.
alter table reservations add column table_ids uuid[];
update reservations set table_ids = array[table_id] where table_id is not null and table_ids is null;

create or replace function public.hold_tables(p_token uuid, p_reservation_id uuid, p_table_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare r reservations; v_actor uuid; c reservations; v_seat int; v_grace int;
begin
  select * into r from reservations where id = p_reservation_id for update;
  if not found then raise exception 'NOT_FOUND: Booking not found.'; end if;
  v_actor := app.require_role(p_token, r.branch_id, array['cashier','manager']);
  if r.status not in ('pending','confirmed') then raise exception 'BAD_STATE: Only upcoming bookings can hold tables.'; end if;
  p_table_ids := coalesce(p_table_ids, '{}');
  if exists (select 1 from unnest(p_table_ids) x where not exists (select 1 from dining_tables t where t.id = x and t.branch_id = r.branch_id and t.is_active and not t.is_takeout)) then
    raise exception 'BAD_INPUT: Pick tables of this branch.';
  end if;
  v_seat := app.seating_minutes(r.branch_id, r.package_interest);
  -- another booking holding one of these tables at an overlapping time
  select * into c from reservations x
   where x.branch_id = r.branch_id and x.id <> r.id and x.status in ('pending','confirmed')
     and coalesce(x.table_ids, array[x.table_id]) && p_table_ids
     and x.reserved_for < r.reserved_for + make_interval(mins => v_seat) and r.reserved_for < x.reserved_for + make_interval(mins => app.seating_minutes(x.branch_id, x.package_interest))
   order by x.reserved_for limit 1;
  if c.id is not null then
    raise exception 'CONFLICT: Already held for % at %.', c.customer_name, to_char(c.reserved_for at time zone 'Asia/Manila', 'FMHH12:MI AM');
  end if;
  update reservations set table_ids = nullif(p_table_ids, '{}'), table_id = p_table_ids[1] where id = r.id returning * into r;
  return jsonb_build_object('ok', true, 'table_ids', r.table_ids);
end $$;

-- opening a held table for someone else needs a manager PIN
select app.patch_fn('public.open_session(uuid,uuid,uuid,uuid,uuid[],uuid,jsonb,uuid,timestamptz,uuid)',
  $old$    raise exception 'TABLE_BUSY: That table already has an open bill.';
  end if;$old$,
  $new$    raise exception 'TABLE_BUSY: That table already has an open bill.';
  end if;
  if v_ovr is null then
    select 'Held for ' || x.customer_name || ' (' || x.party_size || ' pax) at ' || to_char(x.reserved_for at time zone 'Asia/Manila', 'FMHH12:MI AM') || '.'
      into v_err from reservations x
     where x.branch_id = p_branch and x.status = 'confirmed' and (p_reservation_id is null or x.id <> p_reservation_id)
       and coalesce(x.table_ids, array[x.table_id]) && p_table_ids
       and v_at between x.reserved_for - make_interval(mins => app.seating_minutes(p_branch, x.package_interest))
                    and x.reserved_for + make_interval(mins => coalesce((app.setting(p_branch, 'no_show_grace_minutes') #>> '{}')::int, 15))
     order by x.reserved_for limit 1;
    if v_err is not null then raise exception 'HELD: % Manager PIN can override.', v_err; end if;
  end if;$new$);
select app.patch_fn('public.open_session(uuid,uuid,uuid,uuid,uuid[],uuid,jsonb,uuid,timestamptz,uuid)',
  $old$update reservations set status = 'seated', session_id = s.id, table_id = p_table_ids[1]$old$,
  $new$update reservations set status = 'seated', session_id = s.id, table_id = p_table_ids[1], table_ids = p_table_ids$new$);

-- floor: a table shows the booking that holds it
select app.patch_fn('public.get_floor(uuid)',
  $old$from reservations r where r.table_id = t.id and r.status = 'confirmed'$old$,
  $new$from reservations r where t.id = any(coalesce(r.table_ids, array[r.table_id])) and r.status = 'confirmed'$new$);
select app.patch_fn('public.get_floor(uuid)',
  $old$jsonb_build_object('id', r.id, 'customer_name', r.customer_name,$old$,
  $new$jsonb_build_object('id', r.id, 'table_ids', coalesce(r.table_ids, array[r.table_id]), 'customer_name', r.customer_name,$new$);

-- bookings list: all held tables
select app.patch_fn('public.get_reservations(uuid,date,date)',
  $old$      'table_label', (select label from dining_tables where id = r.table_id),$old$,
  $new$      'table_label', (select label from dining_tables where id = r.table_id),
      'table_labels', (select string_agg('T' || label, ' & ' order by sort_order, label) from dining_tables where id = any(coalesce(r.table_ids, array[r.table_id]))),$new$);
