-- DISC-3: Taft's discount sheet takes 28.57% off the price for Senior/PWD (and solo diner Senior/PWD),
-- rounded to the centavo: ₱649 → 185.42 off → ₱463.58; ₱749 → 213.99 off → ₱535.01.
-- Branch setting sc_pwd_discount_rate (0.2857 for Taft) switches to that rule; without it, the exact
-- legal formula (price ÷ 1.12 × 80%) stays. Still VAT-exempt either way.
select app.patch_fn('app.price_line(uuid,numeric,numeric,uuid,boolean)',
  $old$    v_unit_net := round(p_unit_price / 1.12 * (1 - d.value), 2);        -- ₱499 → ₱356.43$old$,
  $new$    if app.setting(p_branch, 'sc_pwd_discount_rate') is not null and jsonb_typeof(app.setting(p_branch, 'sc_pwd_discount_rate')) = 'number' then
      v_unit_net := p_unit_price - round(p_unit_price * (app.setting(p_branch, 'sc_pwd_discount_rate') #>> '{}')::numeric, 2);   -- sheet: 649 → 463.58
    else
      v_unit_net := round(p_unit_price / 1.12 * (1 - d.value), 2);        -- ₱499 → ₱356.43
    end if;$new$);

update branches set settings = settings || '{"sc_pwd_discount_rate": 0.2857}'::jsonb where name ilike '%taft%';
