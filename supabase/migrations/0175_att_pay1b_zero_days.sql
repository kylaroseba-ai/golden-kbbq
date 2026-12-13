-- ATT-PAY-1b follow-up: a day with a time-in but no minutes worked (e.g. in and out the same minute) isn't a day worked.
select app.patch_fn('public.report_payroll_hours(uuid,date,date)',
  $old$      if a->>'first_in' is not null then$old$,
  $new$      if a->>'first_in' is not null and ((a->>'worked_minutes')::int > 0 or (a->>'open')::boolean) then$new$);
