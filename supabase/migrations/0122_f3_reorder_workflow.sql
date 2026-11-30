-- F3: reorder requests start in the kitchen.
--   draft (kitchen or manager adds items) → submitted (kitchen sends it; manager + owner notified)
--   → manager approves, only after every line is physically checked → owner (JD) gives final approval,
--   or, when JD is away, the branch manager approves for him with a required note (Kyla, Nov 30)
--   → ordered → received.
-- The counted quantity is recorded on the request only; stock is corrected by a stock count (Kyla, Nov 30).
alter table reorder_lists drop constraint reorder_lists_status_check;
alter table reorder_lists add constraint reorder_lists_status_check
  check (status in ('draft','submitted','manager_approved','owner_approved','ordered','received','rejected'));
alter table reorder_lists add column submitted_by uuid references profiles, add column submitted_at timestamptz,
  add column owner_away_note text;
alter table reorder_lines add column checked_qty numeric(14,3), add column checked_by uuid references profiles,
  add column checked_at timestamptz;

-- Suggested quantity (B3, P0-6): par − on hand; with no par, 2 × alert level − on hand; never less than one count unit.
create or replace function app.suggest_reorder_qty(i items) returns numeric language sql stable as $$
  select greatest(case when i.par_level > 0 then i.par_level else 2 * i.reorder_level end
                  - greatest(coalesce((select qty_on_hand from item_stock_levels where item_id = i.id), 0), 0), i.count_unit_factor)
$$;

-- The branch's open request (draft or submitted) that new items go into; created if there is none.
create or replace function app.open_reorder_list(p_branch uuid, p_actor uuid) returns uuid language plpgsql as $$
declare v uuid;
begin
  perform pg_advisory_xact_lock(hashtext('reorder_draft:' || p_branch::text));
  select id into v from reorder_lists where branch_id = p_branch and status in ('draft','submitted') order by created_at desc limit 1;
  if v is null then insert into reorder_lists(branch_id, created_by) values (p_branch, p_actor) returning id into v; end if;
  return v;
end $$;

