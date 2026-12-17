-- ROUND-LINES-1: a refill round of ticket-only items (Kimchi Soup, no stock) has no refill_lines, so the table
-- screen showed it empty. The round's lines now also list its ticket-only kitchen lines.
select app.patch_fn('app.session_json(table_sessions)',
  $o$'lines', (select jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', i.name, 'plates', l.plates, 'is_meat', i.is_meat))
                    from refill_lines l join items i on i.id = l.item_id where l.round_id = r.id)$o$,
  $n$'lines', (select jsonb_agg(x) from (
                      select jsonb_build_object('item_id', l.item_id, 'name', i.name, 'plates', l.plates, 'is_meat', i.is_meat) x
                        from refill_lines l join items i on i.id = l.item_id where l.round_id = r.id
                      union all
                      select jsonb_build_object('item_id', kl.item_id, 'name', kl.label, 'plates', kl.qty::int, 'is_meat', false)
                        from kitchen_tickets kt join kitchen_ticket_lines kl on kl.ticket_id = kt.id
                       where kt.source = 'refill_round' and kt.source_id = r.id and kl.ref_table = 'refill_rounds') y)$n$);
