-- SUPERVISOR-1 (Kyla, Dec 14): "Assistant manager" (role supervisor) can approve manager-PIN actions on a shared
-- device, but has no manager screens or data (dashboard, reports, stock, staff). They keep their work role
-- (e.g. cashier), which stays their main role. Only the owner/admin can give it, like manager.
alter table user_branch_roles drop constraint user_branch_roles_role_check;
alter table user_branch_roles add constraint user_branch_roles_role_check
  check (role in ('owner','admin','manager','supervisor','cashier','server','kitchen','dispatch','utility'));

-- ranked last, so a supervisor's main role stays their work role
create or replace function app.role_rank(p_role text) returns int language sql immutable as $$
  select array_position(array['owner','admin','manager','cashier','dispatch','kitchen','server','utility','supervisor'], p_role)
$$;

select app.patch_fn('app.require_override(uuid,uuid)',
  $old$  if v_role not in ('manager','owner','admin') then raise exception 'OVERRIDE_INVALID: Override needs a manager.'; end if;$old$,
  $new$  if not app.has_any_role(v_user, p_branch, array['manager','supervisor']) then raise exception 'OVERRIDE_INVALID: Override needs a manager.'; end if;$new$);
select app.patch_fn('app.override_by(uuid,uuid,uuid)',
  $old$  if app.role_of(v_actor, p_branch) in ('manager','owner','admin') then return v_actor; end if;$old$,
  $new$  if app.has_any_role(v_actor, p_branch, array['manager']) then return v_actor; end if;$new$);
select app.patch_fn('public.verify_pin(uuid,uuid,text,text)',
  $old$    if v_role not in ('manager','owner','admin') then$old$,
  $new$    if not app.has_any_role(p_user_id, d.branch_id, array['manager','supervisor']) then$new$);
select app.patch_fn('public.list_device_approvers(uuid)',
  $old$and r.role in ('manager','owner','admin'))$old$,
  $new$and r.role in ('manager','owner','admin','supervisor'))$new$);
select app.patch_fn('public.save_person(uuid,jsonb)',
  $old$r not in ('owner','admin','manager','cashier','server','kitchen','dispatch','utility')$old$,
  $new$r not in ('owner','admin','manager','supervisor','cashier','server','kitchen','dispatch','utility')$new$);
select app.patch_fn('app.assert_can_grant(uuid,uuid,text[])',
  $old$  if 'manager' = any(p_roles) and v_top not in ('owner','admin') then
    raise exception 'FORBIDDEN: Only the owner can give manager access.';$old$,
  $new$  if p_roles && array['manager','supervisor'] and v_top not in ('owner','admin') then
    raise exception 'FORBIDDEN: Only the owner can give manager or assistant manager access.';$new$);
