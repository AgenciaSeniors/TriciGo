-- 00784 (TG-143 after TG-145 C): panel_ride_search gets the two test-account marks of panel_rides.
--
-- 00777 appended customer_is_test and driver_is_test to panel_rides (the «Prueba» chip and the
-- "sin cuentas de prueba" filter of the rides list). panel_ride_search (00776), which the list reads
-- for a text search, selects an explicit column list from panel_rides and so does not have them: a
-- search with tests=hide cannot filter, and its results carry no mark. This replaces the view with
-- the same columns, options, gate and grants, plus those two columns appended last (CREATE OR
-- REPLACE VIEW only allows appending). They come from panel_rides, owner-read as before: no new
-- table, column of a table, function or policy is read.
--
-- Guard: the live definition (pg_get_viewdef with search_path = pg_catalog, as 00777 M4) must be
-- 00776's or this one's; anything else stops the migration. Both md5 were computed on the 00784
-- rehearsal (PostgreSQL 16) from 00776's text; check the live one read-only before applying:
--   SET search_path = pg_catalog; SELECT md5(pg_get_viewdef('public.panel_ride_search'::regclass));
-- Requires 00776 and 00777. Additive and repeatable: no data change. Only SELECT is granted.
-- grants-exempt: public.panel_ride_search existing view replaced in place, grants re-stated and asserted below
SET LOCAL lock_timeout = '2s';

DO $guard$
DECLARE
  v_md5 text;
BEGIN
  IF to_regclass('public.panel_ride_search') IS NULL THEN
    RAISE EXCEPTION '00784: panel_ride_search does not exist (apply 00776 first)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.panel_rides'::regclass
                 AND attname = 'customer_is_test' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.panel_rides'::regclass
                    AND attname = 'driver_is_test' AND NOT attisdropped) THEN
    RAISE EXCEPTION '00784: panel_rides has no test-account marks (apply 00777 first)';
  END IF;
  PERFORM set_config('search_path', 'pg_catalog', true);
  v_md5 := md5(pg_get_viewdef('public.panel_ride_search'::regclass));
  PERFORM set_config('search_path', 'public', true);
  IF v_md5 NOT IN ('fedb5768dd4bdb6569fba2cb3ccf4686', '7ddbb4c33a16381da6602d6beba80f69') THEN
    RAISE EXCEPTION '00784: panel_ride_search has an unknown definition (md5 %)', v_md5;
  END IF;
END
$guard$;

CREATE OR REPLACE VIEW public.panel_ride_search
WITH (security_invoker = true, security_barrier = true) AS
SELECT r.id, r.created_at, r.status, r.customer_id, r.driver_id, r.service_type, r.city_id,
       r.estimated_fare_cup, r.final_fare_cup, r.final_fare_trc, r.payment_method,
       r.pickup_address, r.dropoff_address, r.promo_code_id, r.discount_amount_cup,
       r.shared_ride_discount_cup, r.dispatch_round,
       r.ride_mode, r.is_scheduled, r.scheduled_at, r.accepted_at, r.driver_arrived_at, r.pickup_at,
       r.arrived_at_destination_at, r.completed_at, r.canceled_at, r.canceled_by, r.canceled_by_role,
       r.cancellation_reason, r.cancellation_reason_code,
       r.estimated_distance_m, r.actual_distance_m, r.estimated_duration_s, r.actual_duration_s,
       r.wait_time_minutes, r.wait_time_charge_cup, r.passenger_count, r.shared_ride, r.is_split,
       r.corporate_account_id, r.partner_place_id, r.partner_discount_cup, r.tip_amount,
       r.surge_multiplier, r.driver_gps_status, r.searching_seen_at, r.last_dispatched_at,
       r.payment_status,
       c.full_name AS passenger_name, c.phone AS passenger_phone,
       d.full_name AS driver_name, d.phone AS driver_phone,
       r.customer_is_test, r.driver_is_test
