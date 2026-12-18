-- EXPENSES-1b (Kyla, Dec 18): only the amount is required. No category → Etc; no particulars → blank.
select app.patch_fn('public.save_expense(uuid,uuid,uuid,jsonb,uuid)',
  $o$  if length(v_part) < 2 then raise exception 'BAD_INPUT: Write what the expense is for.'; end if;
  if v_cat is null or v_cat not in ('ingredients','meal_allowance','lpg','supplies','other') then raise exception 'BAD_INPUT: Pick a category.'; end if;$o$,
  $n$  v_cat := coalesce(v_cat, 'other');
  if v_cat not in ('ingredients','meal_allowance','lpg','supplies','other') then raise exception 'BAD_INPUT: Unknown category.'; end if;$n$);
-- a drawer expense still needs a purpose on the shift; use the category when nothing is written
select app.patch_fn('public.save_expense(uuid,uuid,uuid,jsonb,uuid)',
  $o$      v_move := public.cash_move(p_token, v_shift, 'expense', v_amount, v_part, p_override);$o$,
  $n$      v_move := public.cash_move(p_token, v_shift, 'expense', v_amount,
                  coalesce(nullif(v_part, ''), case v_cat when 'ingredients' then 'Ingredients' when 'meal_allowance' then 'Meal allowance'
                           when 'lpg' then 'LPG' when 'supplies' then 'Supplies' else 'Expense' end), p_override);$n$);
