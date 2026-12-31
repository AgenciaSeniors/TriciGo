-- TG-507. A ride version does not change when the grace period expires.
-- Keep the privileges of the caller. The versioned 00753 RPC authenticates,
-- checks ownership under the ride lock, and delegates to the real cancellation.
CREATE OR REPLACE FUNCTION public.cancel_ride_with_impact(
  p_ride_id uuid,
  p_reason text,
  p_expected_status public.ride_status,
  p_expected_driver_id uuid,
  p_expected_driver_redispatch_at timestamptz,
  p_expected_penalized boolean,
  p_expected_stars_before numeric,
  p_expected_stars_after numeric
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public
AS $function$
DECLARE
  result jsonb;
  penalized boolean;
  before_stars numeric;
  after_stars numeric;
  drives boolean;
BEGIN
  IF p_expected_penalized IS NULL THEN
    RETURN jsonb_build_object('error', 'invalid_cancel_expectation');
  END IF;
  -- The rating that moves is the one apply_user_rating writes: driver_profiles for an account with the
  -- driver role, also when it travels. cancel_ride and the preview read customer_profiles for a passenger.
  -- The caller reads their own rows (users_select_own, cp_select, dp_select_own).
  drives := COALESCE((SELECT u.role = 'driver' FROM public.users u WHERE u.id = auth.uid()), false);

  -- The exception block is a savepoint. Keep the calculated outcome in a
  -- local variable but undo every write (including triggers and queued
  -- notifications) if the caller has not confirmed this consequence.
  BEGIN
    IF drives THEN
      SELECT rating_avg INTO before_stars FROM public.driver_profiles WHERE user_id = auth.uid();
    ELSE
      SELECT rating_avg INTO before_stars FROM public.customer_profiles WHERE user_id = auth.uid();
    END IF;
    result := public.cancel_ride(p_ride_id, p_reason, p_expected_status,
                                 p_expected_driver_id, p_expected_driver_redispatch_at);
    IF result->>'error' IS NOT NULL THEN RETURN result; END IF;
    IF result->'success' IS DISTINCT FROM 'true'::jsonb
       OR jsonb_typeof(result->'rating_penalized') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Missing passenger cancellation outcome';
    END IF;
    IF drives THEN
      SELECT rating_avg INTO after_stars FROM public.driver_profiles WHERE user_id = auth.uid();
    ELSE
      SELECT rating_avg INTO after_stars FROM public.customer_profiles WHERE user_id = auth.uid();
    END IF;
    -- A late cancellation without a penalty also computes the average again, and an event that left the
    -- window can lower it. Whoever confirmed "free" did not confirm that drop.
    penalized := (result->>'rating_penalized')::boolean OR COALESCE(after_stars < before_stars, false);
    result := result || jsonb_build_object('rating_penalized', penalized,
                                           'stars_before', before_stars, 'stars_after', after_stars);
    IF penalized IS DISTINCT FROM p_expected_penalized OR
       (penalized AND (before_stars IS DISTINCT FROM p_expected_stars_before
                       OR after_stars IS DISTINCT FROM p_expected_stars_after)) THEN
      RAISE EXCEPTION 'Passenger cancellation impact changed' USING ERRCODE = 'TG507';
    END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'TG507' THEN
    RETURN jsonb_build_object(
      'error', 'ride_cancel_impact_changed',
      'rating_penalized', penalized,
      'is_grace', result->'is_grace',
      'cancel_count_24h', result->'cancel_count_24h',
      'rating_value', result->'rating_value',
      'stars_before', result->'stars_before',
      'stars_after', result->'stars_after'
    );
  END;
END;
$function$;

REVOKE ALL ON FUNCTION public.cancel_ride_with_impact(uuid,text,public.ride_status,uuid,timestamptz,boolean,numeric,numeric)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_ride_with_impact(uuid,text,public.ride_status,uuid,timestamptz,boolean,numeric,numeric)
  TO authenticated;

DO $check$
DECLARE
  v_fn regprocedure := 'public.cancel_ride_with_impact(uuid,text,public.ride_status,uuid,timestamptz,boolean,numeric,numeric)';
BEGIN
  IF to_regprocedure('public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz)') IS NULL THEN
    RAISE EXCEPTION '00871 needs the versioned cancel_ride of 00753';
  END IF;
  IF has_function_privilege('anon', v_fn, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE')
     OR (SELECT prosecdef FROM pg_proc WHERE oid = v_fn) THEN
    RAISE EXCEPTION '00871: only a signed-in caller may execute it, with their own privileges';
  END IF;
END
$check$;
