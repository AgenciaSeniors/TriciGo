-- anonymize_old_rides() as production has it: the one of 00792 with the change of 00857.
\set f `awk '/FUNCTION public.anonymize_old_rides\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00792_*.sql`
:f
DO $m00857$
BEGIN
  EXECUTE replace(pg_get_functiondef('public.anonymize_old_rides()'::regprocedure), $old$    RETURNING d.id
  ) SELECT COUNT(*) INTO v_disputes FROM x;
$old$, $new$    RETURNING d.id
  ) SELECT COUNT(*) INTO v_disputes FROM x;
  -- 00857: and the team's notes on them.
  UPDATE public.ride_dispute_notes n SET notes = NULL
    FROM public.ride_disputes d
   WHERE d.id = n.dispute_id AND d.ride_id = ANY (v_old)
     AND d.status IN ('resolved_rider', 'resolved_driver', 'closed') AND n.notes IS NOT NULL;
$new$);
END
$m00857$;
REVOKE ALL ON FUNCTION public.anonymize_old_rides() FROM PUBLIC, anon, authenticated;
