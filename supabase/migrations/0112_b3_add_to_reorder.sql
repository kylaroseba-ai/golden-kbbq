-- B3: add one item to the branch's draft reorder list (from the dashboard, and later from notifications).
-- Suggested quantity: par − on hand; with no par set, 2 × alert level − on hand; at least one count unit.
create or replace function public.add_to_reorder(p_token uuid, p_branch uuid, p_item_id uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare v_actor uuid; i items; v_on numeric; v_list uuid; v_qty numeric; v_price numeric;
begin
  v_actor := app.require_role(p_token, p_branch, array['manager']);
  select * into i from items where id = p_item_id and branch_id = p_branch and is_active;
  if not found then raise exception 'BAD_INPUT: Unknown item.'; end if;
  perform pg_advisory_xact_lock(hashtext('reorder_draft:' || p_branch::text));
  select id into v_list from reorder_lists where branch_id = p_branch and status = 'draft' order by created_at desc limit 1;
  if v_list is null then
    insert into reorder_lists(branch_id, created_by) values (p_branch, v_actor) returning id into v_list;
  elsif exists (select 1 from reorder_lines where list_id = v_list and item_id = i.id) then
    return jsonb_build_object('status', 'already', 'list_id', v_list, 'name', i.name);
  end if;
  select coalesce(qty_on_hand, 0) into v_on from item_stock_levels where item_id = i.id;
  v_qty := greatest(case when i.par_level > 0 then i.par_level else 2 * i.reorder_level end - greatest(coalesce(v_on, 0), 0), i.count_unit_factor);
  v_price := coalesce((select last_unit_price from supplier_items si where si.supplier_id = i.default_supplier_id and si.item_id = i.id),
                      (select avg_unit_cost from item_stock_levels where item_id = i.id));
  insert into reorder_lines(branch_id, list_id, item_id, supplier_id, suggested_qty, final_qty, est_unit_price)
  values (p_branch, v_list, i.id, i.default_supplier_id, v_qty, v_qty, v_price);
  return jsonb_build_object('status', 'added', 'list_id', v_list, 'name', i.name, 'suggested_qty', v_qty);
end $$;
