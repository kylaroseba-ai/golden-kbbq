-- ROUND-RULE-1 (Kyla, Dec 16): "previous round must be served" is checked per station. A Steamed Egg still cooking in
-- the kitchen no longer blocks Potato Marbles that dispatch can plate; a second kitchen order for the same table waits
-- until the kitchen taps Serve (same for dispatch).
select app.patch_fn('public.post_refill_round(uuid,uuid,uuid,jsonb,timestamptz,uuid)',
  $old$  if found and v_prev.status <> 'served' and (v_set->>'require_prev_round_served')::boolean then
    raise exception 'PREV_NOT_SERVED: Round % is not served yet.', v_prev.round_no;$old$,
  $new$  if found and v_prev.status <> 'served' and (v_set->>'require_prev_round_served')::boolean
     and exists (select 1 from kitchen_ticket_lines kl join kitchen_tickets kt on kt.id = kl.ticket_id
                  where kt.session_id = s.id and kt.source = 'refill_round' and kl.served_at is null and not kl.voided
                    and kl.station in (
                      select coalesce(itm.station, 'dispatch') from jsonb_array_elements(p_lines) xl join items itm on itm.id = (xl->>'item_id')::uuid where xl ? 'item_id'
                      union
                      select coalesce(prl.station, 'kitchen') from jsonb_array_elements(p_lines) xl join portion_rules prl
                        on prl.menu_item_id = s.package_id and prl.item_id is null and prl.label = xl->>'label' where xl ? 'label')) then
    raise exception 'PREV_NOT_SERVED: % is still waiting on this table''s last order. Send items for the other station, or wait for Serve.',
      (select initcap(string_agg(distinct kl.station, ' and ')) from kitchen_ticket_lines kl join kitchen_tickets kt on kt.id = kl.ticket_id
        where kt.session_id = s.id and kt.source = 'refill_round' and kl.served_at is null and not kl.voided);$new$);

-- the table screen shows what each station still has to serve for this table
select app.patch_fn('public.get_session(uuid)',
  $old$  return app.session_json(s) || jsonb_build_object('server_time', app.now(),$old$,
  $new$  return app.session_json(s) || jsonb_build_object('server_time', app.now(),
    'pending_stations', coalesce((select jsonb_agg(jsonb_build_object('station', q.station, 'items', q.items, 'since', q.since)) from (
        select kl.station, string_agg(distinct kl.label, ', ') items, min(kt.created_at) since
          from kitchen_ticket_lines kl join kitchen_tickets kt on kt.id = kl.ticket_id
         where kt.session_id = s.id and kt.source = 'refill_round' and kl.served_at is null and not kl.voided
         group by kl.station) q), '[]'),$new$);
