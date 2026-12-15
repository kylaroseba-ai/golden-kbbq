-- OPEN-RACE-1 (Kyla, Dec 14): a double tap on "Open table" while the server was slow opened T4 twice, one second apart.
-- Opening now locks the tables first, so a second request waits and then gets "That table already has an open bill."
select app.patch_fn('public.open_session(uuid,uuid,uuid,uuid,uuid[],uuid,jsonb,uuid,timestamptz,uuid)',
  $old$  if coalesce(array_length(p_table_ids, 1), 0) = 0 then raise exception 'BAD_INPUT: Pick at least one table.'; end if;$old$,
  $new$  if coalesce(array_length(p_table_ids, 1), 0) = 0 then raise exception 'BAD_INPUT: Pick at least one table.'; end if;
  perform 1 from dining_tables where id = any(p_table_ids) order by id for update;$new$);
