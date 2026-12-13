-- CASH-1: the manager signs the closed shift with their PIN on the cashier tablet (no need to switch user),
-- and the shift page lists recent shifts so a form can be reopened, printed or signed later.
drop function public.approve_cash_shift(uuid, uuid);
create or replace function public.approve_cash_shift(p_token uuid, p_shift_id uuid, p_override uuid default null) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare cs cash_shifts; v_actor uuid; v_mgr uuid;
begin
  select * into cs from cash_shifts where id = p_shift_id for update;
  if not found then raise exception 'NOT_FOUND: Shift not found.'; end if;
  v_actor := app.require_role(p_token, cs.branch_id, array['cashier','manager']);
  if cs.closed_at is null then raise exception 'BAD_INPUT: Close the shift before signing it.'; end if;
  if cs.approved_at is not null then raise exception 'ALREADY_DONE: This shift is already signed.'; end if;
  v_mgr := app.require_override(p_override, cs.branch_id);
  if v_mgr is null then
    if app.role_of(v_actor, cs.branch_id) in ('manager','owner','admin') then v_mgr := v_actor;
    else raise exception 'NEEDS_MANAGER: Signing the shift needs a manager PIN.'; end if;
  end if;
  update cash_shifts set approved_by = v_mgr, approved_at = app.now() where id = cs.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.list_recent_shifts(p_terminal_id uuid, p_limit int default 10) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from pos_terminals where id = p_terminal_id;
  if not found then return '[]'; end if;
  perform app.require_role(null, v_branch, array['cashier','manager']);
  return coalesce((select jsonb_agg(x order by x->>'closed_at' desc) from (
    select jsonb_build_object('id', cs.id, 'opened_at', cs.opened_at, 'closed_at', cs.closed_at,
             'cashier', (select full_name from profiles where id = cs.cashier_id), 'over_short', cs.over_short,
             'signed', cs.approved_at is not null) x
      from cash_shifts cs where cs.terminal_id = p_terminal_id and cs.closed_at is not null
     order by cs.closed_at desc limit greatest(1, least(coalesce(p_limit, 10), 50))) q), '[]');
end $$;
