-- Rehearsal of migration 00695 (the pickup in the support alert title) against prod.
--
-- Everything runs in one DO block that always ends with an error, so the transaction rolls back and
-- prod is left as it was: the error message is the result,
--   "REHEARSAL 00695: <n> checks, <f> failures. <ms> ms | <each failure>".
-- It reads the text of the alert for the last ride of the demo passenger, changing that ride's
-- addresses inside the block; nothing is sent.
--
-- prod-rehearsal.sql is this file with the migration pasted in; make-rehearsal.py builds it:
--   python -I supabase/tests/00695/make-rehearsal.py
-- Run prod-rehearsal.sql in the SQL Editor or through execute_sql, before applying 00695.
DO $rehearsal$
DECLARE
  c_mig_md5  constant text := '__MIGRATION_MD5__';
  v_mig      text := $mig$__MIGRATION__$mig$;
  c_rider    constant uuid := 'f2b1564e-c0b3-44e5-86e7-7b2c5a0ff7ad';  -- demo passenger
  c_long     constant text := 'Avenida Salvador Allende entre Calle Infanta y Calle Belascoaín, Centro Habana';
  v_t0       timestamptz := clock_timestamp();
  v_checks   integer := 0;
  v_fails    text := '';
  v_ride     uuid;
  v_code     text;
  v_text     jsonb;
  v_err      text;
BEGIN
  IF md5(v_mig) <> c_mig_md5 THEN
    RAISE EXCEPTION 'REHEARSAL 00695: the migration text changed on the way (md5 %, length %)',
      md5(v_mig), length(v_mig);
  END IF;

  SELECT id INTO v_ride FROM public.rides WHERE customer_id = c_rider ORDER BY created_at DESC LIMIT 1;
  IF v_ride IS NULL THEN
    RAISE EXCEPTION 'REHEARSAL 00695: the demo passenger has no ride to read';
  END IF;
  v_code := public._ride_short_code(v_ride);
  UPDATE public.rides
     SET pickup_address = 'Calle 23 e/ L y M, Vedado', dropoff_address = 'Hotel Nacional de Cuba'
   WHERE id = v_ride;

  -- R. Before the migration the title has no address.
  v_text := public._support_alert_text(v_ride, 'help');
  v_checks := v_checks + 1;
  IF position('Calle 23' IN v_text->>'title') > 0 THEN
    v_fails := v_fails || ' | R1 the pickup was already in the title: ' || (v_text->>'title');
  END IF;

  EXECUTE v_mig;

  -- A. A rider asking for help: the pickup in the title, the rest in the body.
  v_text := public._support_alert_text(v_ride, 'help');
  v_checks := v_checks + 1;
  IF v_text->>'title' IS DISTINCT FROM 'Pide ayuda · Calle 23 e/ L y M, Vedado' THEN
    v_fails := v_fails || ' | A1 help title: ' || COALESCE(v_text->>'title', 'null');
  END IF;
  v_checks := v_checks + 1;
  IF NOT (v_text->>'body' LIKE '% · ' || v_code || ' · Espera % min · Destino: Hotel Nacional de Cuba') THEN
    v_fails := v_fails || ' | A2 body: ' || COALESCE(v_text->>'body', 'null');
  END IF;

  -- B. A ride waiting with no driver.
  v_text := public._support_alert_text(v_ride, 'waiting');
  v_checks := v_checks + 1;
  IF v_text->>'title' IS DISTINCT FROM 'Sin conductor · Calle 23 e/ L y M, Vedado' THEN
    v_fails := v_fails || ' | B1 waiting title: ' || COALESCE(v_text->>'title', 'null');
  END IF;

  -- C. A long pickup is cut to 50 characters.
  UPDATE public.rides SET pickup_address = c_long WHERE id = v_ride;
  v_text := public._support_alert_text(v_ride, 'help');
  v_checks := v_checks + 1;
  IF v_text->>'title' IS DISTINCT FROM 'Pide ayuda · ' || left(c_long, 49) || '…' THEN
    v_fails := v_fails || ' | C1 long title: ' || COALESCE(v_text->>'title', 'null');
  END IF;

  -- D. No pickup and no destination still give a title and a body.
  UPDATE public.rides SET pickup_address = '  ', dropoff_address = '' WHERE id = v_ride;
  v_text := public._support_alert_text(v_ride, 'help');
  v_checks := v_checks + 1;
  IF v_text->>'title' IS DISTINCT FROM 'Pide ayuda · recogida sin dirección'
     OR NOT (v_text->>'body' LIKE '% · Destino: —') THEN
    v_fails := v_fails || ' | D1 empty addresses: ' || COALESCE(v_text::text, 'null');
  END IF;

  -- E. A client still cannot read it.
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', c_rider::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c_rider, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public._support_alert_text(v_ride, 'help');
    v_err := 'allowed';
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  EXECUTE 'RESET ROLE';
  v_checks := v_checks + 1;
  IF v_err IS DISTINCT FROM '42501' THEN v_fails := v_fails || ' | E1 a client read the alert: ' || v_err; END IF;

  RAISE EXCEPTION 'REHEARSAL 00695: % checks, % failures. % ms%',
    v_checks, (length(v_fails) - length(replace(v_fails, ' | ', ''))) / 3,
    round(extract(epoch FROM clock_timestamp() - v_t0) * 1000), v_fails;
END
$rehearsal$;
