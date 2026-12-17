-- COUNT-OPEN-1 (Kyla, Dec 17): a count done during the day (e.g. last night's closing imported in the morning) is the
-- day's starting point. Opening = stock now minus today's other movements (sales, refills, prep, deliveries, waste),
-- so a count adjustment made today no longer drags Opening back to the stock from before the count.
select app.patch_fn('public.get_count_sheet(uuid)',
  $o$      left join (select sm.item_id, sum(sm.qty_delta) today,$o$,
  $n$      left join (select sm.item_id, sum(sm.qty_delta) filter (where sm.movement_type <> 'count_adjustment') today,$n$);
