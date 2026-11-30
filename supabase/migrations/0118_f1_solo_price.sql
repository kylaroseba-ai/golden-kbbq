-- F1: managers can set a package's solo-diner price in Setup → Menu (blank = no solo price).
-- The price rule itself is unchanged (0102): exactly 1 guest at the table → solo price.
select app.patch_fn('public.upsert_menu_item(uuid,uuid,jsonb)',
  '  if v_old is distinct from (p_row->>''price'')::numeric then',
  '  if p_row ? ''solo_price'' then
    update menu_items set solo_price = nullif(p_row->>''solo_price'', '''')::numeric where id = v_id and branch_id = p_branch;
  end if;
  if v_old is distinct from (p_row->>''price'')::numeric then');
