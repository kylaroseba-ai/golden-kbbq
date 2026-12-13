-- F8: one delivery session can hold several suppliers. Each supplier is still saved as its own delivery
-- (supplier history and prices stay right), but all of them save together or not at all.
create or replace function public.receive_deliveries(p_client_uuid uuid, p_token uuid, p_branch uuid, p_deliveries jsonb) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare d jsonb; l jsonb; i items; k int := 0; v_out jsonb := '[]'; v_sum numeric := 0; x jsonb; r jsonb := app.idem_get(p_client_uuid);
begin
  if r is not null then return r; end if;
  perform app.require_role(p_token, p_branch, array['kitchen','manager']);
  if jsonb_array_length(coalesce(p_deliveries, '[]')) = 0 then raise exception 'BAD_INPUT: Add at least one supplier.'; end if;
  -- check everything first, so a mistake on the third supplier doesn't leave the first two half-saved
  for d in select * from jsonb_array_elements(p_deliveries) loop
    k := k + 1;
    if jsonb_array_length(coalesce(d->'lines', '[]')) = 0 then raise exception 'BAD_INPUT: Supplier % has no lines.', k; end if;
    for l in select * from jsonb_array_elements(d->'lines') loop
      select * into i from items where id = (l->>'item_id')::uuid and branch_id = p_branch;
      if not found then raise exception 'BAD_INPUT: Unknown item on supplier %.', k; end if;
      if coalesce((l->>'qty')::numeric, 0) <= 0 then raise exception 'BAD_INPUT: % needs a quantity.', i.name; end if;
      if i.tracks_expiry and nullif(l->>'expiry_date', '') is null then raise exception 'EXPIRY_REQUIRED: % needs an expiry date.', i.name; end if;
    end loop;
  end loop;
  k := 0;
  for d in select * from jsonb_array_elements(p_deliveries) loop
    k := k + 1;
    x := public.receive_delivery(md5(p_client_uuid::text || ':' || k)::uuid, p_token, p_branch, d);
    v_out := v_out || jsonb_build_array(x);
    v_sum := v_sum + coalesce((x->>'total')::numeric, 0);
  end loop;
  return app.idem_put(p_client_uuid, p_branch, 'receive_deliveries', jsonb_build_object('deliveries', v_out, 'count', k, 'total', v_sum));
end $$;
