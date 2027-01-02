-- What the 00787 rehearsal adds on top of the base (00649 scaffold + migration, 00707 extra +
-- migration, 00735 migration, post_00777.sql). No seed: the fixture is the only data, built inside
-- each check's transaction by zz.fixture(variant), so now() is one stable clock T per check.

-- Prod columns the base lacks: the profile status (00001) and one profile per user (unique key).
ALTER TABLE public.driver_profiles
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending_verification';
CREATE UNIQUE INDEX IF NOT EXISTS driver_profiles_user_id_key ON public.driver_profiles (user_id);

INSERT INTO public.cities (id, name) VALUES
  ('c1000000-0000-4000-8000-000000000001', 'La Habana'),
  ('c1000000-0000-4000-8000-000000000002', 'Santiago de Cuba')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.platform_config (key, value) VALUES ('support_alert_after_s', '60'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

CREATE SCHEMA zz;

-- One account. p_label decides the passenger rides (plan §A. Acceptance contract):
--   P  created 7 days ago (p_age overrides), no request
--   Q  created 100 days ago, 10 requests exactly 30 days ago, each canceled after 10 s
--   M  created 100 days ago, 1 passenger request 3 days ago, canceled with no driver after p_wait s
--   L  created 100 days ago, 10 completed rides 40 days ago and 1 disputed at T - 30 days - 1 s
--   -  no rides
CREATE FUNCTION zz.person(p_id uuid, p_label text, p_role public.user_role DEFAULT 'customer',
                          p_active boolean DEFAULT true, p_test boolean DEFAULT false,
                          p_profile text DEFAULT NULL, p_city uuid DEFAULT NULL,
                          p_age interval DEFAULT NULL, p_wait int DEFAULT 60, p_driver_rides int DEFAULT 0)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_created timestamptz := now() - COALESCE(p_age, CASE WHEN p_label = 'P' THEN interval '7 days' ELSE interval '100 days' END);
  i int;
BEGIN
  INSERT INTO auth.users (id) VALUES (p_id);
  INSERT INTO public.users (id, full_name, role, is_active, is_test, city_id, created_at, email)
  VALUES (p_id, 'Persona ' || p_label, p_role, p_active, p_test, p_city, v_created, 'x' || left(p_id::text, 8) || '@example.test');
  IF p_profile IS NOT NULL THEN
    INSERT INTO public.driver_profiles (user_id, status, total_rides_completed, total_rides)
    VALUES (p_id, p_profile, p_driver_rides, p_driver_rides);
  END IF;
  IF p_label = 'Q' THEN
    FOR i IN 1 .. 10 LOOP
      INSERT INTO public.rides (customer_id, status, created_at, canceled_at)
      VALUES (p_id, 'canceled', now() - interval '30 days', now() - interval '30 days' + interval '10 seconds');
    END LOOP;
  ELSIF p_label = 'M' THEN
    INSERT INTO public.rides (customer_id, status, created_at, canceled_at)
    VALUES (p_id, 'canceled', now() - interval '3 days', now() - interval '3 days' + make_interval(secs => p_wait));
  ELSIF p_label = 'L' THEN
    FOR i IN 1 .. 10 LOOP
      INSERT INTO public.rides (customer_id, status, created_at) VALUES (p_id, 'completed', now() - interval '40 days');
    END LOOP;
    INSERT INTO public.rides (customer_id, status, created_at)
    VALUES (p_id, 'disputed', now() - interval '30 days' - interval '1 second');
  END IF;
END
$$;

-- The callers of the panel RPCs. ADMIN is also the "staff account with L's rides".
CREATE FUNCTION zz.callers(p_staff_rides boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM zz.person('a0000000-0000-4000-8000-0000000000a1', CASE WHEN p_staff_rides THEN 'L' ELSE '-' END, 'admin');
  PERFORM zz.person('a0000000-0000-4000-8000-0000000000a2', '-', 'super_admin');
  PERFORM zz.person('a0000000-0000-4000-8000-0000000000b1', '-', 'marketing');
  PERFORM zz.person('a0000000-0000-4000-8000-000000000715', '-', 'operator');
  -- The driver D: approved, 11 completed driver rides, 100 days old, no city.
  PERFORM zz.person('d0000000-0000-4000-8000-0000000000d1', '-', 'driver', p_profile => 'approved',
                    p_driver_rides => 11, p_age => interval '100 days');
END
$$;

-- Accounts that must count 0 in every passenger result: a blocked P (also the "customer" caller),
-- a test P and the two reserved system accounts as P.
CREATE FUNCTION zz.excluded() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM zz.person('e0000000-0000-4000-8000-0000000000e1', 'P', p_active => false, p_city => 'c1000000-0000-4000-8000-000000000001');
  PERFORM zz.person('e0000000-0000-4000-8000-0000000000e2', 'P', p_test => true, p_city => 'c1000000-0000-4000-8000-000000000001');
  PERFORM zz.person('00000000-0000-0000-0000-000000000001', 'P', p_city => 'c1000000-0000-4000-8000-000000000001');
  PERFORM zz.person('00000000-0000-0000-0000-000000000099', 'P', p_city => 'c1000000-0000-4000-8000-000000000001');
END
$$;

-- P, Q, M and L once per driver profile status, keeping role customer (stale roles included).
CREATE FUNCTION zz.applicants() RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_status text;
  v_n int := 0;
BEGIN
  FOREACH v_status IN ARRAY ARRAY['pending_verification', 'under_review', 'rejected', 'suspended', 'approved'] LOOP
    v_n := v_n + 1;
    PERFORM zz.person(('f' || v_n || '000000-0000-4000-8000-0000000000a0')::uuid, 'P', p_profile => v_status,
                      p_city => 'c1000000-0000-4000-8000-000000000001');
    PERFORM zz.person(('f' || v_n || '000000-0000-4000-8000-0000000000b0')::uuid, 'Q', p_profile => v_status,
                      p_city => 'c1000000-0000-4000-8000-000000000001');
    PERFORM zz.person(('f' || v_n || '000000-0000-4000-8000-0000000000c0')::uuid, 'M', p_profile => v_status,
                      p_city => 'c1000000-0000-4000-8000-000000000002');
    PERFORM zz.person(('f' || v_n || '000000-0000-4000-8000-0000000000d0')::uuid, 'L', p_profile => v_status);
  END LOOP;
END
$$;

-- p_variant:
--   base         P, Q, M, L (no profile) + applicants + excluded + callers
--   p_older      as base, P created 7 days and 1 second ago
--   m_59         as base, M canceled after 59 s
--   p_canceled   as base, P has one canceled request (10 s)
--   l_disputed   as base, L has only the disputed ride
--   only_out     applicants + excluded + callers: nobody eligible
--   bulk         1001 P-like accounts + 1 applicant + callers (no staff rides)
--   two          the two-account reproduction: one P, one P with a pending profile
CREATE FUNCTION zz.fixture(p_variant text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  i int;
BEGIN
  IF p_variant = 'bulk' THEN
    PERFORM zz.callers(false);
    FOR i IN 1 .. 1001 LOOP
      PERFORM zz.person(('70000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, 'P', p_age => interval '1 day');
    END LOOP;
    PERFORM zz.person('7a000000-0000-4000-8000-0000000000a0', 'P', p_profile => 'pending_verification', p_age => interval '1 day');
    RETURN;
  END IF;
  IF p_variant = 'two' THEN
    PERFORM zz.person('b0000000-0000-4000-8000-000000000001', 'P');
    PERFORM zz.person('f1000000-0000-4000-8000-0000000000a0', 'P', p_profile => 'pending_verification');
    RETURN;
  END IF;
  PERFORM zz.callers();
  PERFORM zz.excluded();
  PERFORM zz.applicants();
  IF p_variant = 'only_out' THEN
    RETURN;
  END IF;
  IF p_variant = 'p_canceled' THEN
    PERFORM zz.person('b0000000-0000-4000-8000-000000000001', 'P', p_city => 'c1000000-0000-4000-8000-000000000001');
    INSERT INTO public.rides (customer_id, status, created_at, canceled_at)
    VALUES ('b0000000-0000-4000-8000-000000000001', 'canceled', now() - interval '1 day', now() - interval '1 day' + interval '10 seconds');
  ELSE
    PERFORM zz.person('b0000000-0000-4000-8000-000000000001', 'P', p_city => 'c1000000-0000-4000-8000-000000000001',
                      p_age => CASE WHEN p_variant = 'p_older' THEN interval '7 days 1 second' END);
  END IF;
  PERFORM zz.person('b0000000-0000-4000-8000-000000000002', 'Q', p_city => 'c1000000-0000-4000-8000-000000000001');
  PERFORM zz.person('b0000000-0000-4000-8000-000000000003', 'M', p_city => 'c1000000-0000-4000-8000-000000000002',
                    p_wait => CASE WHEN p_variant = 'm_59' THEN 59 ELSE 60 END);
  IF p_variant = 'l_disputed' THEN
    PERFORM zz.person('b0000000-0000-4000-8000-000000000004', '-');
    INSERT INTO public.rides (customer_id, status, created_at)
    VALUES ('b0000000-0000-4000-8000-000000000004', 'disputed', now() - interval '30 days' - interval '1 second');
  ELSE
    PERFORM zz.person('b0000000-0000-4000-8000-000000000004', 'L');
  END IF;
END
$$;

-- Sorted short labels of a result, so a check compares exact IDs and not only a count.
CREATE FUNCTION zz.labels(p_ids uuid[]) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE(string_agg(l, ',' ORDER BY l), '-') FROM (
    SELECT CASE x
      WHEN 'b0000000-0000-4000-8000-000000000001' THEN 'P'
      WHEN 'b0000000-0000-4000-8000-000000000002' THEN 'Q'
      WHEN 'b0000000-0000-4000-8000-000000000003' THEN 'M'
      WHEN 'b0000000-0000-4000-8000-000000000004' THEN 'L'
      WHEN 'd0000000-0000-4000-8000-0000000000d1' THEN 'D'
      ELSE left(x::text, 8) END AS l
    FROM unnest(p_ids) x) s
$$;
GRANT USAGE ON SCHEMA zz TO PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA zz TO PUBLIC;
