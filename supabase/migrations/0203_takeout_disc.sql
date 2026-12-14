-- TAKEOUT-DISC-1 (Kyla, Dec 14): take-out bills get the same "Any discounts?" step before Print bill and Bill out:
-- each item's discount (Senior/PWD, Athlete, Manager 10%…) can be changed; the line is re-priced, stock is unchanged.
select app.patch_fn('app.session_json(table_sessions)',
  $old$'discount_name', d.name, 'gross_amount', o.gross_amount,$old$,
  $new$'discount_name', d.name, 'discount_type_id', o.discount_type_id, 'gross_amount', o.gross_amount,$new$);

create or replace function public.set_line_discount(p_client_uuid uuid, p_token uuid, p_line_id uuid, p_discount_type_id uuid,
  p_override uuid default null) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare ol order_lines; s table_sessions; m menu_items; d discount_types; v_actor uuid; v_mgr uuid; pr record; r jsonb := app.idem_get(p_client_uuid);
begin
  if r is not null then return r; end if;
  select * into ol from order_lines where id = p_line_id for update;
  if not found or ol.status <> 'active' then raise exception 'NOT_FOUND: Item not found.'; end if;
  select * into s from table_sessions where id = ol.session_id;
  v_actor := app.require_role(p_token, s.branch_id, array['server','cashier','manager']);
  if s.status not in ('open','billing') then raise exception 'SESSION_CLOSED: This bill is already settled.'; end if;
  select * into m from menu_items where id = ol.menu_item_id;
  if s.package_id is not null and m.id = s.package_id then raise exception 'BAD_INPUT: Change the guests'' type instead.'; end if;
  if p_discount_type_id is not null then
    select * into d from discount_types where id = p_discount_type_id and branch_id = s.branch_id and is_active and group_min_pax is null;
    if not found then raise exception 'BAD_INPUT: Unknown discount.'; end if;
    if d.requires_manager_pin then
      v_mgr := app.require_override(p_override, s.branch_id);
      if v_mgr is null then raise exception 'NEEDS_MANAGER: % needs a manager PIN.', d.name; end if;
    end if;
  end if;
  pr := app.price_line(s.branch_id, ol.unit_price, ol.qty, p_discount_type_id, m.vat_exempt);
  update order_lines set discount_type_id = p_discount_type_id, gross_amount = pr.gross, discount_amount = pr.discount, net_amount = pr.net,
         vatable_sales = pr.vatable, vat_amount = pr.vat, vat_exempt_sales = pr.exempt,
         override_by = case when v_mgr is not null then v_mgr else override_by end
   where id = ol.id;
  return app.idem_put(p_client_uuid, s.branch_id, 'set_line_discount', jsonb_build_object('ok', true, 'net', pr.net));
end $$;
