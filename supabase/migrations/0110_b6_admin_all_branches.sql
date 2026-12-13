-- B6: Admin is organization-wide. Anyone given the admin role at one branch holds it at every branch, including
-- branches added later. Kept as real user_branch_roles rows, so RLS (app.my_branches), every RPC role check,
-- notifications and people lists all follow automatically. Owner, manager and staff stay per branch.

create or replace function app.spread_admin_role() returns trigger language plpgsql security definer set search_path = public, app as $$
begin
  if pg_trigger_depth() > 1 then return null; end if;
  if tg_table_name = 'user_branch_roles' then
    insert into user_branch_roles(user_id, branch_id, role)
    select new.user_id, b.id, 'admin' from branches b on conflict do nothing;
  else   -- a new branch: every admin gets it
    insert into user_branch_roles(user_id, branch_id, role)
    select distinct r.user_id, new.id, 'admin' from user_branch_roles r where r.role = 'admin' on conflict do nothing;
  end if;
  return null;
end $$;

create trigger spread_admin_role after insert on user_branch_roles
  for each row when (new.role = 'admin') execute function app.spread_admin_role();
create trigger admins_get_new_branch after insert on branches
  for each row execute function app.spread_admin_role();

-- existing admins
insert into user_branch_roles(user_id, branch_id, role)
select distinct r.user_id, b.id, 'admin' from user_branch_roles r cross join branches b where r.role = 'admin'
on conflict do nothing;
