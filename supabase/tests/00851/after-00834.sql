-- What 00834 leaves in tg_recalc_fare_on_waypoint_change(), copied from that migration: 00851 stops
-- without it. scaffold.sql checks its md5, and that 00851 asks for the same one.
CREATE OR REPLACE FUNCTION public.tg_recalc_fare_on_waypoint_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride_id uuid;
  v_detail  text;  -- 00834
BEGIN
  v_ride_id := COALESCE(NEW.ride_id, OLD.ride_id);
  PERFORM public.recalc_ride_estimate_with_waypoints(v_ride_id);
  RETURN COALESCE(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
  -- 00834: the company that pays the ride refuses the fare with this stop
  -- (tg_rides_validate_corporate). The stop is not saved: it would be driven for free.
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  IF TG_OP = 'INSERT' AND SQLSTATE = 'P0001' AND starts_with(v_detail, 'corporate_') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No se puede agregar la parada. '
                || regexp_replace(SQLERRM, '^El viaje cuesta ', 'Con ella, el viaje cuesta '),
      DETAIL = v_detail;
  END IF;
  -- Anything else never stops a live ride.
  RAISE WARNING 'tg_recalc_fare_on_waypoint_change failed for ride %: % %',
    v_ride_id, SQLSTATE, SQLERRM;
  RETURN COALESCE(NEW, OLD);
END;
$function$;
