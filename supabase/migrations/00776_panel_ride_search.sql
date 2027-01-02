-- 00776 (TG-145 C): panel_ride_search, the rides list's search by either party.
--
-- The panel rides list searched only the two addresses and the ride code: panel_rides carries the
-- customer and driver ids but no name or phone, and a search through PostgREST embeds or a
-- preliminary id lookup cannot count or sort the union exactly. This view is panel_rides plus four
-- read-only text columns: the passenger's name and phone (users, by customer_id) and the driver's
-- name and phone (panel_driver_profiles, by driver_id). Both joins are zero or one row by id, so
-- every panel ride appears exactly once, with or without a driver or a readable passenger.
--
-- security_invoker: the caller's own rights decide. panel_rides and panel_driver_profiles keep
-- their own admin-or-marketing-or-operator gate (00663, 00668) and are not changed here. The
-- customer lookup reads users under the caller's RLS: the four panel roles read every user
-- (00109, 00642, 00668); a customer or driver reads only their own row and gets no panel ride at
-- all. The outer gate is the same three helpers, so a subject without a panel role reads nothing.
-- No email, GPS, tracking token, plate, wallet or extra profile field.
--
-- Additive and repeatable: no table, policy, function, index or data change. Only SELECT is granted.
SET LOCAL lock_timeout = '2s';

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
       d.full_name AS driver_name, d.phone AS driver_phone
FROM public.panel_rides r
LEFT JOIN public.users c ON c.id = r.customer_id
LEFT JOIN public.panel_driver_profiles d ON d.id = r.driver_id
WHERE (SELECT public.is_admin()) OR (SELECT public.is_marketing()) OR (SELECT public.is_operator());

REVOKE ALL ON public.panel_ride_search FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.panel_ride_search TO authenticated;
GRANT SELECT ON public.panel_ride_search TO service_role;

COMMENT ON VIEW public.panel_ride_search IS
  'TG-145 C (00776): panel_rides plus the passenger''s and driver''s name and phone, for the panel rides search. Invoker rights; SELECT only.';

-- Checks: options, exact columns, grants and no writes.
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
    'passenger_name', 'passenger_phone', 'driver_name', 'driver_phone'];
  v_columns text[];
  v_options text[];
  v_role text;
  v_priv text;
BEGIN
  SELECT c.reloptions INTO v_options FROM pg_class c WHERE c.oid = 'public.panel_ride_search'::regclass;
  IF NOT (v_options @> ARRAY['security_invoker=true', 'security_barrier=true']) THEN
    RAISE EXCEPTION '00776: panel_ride_search options are %', v_options;
  END IF;
  SELECT array_agg(a.attname::text ORDER BY a.attnum) INTO v_columns
  FROM pg_attribute a WHERE a.attrelid = 'public.panel_ride_search'::regclass AND a.attnum > 0 AND NOT a.attisdropped;
  IF v_columns IS DISTINCT FROM c_columns THEN
    RAISE EXCEPTION '00776: panel_ride_search columns are %', v_columns;
  END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF has_table_privilege(v_role, 'public.panel_ride_search', v_priv) THEN
        RAISE EXCEPTION '00776: % has % on panel_ride_search', v_role, v_priv;
      END IF;
    END LOOP;
  END LOOP;
  IF has_table_privilege('anon', 'public.panel_ride_search', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.panel_ride_search', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.panel_ride_search', 'SELECT') THEN
    RAISE EXCEPTION '00776: panel_ride_search SELECT grants are wrong';
  END IF;
END
$check$;
