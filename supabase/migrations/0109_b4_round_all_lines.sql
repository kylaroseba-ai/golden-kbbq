-- B4: a refill round counts as served only when ALL its lines are served (meat and side dishes).
-- Replaces SPEC §6.4 "all meat lines; unserved side dishes don't block" (Kyla, Nov 2026).
select app.patch_fn('app.refresh_round(uuid)',
  'if t.source = ''refill_round'' and v_meat_open = 0 then',
  'if t.source = ''refill_round'' and v_open = 0 then');
