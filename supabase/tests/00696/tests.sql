-- Each check records its own error so RED exercises every regression.
CREATE FUNCTION pg_temp.ids(q text, la double precision, ln double precision) RETURNS text
LANGUAGE sql AS $$ SELECT coalesce(string_agg(id::text, ',' ORDER BY o), '') FROM public.search_pois_smart(q, la, ln, 30000, 10) WITH ORDINALITY AS t(id,a,b,c,d,e,f,g,h,i,j,k,l,m,n,dist,p,q2,r,s,u,o) $$;
CREATE FUNCTION pg_temp.ref_ids(q text, la double precision, ln double precision) RETURNS text
LANGUAGE sql AS $$ SELECT coalesce(string_agg(id::text, ',' ORDER BY o), '') FROM ref.search_pois_smart_00583(q, la, ln, 30000, 10) WITH ORDINALITY AS t(id,a,b,c,d,e,f,g,h,i,j,k,l,m,n,dist,p,q2,r,s,u,o) $$;

DO $test$
BEGIN
  IF NOT (position(',1,' IN ',' || pg_temp.ids('capitolio', NULL, NULL) || ',') > 0) THEN
    INSERT INTO rehearsal._t_fail VALUES ('N1', 'no origin must find El Capitolio');
  END IF;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('N1', SQLERRM);
END $test$;

DO $test$
BEGIN
  IF NOT (pg_temp.ids('capitolio', -25.4572, -54.5894) = pg_temp.ids('capitolio', NULL, NULL) AND pg_temp.ids('capitolio', NULL, NULL) <> '') THEN
    INSERT INTO rehearsal._t_fail VALUES ('N2', 'Paraguay must equal national');
  END IF;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('N2', SQLERRM);
END $test$;

DO $test$
BEGIN
  IF NOT (pg_temp.ids('capitolio', 25.7617, -80.1918) = pg_temp.ids('capitolio', NULL, NULL) AND pg_temp.ids('capitolio', NULL, NULL) <> '') THEN
    INSERT INTO rehearsal._t_fail VALUES ('N3', 'Miami must equal national');
  END IF;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('N3', SQLERRM);
END $test$;

DO $test$
BEGIN
  IF NOT (pg_temp.ids('capitolio', 'NaN'::float8, -82.3597) = pg_temp.ids('capitolio', NULL, NULL) AND pg_temp.ids('capitolio', NULL, NULL) <> '') THEN
    INSERT INTO rehearsal._t_fail VALUES ('N4', 'NaN must equal national');
  END IF;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('N4', SQLERRM);
END $test$;

DO $test$
BEGIN
  IF NOT (position(',1,' IN ',' || pg_temp.ids('capitolio', 23.71, -82.36) || ',') > 0 AND position(',1,' IN ',' || pg_temp.ids('capitolio', 23.69, -82.36) || ',') = 0) THEN
    INSERT INTO rehearsal._t_fail VALUES ('N5', 'bbox edge must distinguish national and local');
  END IF;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('N5', SQLERRM);
END $test$;

DO $test$
BEGIN
  IF NOT (EXISTS (SELECT 1 FROM public.search_pois_smart('capitolio', NULL, NULL, 30000, 10)) AND NOT EXISTS (SELECT 1 FROM public.search_pois_smart('capitolio', NULL, NULL, 30000, 10) WHERE distance_m IS NOT NULL)) THEN
    INSERT INTO rehearsal._t_fail VALUES ('N6', 'national distances must be NULL with nonempty results');
  END IF;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('N6', SQLERRM);
END $test$;

DO $test$
BEGIN
  IF NOT (position(',2,' IN ',' || pg_temp.ids('farmacia', NULL, NULL) || ',') > 0 AND position(',3,' IN ',' || pg_temp.ids('farmacia', NULL, NULL) || ',') > 0) THEN
    INSERT INTO rehearsal._t_fail VALUES ('N7', 'national keyword must reach both provinces');
  END IF;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('N7', SQLERRM);
END $test$;

DO $test$
BEGIN
  IF NOT (position(',2,' IN ',' || pg_temp.ids('farmacia', 23.1352, -82.3597) || ',') > 0 AND position(',3,' IN ',' || pg_temp.ids('farmacia', 23.1352, -82.3597) || ',') = 0 AND position(',1,' IN ',' || pg_temp.ids('capitolio', 20.0247, -75.8219) || ',') = 0) THEN
    INSERT INTO rehearsal._t_fail VALUES ('L1', 'local radius must be preserved');
  END IF;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('L1', SQLERRM);
END $test$;

DO $test$
BEGIN
  IF NOT (EXISTS (SELECT 1 FROM public.search_pois_smart('capitolio', 23.1352, -82.3597, 30000, 10) WHERE id = 1 AND distance_m < 1000)) THEN
    INSERT INTO rehearsal._t_fail VALUES ('L2', 'local distance must be set');
  END IF;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('L2', SQLERRM);
END $test$;

DO $test$
BEGIN
  IF NOT ((SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.search_pois_smart(text,double precision,double precision,integer,integer)'::regprocedure) = '35df27580333180ed2b64ee34d5449b8') THEN
    INSERT INTO rehearsal._t_fail VALUES ('B1', 'patched body hash must match');
  END IF;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('B1', SQLERRM);
END $test$;

DO $test$
BEGIN
  IF NOT (has_function_privilege('anon', 'public.search_pois_smart(text,double precision,double precision,integer,integer)', 'EXECUTE')) THEN
    INSERT INTO rehearsal._t_fail VALUES ('G1', 'anon must keep EXECUTE');
  END IF;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('G1', SQLERRM);
END $test$;

DO $test$
DECLARE q text; la double precision; ln double precision;
BEGIN
  FOR la, ln IN SELECT * FROM (VALUES (23.1352, -82.3597), (20.0247, -75.8219)) AS origins(lat,lng) LOOP
    FOREACH q IN ARRAY ARRAY['capitolio','el capitolio','farmacia','hotel','coppelia','casa granda','cine','c','ca','xyz'] LOOP
      IF pg_temp.ids(q, la, ln) IS DISTINCT FROM pg_temp.ref_ids(q, la, ln) THEN
        INSERT INTO rehearsal._t_fail VALUES ('C1', format('local control differs for %s at %s,%s', q, la, ln));
      END IF;
    END LOOP;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('C1', SQLERRM);
END $test$;