create or replace function public.add_to_reorder(p_token uuid, p_branch uuid, p_item_id uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare v_actor uuid; i items; v_list uuid; v_qty numeric;
begin
  v_actor := app.require_role(p_token, p_branch, array['kitchen','manager']);
  select * into i from items where id = p_item_id and branch_id = p_branch and is_active;
  if not found then raise exception 'BAD_INPUT: Unknown item.'; end if;
  v_list := app.open_reorder_list(p_branch, v_actor);
  if exists (select 1 from reorder_lines where list_id = v_list and item_id = i.id) then
    return jsonb_build_object('status', 'already', 'list_id', v_list, 'name', i.name);
  end if;
  v_qty := app.suggest_reorder_qty(i);
  insert into reorder_lines(branch_id, list_id, item_id, supplier_id, suggested_qty, final_qty, est_unit_price)
  values (p_branch, v_list, i.id, i.default_supplier_id, v_qty, v_qty,
    coalesce((select last_unit_price from supplier_items si where si.supplier_id = i.default_supplier_id and si.item_id = i.id),
             (select avg_unit_cost from item_stock_levels where item_id = i.id)));
  return jsonb_build_object('status', 'added', 'list_id', v_list, 'name', i.name, 'suggested_qty', v_qty);
end $$;

-- "List all low and out items": every bought item at or below its alert level (par 0 no longer skips it),
-- added to the open request; items already on it are left as they are.
create or replace function public.generate_reorder_list(p_token uuid, p_branch uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare v_actor uuid; v_list uuid;
begin
  v_actor := app.require_role(p_token, p_branch, array['kitchen','manager']);
  v_list := app.open_reorder_list(p_branch, v_actor);
  insert into reorder_lines(branch_id, list_id, item_id, supplier_id, suggested_qty, final_qty, est_unit_price)
  select p_branch, v_list, i.id, i.default_supplier_id, app.suggest_reorder_qty(i), app.suggest_reorder_qty(i),
         coalesce((select last_unit_price from supplier_items si where si.supplier_id = i.default_supplier_id and si.item_id = i.id), l.avg_unit_cost)
    from items i left join item_stock_levels l on l.item_id = i.id
   where i.branch_id = p_branch and i.is_active and i.stage in ('raw','resale','supply')
     and (i.reorder_level > 0 or i.par_level > 0) and coalesce(l.qty_on_hand, 0) <= i.reorder_level
  on conflict (list_id, item_id) do nothing;
  return public.get_reorder_list(v_list);
end $$;

-- Kitchen sends the request to the manager and the owner.
create or replace function public.submit_reorder(p_token uuid, p_list_id uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare rl reorder_lists; v_actor uuid; v_name text;
begin
  select * into rl from reorder_lists where id = p_list_id for update;
  if not found then raise exception 'NOT_FOUND: Reorder list not found.'; end if;
  v_actor := app.require_role(p_token, rl.branch_id, array['kitchen','manager']);
  if rl.status <> 'draft' then raise exception 'BAD_STATE: Only a draft can be submitted.'; end if;
  if not exists (select 1 from reorder_lines where list_id = rl.id) then raise exception 'BAD_INPUT: Add at least one item first.'; end if;
  update reorder_lists set status = 'submitted', submitted_by = v_actor, submitted_at = app.now() where id = rl.id;
  select full_name into v_name from profiles where id = v_actor;
  perform app.notify(rl.branch_id, array['manager','owner'], 'reorder_submitted', 'Reorder request from ' || coalesce(v_name, 'the kitchen'),
    (select count(*) from reorder_lines where list_id = rl.id) || ' item(s). Have staff double-check each line before approving.',
    'reorder_lists', rl.id, 'high');
  return public.get_reorder_list(rl.id);
end $$;

-- Physical check of one line: the counted quantity on hand, in count units; who and when are recorded.
create or replace function public.check_reorder_line(p_token uuid, p_list_id uuid, p_item_id uuid, p_counted_count numeric) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare rl reorder_lists; v_actor uuid;
begin
  select * into rl from reorder_lists where id = p_list_id;
  if not found then raise exception 'NOT_FOUND: Reorder list not found.'; end if;
  v_actor := app.require_role(p_token, rl.branch_id, array['kitchen','manager']);
  if rl.status not in ('draft','submitted') then raise exception 'LOCKED: This list is already approved.'; end if;
  if p_counted_count is null or p_counted_count < 0 then raise exception 'BAD_INPUT: Enter the quantity you counted.'; end if;
  update reorder_lines x set checked_qty = round(p_counted_count * i.count_unit_factor, 3), checked_by = v_actor, checked_at = app.now()
    from items i where i.id = x.item_id and x.list_id = p_list_id and x.item_id = p_item_id;
  if not found then raise exception 'NOT_FOUND: That item is not on this list.'; end if;
  return public.get_reorder_list(p_list_id);
end $$;

-- Remove a line before approval.
create or replace function public.remove_reorder_line(p_token uuid, p_list_id uuid, p_item_id uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare rl reorder_lists;
begin
  select * into rl from reorder_lists where id = p_list_id;
  perform app.require_role(p_token, rl.branch_id, array['kitchen','manager']);
  if rl.status not in ('draft','submitted') then raise exception 'LOCKED: This list is already approved.'; end if;
  delete from reorder_lines where list_id = p_list_id and item_id = p_item_id;
  return public.get_reorder_list(p_list_id);
end $$;

-- Editing quantities: kitchen in a draft; manager in a draft or a submitted request; owner after manager approval.
create or replace function public.update_reorder_line(p_token uuid, p_list_id uuid, p_item_id uuid, p_final_qty_count numeric) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare rl reorder_lists; v_actor uuid; v_mgr boolean; v_owner boolean;
begin
  select * into rl from reorder_lists where id = p_list_id;
  v_actor := app.require_role(p_token, rl.branch_id, array['kitchen','manager']);
  v_mgr := app.has_any_role(v_actor, rl.branch_id, array['manager']);
  v_owner := app.role_of(v_actor, rl.branch_id) in ('owner','admin');
  if rl.status = 'draft' or (rl.status = 'submitted' and v_mgr) or (rl.status = 'manager_approved' and v_owner) then
    update reorder_lines x set final_qty = round(p_final_qty_count * i.count_unit_factor, 3)
      from items i where i.id = x.item_id and x.list_id = p_list_id and x.item_id = p_item_id;
  else
    raise exception 'LOCKED: This list can no longer be edited.';
  end if;
  return public.get_reorder_list(p_list_id);
end $$;

-- Manager approval needs every line physically checked.
select app.patch_fn('public.approve_reorder(uuid,uuid,text)',
  '    if rl.status <> ''draft'' then raise exception ''BAD_STATE: Only a draft can get manager approval.''; end if;',
  '    if rl.status not in (''draft'',''submitted'') then raise exception ''BAD_STATE: Only a draft or submitted request can get manager approval.''; end if;
    if exists (select 1 from reorder_lines where list_id = rl.id and checked_at is null) then
      raise exception ''NOT_CHECKED: Have staff double-check every line before approving.'';
    end if;');

-- Final approval for JD when he is away: a branch manager, with a note saying why.
create or replace function public.approve_reorder_for_owner(p_token uuid, p_list_id uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare rl reorder_lists; v_actor uuid; v_name text;
begin
  select * into rl from reorder_lists where id = p_list_id for update;
  if not found then raise exception 'NOT_FOUND: Reorder list not found.'; end if;
  v_actor := app.require_role(p_token, rl.branch_id, array['manager']);
  if rl.status <> 'manager_approved' then raise exception 'BAD_STATE: The branch manager must approve first.'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'REASON_REQUIRED: Say why JD can''t approve (e.g. "JD away until Dec 9").'; end if;
  update reorder_lists set status = 'owner_approved', owner_approved_by = v_actor, owner_approved_at = app.now(), owner_away_note = trim(p_note)
   where id = rl.id;
  select full_name into v_name from profiles where id = v_actor;
  perform app.notify(rl.branch_id, array['owner'], 'reorder_approved_for_owner', 'Reorder approved for you by ' || coalesce(v_name, 'the manager'),
    trim(p_note), 'reorder_lists', rl.id, 'high');
  return public.get_reorder_list(rl.id);
end $$;

-- Detail: who submitted, each line's physical check, and the "for JD" note.
select app.patch_fn('app.get_reorder_list__impl(uuid)',
  '''owner_name'', (select full_name from profiles where id = rl.owner_approved_by),',
  '''owner_name'', (select full_name from profiles where id = rl.owner_approved_by),
    ''submitted_name'', (select full_name from profiles where id = rl.submitted_by),
    ''owner_is_owner'', (select app.role_of(rl.owner_approved_by, rl.branch_id) in (''owner'',''admin'')),');
select app.patch_fn('app.get_reorder_list__impl(uuid)',
  '''est_unit_price'', x.est_unit_price, ''est_cost'', round(x.final_qty * coalesce(x.est_unit_price,0), 2))',
  '''est_unit_price'', x.est_unit_price, ''est_cost'', round(x.final_qty * coalesce(x.est_unit_price,0), 2),
        ''on_hand'', (select qty_on_hand from item_stock_levels where item_id = i.id),
        ''checked_qty'', x.checked_qty, ''checked_at'', x.checked_at, ''checked_by_name'', (select full_name from profiles where id = x.checked_by))');

-- Kitchen can open reorder lists too (they were manager-only); costs stay hidden from roles that can't see them.
create or replace function public.list_reorder_lists(p_branch uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
begin
  perform app.require_role(null, p_branch, array['kitchen','manager']);
  return app.strip_costs_unless(p_branch, app.list_reorder_lists__impl(p_branch => p_branch));
end $$;
create or replace function public.get_reorder_list(p_list_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v_branch uuid := (select branch_id from reorder_lists where id = p_list_id);
begin
  perform app.require_role(null, v_branch, array['kitchen','manager']);
  return app.strip_costs_unless(v_branch, app.get_reorder_list__impl(p_list_id => p_list_id));
end $$;

-- a submitted request can be rejected too
select app.patch_fn('public.reject_reorder(uuid,uuid,text)',
  'if rl.status not in (''draft'',''manager_approved'') then', 'if rl.status not in (''draft'',''submitted'',''manager_approved'') then');
