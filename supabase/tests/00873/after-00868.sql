-- The cancel_ride that 00868 (TG-90) leaves: 00873 has to find its place in it too. The helper answers what it answers for a
-- ride for now.
SET ROLE tricigo_owner;
CREATE FUNCTION public._scheduled_price_cancel_free(p_ride public.rides) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
DO $patch$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.cancel_ride(uuid,text)', NULL,
     $x$  v_canceled_by := v_caller_uid;$x$,
     $x$  -- 00868: the right belongs to this ride and rider, independent of the supplied reason.
  IF v_is_customer AND public._scheduled_price_cancel_free(v_ride)
     AND NULLIF(btrim(p_reason),'') IS NULL THEN
    p_reason := 'scheduled_price_rose';
  END IF;
  v_canceled_by := v_caller_uid;$x$),
    ('public.cancel_ride(uuid,text)', '6ae1d33742d68692beb1b41468181be6',
     $x$  v_eligible := v_active AND NOT v_within_grace AND NOT v_reason_exempt;$x$,
     $x$  v_eligible := v_active AND NOT v_within_grace AND NOT v_reason_exempt
    AND NOT (v_is_customer AND public._scheduled_price_cancel_free(v_ride));  -- 00868$x$)
  ) AS t(fn, after_md5, old_text, new_text)
  LOOP
    EXECUTE replace(pg_get_functiondef(r.fn::regprocedure), r.old_text, r.new_text);
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = r.fn::regprocedure) <> r.after_md5 THEN
      RAISE EXCEPTION '% is not the body 00868 leaves', r.fn;
    END IF;
  END LOOP;
END
$patch$;
RESET ROLE;
