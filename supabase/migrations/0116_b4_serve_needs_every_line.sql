-- B4 (Kyla, Nov 30): a ticket is served in one go, only after every open line is ticked. No partial serving.
-- Counted per station: Dispatch must tick all its lines; the Kitchen's lines on the same ticket are its own.
-- A line that can't be served (out of stock) is voided from the table screen first.
select app.patch_fn('public.mark_ticket_served(uuid,uuid,uuid[])',
  '  update kitchen_ticket_lines set served_at',
  '  if p_line_ids is not null and exists (select 1 from kitchen_ticket_lines where ticket_id = t.id and served_at is null and not voided
       and not (id = any(p_line_ids))
       and station in (select station from kitchen_ticket_lines where ticket_id = t.id and id = any(p_line_ids))) then
    raise exception ''NOT_ALL_CHECKED: Tick every item on the ticket before serving.'';
  end if;
  update kitchen_ticket_lines set served_at');
