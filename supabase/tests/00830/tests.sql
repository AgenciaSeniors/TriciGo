-- Checks of the rehearsal. Each write runs as the rider would through the API (role
-- authenticated). A check that does not hold inserts a row into rehearsal._t_fail.
CREATE FUNCTION rehearsal.write(p_token text, p_insert boolean DEFAULT false) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE c_rider constant uuid := 'a0000000-0000-4000-8000-000000000001'; v_id uuid; v text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', c_rider::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.rides (customer_id, share_token) VALUES (c_rider, CASE WHEN p_insert THEN p_token END) RETURNING id INTO v_id;
  IF NOT p_insert THEN UPDATE public.rides SET share_token = p_token WHERE id = v_id; END IF;
  UPDATE public.rides SET status = 'accepted' WHERE id = v_id RETURNING coalesce(share_token, 'none') INTO v;
  RESET ROLE;
  RETURN v;
EXCEPTION WHEN check_violation THEN RETURN 'refused';
END $f$;
CREATE FUNCTION rehearsal.ok(p_name text, p_got text, p_want text) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO rehearsal._t_fail SELECT p_name, format('expected [%s], got [%s]', p_want, p_got) WHERE p_got IS DISTINCT FROM p_want;
$f$;
DO $t$
DECLARE c_app constant text := '0123456789abcdef01234567'; r record;
BEGIN
  PERFORM rehearsal.ok('A1 the token the apps write is kept', rehearsal.write(c_app), c_app);
  PERFORM rehearsal.ok('A2 without one, the server gives it', (rehearsal.write(NULL) ~ '^[0-9a-f]{24}$')::text, 'true');
  UPDATE public.rides SET share_token = NULL WHERE share_token = c_app;
  PERFORM rehearsal.ok('A3 and it can be cleared', (SELECT count(*)::text FROM public.rides WHERE share_token = c_app), '0');
  FOR r IN SELECT * FROM (VALUES ('B1 another length', c_app || '0'), ('B2 capital letters', upper(c_app)), ('B3 a space', c_app || ' x'),
      ('B4 a line break', c_app || chr(10)), ('B5 empty', ''), ('B6 a line before', 'x' || chr(10) || c_app)) AS v(name, token) LOOP
    PERFORM rehearsal.ok(r.name || ', in an update', rehearsal.write(r.token), 'refused');
    PERFORM rehearsal.ok(r.name || ', in a new ride', rehearsal.write(r.token, true), 'refused');
  END LOOP;
  PERFORM rehearsal.ok('C1 the rule covers the rides that were there', (SELECT string_agg(convalidated::text, ',') FROM pg_constraint
    WHERE conrelid = 'public.rides'::regclass AND contype = 'c'), 'true');
END $t$;
