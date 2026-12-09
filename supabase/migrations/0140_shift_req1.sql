-- SHIFT-REQ-1 (Dec 9): on a cashier station, a bill can only be settled while a cashier shift is open on it, so every
-- payment lands in a shift's cash count, handover slip and day form. Opening tables, orders and refills don't need a
-- shift. (A manager on a personal login, not on the cashier station, can still settle — e.g. for tests or a fix-up.)

select app.patch_fn('public.settle_bill(uuid,uuid,uuid,jsonb,jsonb,uuid,text)',
  $old$    select id into v_shift from cash_shifts where terminal_id = term.id and closed_at is null order by opened_at desc limit 1;$old$,
  $new$    select id into v_shift from cash_shifts where terminal_id = term.id and closed_at is null order by opened_at desc limit 1;
    if v_shift is null then
      raise exception 'NO_SHIFT: Open your cashier shift first (Cashier shift → Open shift), then settle the bill.';
    end if;$new$);
