-- RES-BADGE-1 (Dec 8): the Reservations badge counts only pending bookings from today onward. A booking whose date
-- passed while still pending is listed on the Reservations page for a manager to close (no-show or cancelled) —
-- without messaging the guest, since the date is already gone.

select app.patch_fn('public.get_nav_counts(uuid)',
  $old$'reservations', (select count(*) from reservations where branch_id = p_branch and status = 'pending'),$old$,
  $new$'reservations', (select count(*) from reservations where branch_id = p_branch and status = 'pending'
      and reserved_for >= (select day_from from app.day_bounds(p_branch, app.business_date(p_branch)))),$new$);

create or replace function public.list_past_pending(p_branch uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
begin
  perform app.require_role(null, p_branch, array['cashier','manager']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'customer_name', r.customer_name,
           'party_size', r.party_size, 'reserved_for', r.reserved_for, 'source', r.source) order by r.reserved_for)
    from reservations r where r.branch_id = p_branch and r.status = 'pending'
     and r.reserved_for < (select day_from from app.day_bounds(p_branch, app.business_date(p_branch)))), '[]');
end $$;

-- Close a past booking that was never confirmed or declined. No message goes to the guest.
create or replace function public.close_past_booking(p_token uuid, p_reservation_id uuid, p_status text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare r reservations;
begin
  select * into r from reservations where id = p_reservation_id for update;
  if not found then raise exception 'NOT_FOUND: Booking not found.'; end if;
  perform app.require_role(p_token, r.branch_id, array['cashier','manager']);
  if p_status not in ('no_show','cancelled') then raise exception 'BAD_INPUT: Choose no-show or cancelled.'; end if;
  if r.status <> 'pending' then raise exception 'BAD_STATE: This booking is no longer pending.'; end if;
  if r.reserved_for >= (select day_from from app.day_bounds(r.branch_id, app.business_date(r.branch_id))) then
    raise exception 'BAD_STATE: This booking is today or later — confirm or decline it in the list.';
  end if;
  update reservations set status = p_status, decline_reason = coalesce(nullif(trim(p_note), ''), 'Closed after the date passed (never confirmed)')
   where id = r.id returning * into r;
  update outbound_messages set status = 'cancelled' where reservation_id = r.id and status = 'queued';
  return to_jsonb(r);
end $$;
