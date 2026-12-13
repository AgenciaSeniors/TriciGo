-- Minimal ride tables with the live slot trigger and contact RPC. The scheduled
-- activator is the repository body with dispatch recorded by a local stub.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
END $$;
GRANT USAGE, CREATE ON SCHEMA public TO postgres;
CREATE SCHEMA auth AUTHORIZATION postgres;
SET ROLE postgres;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

CREATE TYPE ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE payment_method AS ENUM ('tricicoin', 'cash', 'mixed');
CREATE TABLE users (id uuid PRIMARY KEY, phone text);
CREATE TABLE driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id));
CREATE TABLE platform_config (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE rides (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL,
  driver_id uuid REFERENCES driver_profiles(id),
  status ride_status NOT NULL DEFAULT 'searching',
  payment_method payment_method NOT NULL DEFAULT 'cash',
  ride_mode text NOT NULL DEFAULT 'passenger',
  is_split boolean NOT NULL DEFAULT false,
  shared_ride boolean NOT NULL DEFAULT false,
  corporate_account_id uuid,
  is_scheduled boolean DEFAULT false,
  scheduled_notified boolean DEFAULT false,
  scheduled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  pickup_address text NOT NULL DEFAULT 'Test pickup',
  dropoff_address text NOT NULL DEFAULT 'Test destination',
  cancellation_reason text,
  share_token text,
  share_token_expires_at timestamptz,
  next_ride_id uuid,
  is_chained boolean,
  updated_at timestamptz
);
CREATE TABLE ride_disputes (ride_id uuid, opened_by uuid, status text);
CREATE TABLE audit_log (table_name text, record_id text, operation text,
  old_values jsonb, new_values jsonb, changed_by uuid);
CREATE TABLE dispatch_calls (id uuid);
CREATE FUNCTION dispatch_ride(ride_id uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO dispatch_calls VALUES (ride_id);
$$;
CREATE FUNCTION is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION is_operator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
ALTER TABLE rides ENABLE ROW LEVEL SECURITY;
CREATE POLICY r_select_customer ON rides FOR SELECT TO authenticated USING (customer_id = auth.uid());
CREATE POLICY r_select_driver ON rides FOR SELECT TO authenticated USING (status = 'searching');
CREATE POLICY r_insert ON rides FOR INSERT TO authenticated WITH CHECK (customer_id = auth.uid());
CREATE POLICY r_update ON rides FOR UPDATE TO authenticated USING (customer_id = auth.uid());
GRANT SELECT, UPDATE, INSERT ON rides TO authenticated;
GRANT SELECT ON rides TO anon;
GRANT SELECT, UPDATE, INSERT, DELETE ON rides TO service_role;
GRANT SELECT ON ride_disputes TO authenticated;

CREATE OR REPLACE FUNCTION public.get_ride_contact_info(p_ride_id uuid)
 RETURNS TABLE(rider_phone text, driver_phone text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_rider uuid;
  v_driver_user uuid;
  v_status text;
BEGIN
  SELECT r.customer_id, dp.user_id, r.status::text
    INTO v_rider, v_driver_user, v_status
  FROM rides r
  LEFT JOIN driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = p_ride_id;

  IF v_rider IS NULL THEN
    RAISE EXCEPTION 'ride_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;

  IF v_caller IS DISTINCT FROM v_rider AND v_caller IS DISTINCT FROM v_driver_user THEN
    RAISE EXCEPTION 'not_authorized_for_ride' USING ERRCODE = 'P0001';
  END IF;

  IF v_status NOT IN (
    'accepted', 'driver_en_route', 'arrived_at_pickup',
    'in_progress', 'arrived_at_destination'
  ) THEN
    RETURN QUERY SELECT NULL::text, NULL::text;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    ru.phone AS rider_phone,
    du.phone AS driver_phone
  FROM (SELECT 1) one
  LEFT JOIN users ru ON ru.id = v_rider
  LEFT JOIN users du ON du.id = v_driver_user;
END;
$function$;
REVOKE ALL ON FUNCTION get_ride_contact_info(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_ride_contact_info(uuid) TO authenticated, service_role;
DO $$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_ride_contact_info(uuid)'::regprocedure)
     <> '0770ee473278e6378df51f9d701222c3' THEN
    RAISE EXCEPTION 'The rehearsal has the wrong contact RPC baseline';
  END IF;
END $$;

\ir ../../migrations/00448_scheduled_ride_active_lock_carveout.sql
CREATE TRIGGER trg_enforce_one_active_ride_per_customer BEFORE INSERT ON rides
  FOR EACH ROW EXECUTE FUNCTION enforce_one_active_ride_per_customer();
\ir baseline-triggers.sql
RESET ROLE;
