-- JD-6: on the Dispatch / Kitchen screen an out-of-stock line can be skipped, so the rest of the ticket
-- can be served. A skipped refill plate is cancelled (its stock goes back); a skipped paid item comes off
-- the bill (stock back). The line stays on the ticket as "Skipped — out of stock".
alter table kitchen_ticket_lines add column skipped_reason text;

create or replace function public.skip_ticket_line(p_token uuid, p_line_id uuid, p_reason text default 'Out of stock')
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare l kitchen_ticket_lines; t kitchen_tickets; v_actor uuid; v_name text; ol order_lines;
begin
  select * into l from kitchen_ticket_lines where id = p_line_id for update;
  if not found then raise exception 'NOT_FOUND: Line not found.'; end if;
  if l.served_at is not null or l.voided then raise exception 'BAD_STATE: Already served or removed.'; end if;
  select * into t from kitchen_tickets where id = l.ticket_id;
  v_actor := app.require_role(p_token, t.branch_id, array['kitchen','dispatch','server','manager']);
  select full_name into v_name from profiles where id = v_actor;
  if l.ref_table = 'refill_lines' then
    perform app.reverse_movements('refill_lines', l.ref_id, v_actor);
  elsif l.ref_table = 'order_lines' then
    select * into ol from order_lines where id = l.ref_id for update;
    if ol.status = 'active' then
      perform app.reverse_movements('order_lines', ol.id, v_actor);
      update order_lines set status = 'voided', voided_by = v_actor, voided_at = app.now(),
             void_reason = coalesce(nullif(trim(p_reason), ''), 'Out of stock') || ' — skipped by ' || v_name where id = ol.id;
    end if;
  end if;
  update kitchen_ticket_lines set voided = true, skipped_reason = coalesce(nullif(trim(p_reason), ''), 'Out of stock') where id = l.id;
  perform app.refresh_round(t.id);
  return jsonb_build_object('ok', true);
end $$;

-- the station screens show skipped lines and why
select app.patch_fn('public.get_kitchen_queue(uuid)',
  $old$          'served_at', l.served_at, 'voided', l.voided,$old$,
  $new$          'served_at', l.served_at, 'voided', l.voided, 'skipped_reason', l.skipped_reason,$new$);
