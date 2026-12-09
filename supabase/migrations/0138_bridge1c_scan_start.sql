-- BRIDGE-1c (Dec 9): the ZKTeco keeps months of scans. Only scans from the branch's start date on are brought in
-- (Bridge or USB file), so old history never lands in attendance: TEST from Dec 10, PROD from go-live (Dec 14).
-- Older scans are skipped, not stored; they stay on the time clock.

create or replace function public.set_zk_start(p_branch uuid, p_date date) returns jsonb
language plpgsql security definer set search_path = public, app as $$
begin
  perform app.require_role(null, p_branch, array['manager']);
  update branches set settings = case when p_date is null then settings - 'zk_import_from'
                                      else settings || jsonb_build_object('zk_import_from', p_date) end
   where id = p_branch;
  return jsonb_build_object('zk_import_from', app.setting(p_branch, 'zk_import_from'));
end $$;

-- the start of the branch's start date, or null when none is set
create or replace function app.zk_import_from(p_branch uuid) returns timestamptz language sql stable as $$
  select case when app.setting(p_branch, 'zk_import_from') is null or jsonb_typeof(app.setting(p_branch, 'zk_import_from')) = 'null' then null
              else (select day_from from app.day_bounds(p_branch, (app.setting(p_branch, 'zk_import_from') #>> '{}')::date)) end
$$;

-- import_scans: skip scans before the start date (counted as "old")
select app.patch_fn('public.import_scans(jsonb,text,uuid)',
  $old$  n_new int := 0; n_rec int := 0; n_flag int := 0; n_unknown int := 0; v_flags text[] := '{}';$old$,
  $new$  n_new int := 0; n_rec int := 0; n_flag int := 0; n_unknown int := 0; v_flags text[] := '{}'; v_from timestamptz; n_old int := 0;$new$);
select app.patch_fn('public.import_scans(jsonb,text,uuid)',
  $old$  v_ignore := coalesce(app.setting(v_branch, 'zk_ignore_numbers'), '[]');$old$,
  $new$  v_ignore := coalesce(app.setting(v_branch, 'zk_ignore_numbers'), '[]');
  v_from := app.zk_import_from(v_branch);$new$);
select app.patch_fn('public.import_scans(jsonb,text,uuid)',
  $old$    if v_no is null or v_at is null then continue; end if;$old$,
  $new$    if v_no is null or v_at is null then continue; end if;
    if v_from is not null and v_at < v_from then n_old := n_old + 1; continue; end if;   -- before the start date$new$);
select app.patch_fn('public.import_scans(jsonb,text,uuid)',
  $old$  return jsonb_build_object('new', n_new, 'recorded', n_rec, 'flagged', n_flag, 'unknown', n_unknown);$old$,
  $new$  return jsonb_build_object('new', n_new, 'recorded', n_rec, 'flagged', n_flag, 'unknown', n_unknown, 'old', n_old,
    'import_from', app.setting(v_branch, 'zk_import_from'));$new$);

-- the Bridge learns the start date with its heartbeat; the Setup screen shows it
select app.patch_fn('public.bridge_heartbeat(jsonb)',
  $old$    'zk_ignore', coalesce(app.setting(d.branch_id, 'zk_ignore_numbers'), '[]'));$old$,
  $new$    'zk_ignore', coalesce(app.setting(d.branch_id, 'zk_ignore_numbers'), '[]'),
    'zk_import_from', app.zk_import_from(d.branch_id));$new$);
select app.patch_fn('public.get_zk_scans(uuid,integer)',
  $old$    'ignore', coalesce(app.setting(p_branch, 'zk_ignore_numbers'), '[]'),$old$,
  $new$    'ignore', coalesce(app.setting(p_branch, 'zk_ignore_numbers'), '[]'),
    'import_from', app.setting(p_branch, 'zk_import_from'),$new$);
