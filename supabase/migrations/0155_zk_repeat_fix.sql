-- ZK-BREAK-1b follow-up: a repeat scan is compared with the person's recorded scan just before it
-- (not their latest scan), so a re-checked morning repeat is skipped as a repeat instead of flagged.
select app.patch_fn('public.import_scans(jsonb,text,uuid)',
  $old$z.result = 'recorded' and z.id <> v_id;$old$,
  $new$z.result = 'recorded' and z.id <> v_id and z.scanned_at <= v_at;$new$);
