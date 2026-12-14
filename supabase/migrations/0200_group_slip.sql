-- GROUP-SLIP-1 (Kyla, Dec 14): the group discount can be set from "Any discounts?" before Print bill, by servers too.
select app.patch_fn('public.set_group_discount(uuid,uuid,boolean)',
  $old$  perform app.require_role(p_token, s.branch_id, array['cashier','manager']);$old$,
  $new$  perform app.require_role(p_token, s.branch_id, array['server','cashier','manager']);$new$);
