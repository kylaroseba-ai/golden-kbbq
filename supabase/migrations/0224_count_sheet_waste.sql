-- COUNT-LAYOUT-1 (Kyla, Dec 17): the closing count shows the Excel's WASTE column. For a frozen meat that column is the
-- trimmings (the grams moved into Trimmings (Meatballs) today, TRIM-1); for everything else it is the waste logged today.
create or replace function public.get_count_sheet(p_branch uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v_day date;
begin
  perform app.assert_branch(p_branch);
  v_day := app.business_date(p_branch);
  return jsonb_build_object('business_date', v_day, 'items', coalesce((
    select jsonb_agg(jsonb_build_object('item_id', i.id,
             'now', coalesce(l.qty_on_hand, 0),
             'opening', coalesce(l.qty_on_hand, 0) - coalesce(m.today, 0),
             'new', coalesce(m.added, 0),
             'waste', coalesce(m.wasted, 0) + coalesce(m.trimmed, 0)))
      from items i left join item_stock_levels l on l.item_id = i.id
      left join (select sm.item_id, sum(sm.qty_delta) today,
                        sum(sm.qty_delta) filter (where sm.movement_type in ('delivery_in','production_in')) added,
                        -sum(sm.qty_delta) filter (where sm.movement_type = 'waste') wasted,
                        -sum(sm.qty_delta) filter (where sm.movement_type = 'production_out' and exists (
                            select 1 from production_runs pr join prep_recipes r on r.id = pr.recipe_id join items o on o.id = r.output_item_id
                             where pr.id = sm.ref_id and o.name = 'Trimmings (Meatballs)')) trimmed
                   from stock_movements sm where sm.branch_id = p_branch and sm.business_date = v_day group by sm.item_id) m on m.item_id = i.id
     where i.branch_id = p_branch and i.is_active), '[]'));
end $$;