FROM public.panel_rides r
LEFT JOIN public.users c ON c.id = r.customer_id
LEFT JOIN public.panel_driver_profiles d ON d.id = r.driver_id
WHERE (SELECT public.is_admin()) OR (SELECT public.is_marketing()) OR (SELECT public.is_operator());

REVOKE ALL ON public.panel_ride_search FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.panel_ride_search TO authenticated;
GRANT SELECT ON public.panel_ride_search TO service_role;

COMMENT ON VIEW public.panel_ride_search IS
  'TG-145 C (00776) and TG-143 (00784): panel_rides plus the passenger''s and driver''s name and phone, for the panel rides search, and the test-account marks. Invoker rights; SELECT only.';

-- Checks: definition, options, exact columns, grants and no writes.
DO $check$
DECLARE
  c_columns constant text[] := ARRAY[
    'id', 'created_at', 'status', 'customer_id', 'driver_id', 'service_type', 'city_id',
    'estimated_fare_cup', 'final_fare_cup', 'final_fare_trc', 'payment_method', 'pickup_address',
    'dropoff_address', 'promo_code_id', 'discount_amount_cup', 'shared_ride_discount_cup', 'dispatch_round',
    'ride_mode', 'is_scheduled', 'scheduled_at', 'accepted_at', 'driver_arrived_at', 'pickup_at',
    'arrived_at_destination_at', 'completed_at', 'canceled_at', 'canceled_by', 'canceled_by_role',
    'cancellation_reason', 'cancellation_reason_code', 'estimated_distance_m', 'actual_distance_m',
    'estimated_duration_s', 'actual_duration_s', 'wait_time_minutes', 'wait_time_charge_cup',
    'passenger_count', 'shared_ride', 'is_split', 'corporate_account_id', 'partner_place_id',
    'partner_discount_cup', 'tip_amount', 'surge_multiplier', 'driver_gps_status', 'searching_seen_at',
    'last_dispatched_at', 'payment_status',
    'passenger_name', 'passenger_phone', 'driver_name', 'driver_phone',
    'customer_is_test', 'driver_is_test'];
  v_columns text[];
  v_options text[];
  v_md5 text;
  v_role text;
  v_priv text;
BEGIN
  PERFORM set_config('search_path', 'pg_catalog', true);
  v_md5 := md5(pg_get_viewdef('public.panel_ride_search'::regclass));
  PERFORM set_config('search_path', 'public', true);
  IF v_md5 <> '7ddbb4c33a16381da6602d6beba80f69' THEN
    RAISE EXCEPTION '00784: panel_ride_search ended with md5 %', v_md5;
  END IF;
  SELECT c.reloptions INTO v_options FROM pg_class c WHERE c.oid = 'public.panel_ride_search'::regclass;
  IF NOT (v_options @> ARRAY['security_invoker=true', 'security_barrier=true']) THEN
    RAISE EXCEPTION '00784: panel_ride_search options are %', v_options;
  END IF;
  SELECT array_agg(a.attname::text ORDER BY a.attnum) INTO v_columns
  FROM pg_attribute a WHERE a.attrelid = 'public.panel_ride_search'::regclass AND a.attnum > 0 AND NOT a.attisdropped;
  IF v_columns IS DISTINCT FROM c_columns THEN
    RAISE EXCEPTION '00784: panel_ride_search columns are %', v_columns;
  END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF has_table_privilege(v_role, 'public.panel_ride_search', v_priv) THEN
        RAISE EXCEPTION '00784: % has % on panel_ride_search', v_role, v_priv;
      END IF;
    END LOOP;
  END LOOP;
  IF has_table_privilege('anon', 'public.panel_ride_search', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.panel_ride_search', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.panel_ride_search', 'SELECT') THEN
    RAISE EXCEPTION '00784: panel_ride_search SELECT grants are wrong';
  END IF;
END
$check$;
