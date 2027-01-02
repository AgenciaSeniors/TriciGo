-- Checks of the composite case (after-00777.sql, then 00781). Each failure is a row of rehearsal._t_fail.
SET client_min_messages = warning;
CREATE FUNCTION pg_temp.ok(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail); END IF;
END $$;
CREATE FUNCTION pg_temp.u(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.cols() RETURNS text[] LANGUAGE sql AS $$
  SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute
  WHERE attrelid = 'public.panel_driver_profiles'::regclass AND attnum > 0 AND NOT attisdropped $$;

SELECT pg_temp.ok('V1 every column of the 00777 view keeps its position, cargo_only is appended last',
         pg_temp.cols() = b.cols || 'cargo_only'::text, pg_temp.cols()::text) FROM rehearsal.before_view b;
SELECT pg_temp.ok('V2 is_test is still there, right before cargo_only',
         (pg_temp.cols())[array_length(pg_temp.cols(), 1) - 1] = 'is_test', pg_temp.cols()::text);
SELECT pg_temp.ok('V3 the grants are kept', c.relacl::text = b.acl, c.relacl::text)
  FROM pg_class c, rehearsal.before_view b WHERE c.oid = 'public.panel_driver_profiles'::regclass;
SELECT pg_temp.ok('V4 security_barrier and definer rights are kept',
         reloptions @> ARRAY['security_barrier=true', 'security_invoker=false'], reloptions::text)
  FROM pg_class WHERE oid = 'public.panel_driver_profiles'::regclass;

-- Filtering by both columns, as the panel does, through the view as an operator.
INSERT INTO public.users (id, role, is_test) VALUES
  (pg_temp.u(1), 'driver', false), (pg_temp.u(2), 'driver', true), (pg_temp.u(3), 'driver', true), (pg_temp.u(91), 'operator', false);
INSERT INTO public.driver_profiles (id, user_id) SELECT pg_temp.u(100 + n), pg_temp.u(n) FROM generate_series(1, 3) n;
ALTER TABLE public.driver_profiles DISABLE TRIGGER USER;
UPDATE public.driver_profiles SET cargo_only = true WHERE id IN (pg_temp.u(101), pg_temp.u(103));
ALTER TABLE public.driver_profiles ENABLE TRIGGER USER;
SELECT set_config('request.jwt.claim.sub', pg_temp.u(91)::text, false);
SET ROLE authenticated;
SELECT pg_temp.ok('V5 the panel filters by is_test and cargo_only',
         array_agg(id ORDER BY id) = ARRAY[pg_temp.u(103)], array_agg(id ORDER BY id)::text)
  FROM public.panel_driver_profiles WHERE is_test AND cargo_only;
SELECT pg_temp.ok('V6 and by real accounts in the mode',
         array_agg(id ORDER BY id) = ARRAY[pg_temp.u(101)], array_agg(id ORDER BY id)::text)
  FROM public.panel_driver_profiles WHERE NOT is_test AND cargo_only;
RESET ROLE;
