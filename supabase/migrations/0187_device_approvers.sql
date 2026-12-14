-- PIN-APPROVE-1: the Manager PIN dialog lists everyone who can approve on this device's branch —
-- managers, owners and admins with a PIN. (list_device_staff hides owners/admins from the staff sign-in
-- screen, so the dialog's list was empty when only JD or Kyla had a PIN.) verify_pin already accepts their PIN.
create or replace function public.list_device_approvers(p_device_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from devices where id = p_device_id and auth_user_id = auth.uid() and revoked_at is null;
  if v_branch is null then raise exception 'FORBIDDEN: Unknown device.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'role', app.role_of(p.id, v_branch))
      order by p.full_name)
    from profiles p
   where p.is_active and p.pin_hash is not null
     and exists (select 1 from user_branch_roles r where r.user_id = p.id and r.branch_id = v_branch
                   and r.role in ('manager','owner','admin'))), '[]');
end $$;
