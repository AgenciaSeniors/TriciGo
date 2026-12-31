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
BEGIN
  IF p_expected_penalized IS NULL THEN
    RETURN jsonb_build_object('error', 'invalid_cancel_expectation');
  END IF;

  -- The exception block is a savepoint. Keep the calculated outcome in a
  -- local variable but undo every write (including triggers and queued
  -- notifications) if the caller has not confirmed this consequence.
  BEGIN
    result := public.cancel_ride(p_ride_id, p_reason, p_expected_status,
                                 p_expected_driver_id, p_expected_driver_redispatch_at);
    IF result->>'error' IS NOT NULL THEN RETURN result; END IF;
    IF result->'success' IS DISTINCT FROM 'true'::jsonb
       OR jsonb_typeof(result->'rating_penalized') IS DISTINCT FROM 'boolean'
       OR NOT (result ?& ARRAY['stars_before','stars_after']) THEN
      RAISE EXCEPTION 'Missing passenger cancellation outcome';
    END IF;
    penalized := (result->>'rating_penalized')::boolean;
    -- Stars that did not move say nothing: the rating of an account with the driver role is written in
    -- driver_profiles (apply_user_rating), and cancel_ride reads customer_profiles before and after.
    -- What the preview said is that drop, so there is nothing new to confirm.
    IF penalized IS DISTINCT FROM p_expected_penalized OR
       (penalized AND (
         (result->>'stars_before')::numeric IS DISTINCT FROM p_expected_stars_before OR
         ((result->>'stars_after')::numeric IS DISTINCT FROM p_expected_stars_after AND
          (result->>'stars_after')::numeric IS DISTINCT FROM (result->>'stars_before')::numeric)
       )) THEN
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
