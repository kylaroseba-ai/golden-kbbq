-- Kyla, Dec 15:
-- SLIP-2   expenses come out of the shift's petty cash fund, at most ₱1,000: an expense that would go past it is refused.
-- DAYREP-1 the shift report covers the whole business day: every cashier shift of the day added together.
select app.patch_fn('public.cash_move(uuid,uuid,text,numeric,text,uuid)',
  $old$  insert into cash_moves(branch_id, shift_id, kind, amount, purpose, approved_by, created_by)$old$,
  $new$  if p_kind = 'expense' and coalesce((select sum(amount) from cash_moves where shift_id = cs.id and kind = 'expense'), 0) + p_amount
       > least(coalesce(nullif(cs.petty_cash_fund, 0), 1000), 1000) then
    raise exception 'PETTY_CASH_LIMIT: Expenses can''t go past the petty cash fund of ₱% (₱% left).', least(coalesce(nullif(cs.petty_cash_fund, 0), 1000), 1000),
      least(coalesce(nullif(cs.petty_cash_fund, 0), 1000), 1000) - coalesce((select sum(amount) from cash_moves where shift_id = cs.id and kind = 'expense'), 0);
  end if;
  insert into cash_moves(branch_id, shift_id, kind, amount, purpose, approved_by, created_by)$new$);

-- numbers in two JSON objects added key by key (other values: the first one's)
create or replace function app.jsonb_add(a jsonb, b jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(k, case when jsonb_typeof(a->k) = 'number' or jsonb_typeof(b->k) = 'number'
           then to_jsonb(coalesce((a->>k)::numeric, 0) + coalesce((b->>k)::numeric, 0)) else coalesce(a->k, b->k) end), '{}')
    from (select jsonb_object_keys(coalesce(a, '{}')) k union select jsonb_object_keys(coalesce(b, '{}'))) keys
$$;

create or replace function public.get_day_shift_report(p_branch uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare s uuid; r jsonb; v jsonb := null; v_list jsonb := '[]';
begin
  perform app.require_role(null, p_branch, array['cashier','manager']);
  for s in select id from cash_shifts where branch_id = p_branch and app.business_date(p_branch, opened_at) = p_date order by opened_at loop
    r := public.get_shift_report(s);
    v_list := v_list || jsonb_build_array(jsonb_build_object('id', s, 'shift_number', r->'shift_number', 'opened_by', r->'opened_by', 'opened_at', r->'opened_at',
      'closed_by', r->'closed_by', 'closed_at', r->'closed_at', 'net_sales', r->'sales_summary'->'net_sales'));
    if v is null then v := r;
    else
      v := v || jsonb_build_object(
        'cash_drawer', app.jsonb_add(v->'cash_drawer', r->'cash_drawer'),
        'sales_summary', app.jsonb_add(v->'sales_summary', r->'sales_summary'),
        'by_method', app.jsonb_add(v->'by_method', r->'by_method'),
        'bills', coalesce((v->>'bills')::int, 0) + coalesce((r->>'bills')::int, 0),
        'voided_bills', coalesce((v->>'voided_bills')::int, 0) + coalesce((r->>'voided_bills')::int, 0),
        'reprints', coalesce((v->>'reprints')::int, 0) + coalesce((r->>'reprints')::int, 0),
        'drawer_opens', coalesce(v->'drawer_opens', '[]') || coalesce(r->'drawer_opens', '[]'),
        'closed_by', r->'closed_by', 'closed_at', r->'closed_at');
    end if;
  end loop;
  if v is null then return jsonb_build_object('business_date', p_date, 'shifts', '[]'); end if;
  return v || jsonb_build_object('business_date', p_date, 'shifts', v_list, 'shift_number', 'Whole day (' || jsonb_array_length(v_list) || ' shifts)',
    'open_shifts', (select count(*) from jsonb_array_elements(v_list) x where x->>'closed_at' is null));
end $$;
