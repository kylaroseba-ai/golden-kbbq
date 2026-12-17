-- CASH-3: when the shift's expenses were more than the petty cash (paid from the change fund, refilled at closing),
-- "petty cash left" shows 0, not a negative amount.
select app.patch_fn('public.get_cash_endorsement(uuid)',
  $old$'petty_left', x.start - x.petty,$old$,
  $new$'petty_left', greatest(0, x.start - x.petty),$new$);
