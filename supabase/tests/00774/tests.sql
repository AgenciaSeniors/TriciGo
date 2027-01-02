-- Every failure is a behavioral assertion, including the baseline without 00774.
-- The scaffold reuses the invoker delivery/stop RPCs, RLS and the actual snapshot writer.
-- Dispatch, zone geometry, recurring scheduling and version assignment are labelled stand-ins.
DO $tests$
DECLARE
  state text;
  path text;
  supplied jsonb;
  payload jsonb;
  expected numeric;
  returned public.rides;
  rider uuid := 'a0000000-0000-4000-8000-0000000000a1';
  ride_id uuid;
BEGIN
  FOR state IN SELECT unnest(ARRAY['fresh', 'absent', 'stale', 'bad_config', 'low', 'high', 'real300', 'real520', 'default_age', 'default_stale']) LOOP
    DELETE FROM public.exchange_rates;
    DELETE FROM public.platform_config;
    expected := CASE state WHEN 'real300' THEN 300 WHEN 'real520' THEN 520
      WHEN 'fresh' THEN 970 WHEN 'default_age' THEN 970 ELSE NULL END;
    IF state <> 'absent' THEN
      INSERT INTO public.exchange_rates VALUES (
        CASE state WHEN 'low' THEN 99 WHEN 'high' THEN 5001 WHEN 'real300' THEN 300 WHEN 'real520' THEN 520 ELSE 970 END,
        now() - CASE WHEN state IN ('stale', 'default_stale') THEN interval '25 hours' ELSE interval '1 hour' END, true);
    END IF;
    IF state NOT IN ('default_age', 'default_stale') THEN
      INSERT INTO public.platform_config VALUES ('exchange_rate_max_age_hours',
        CASE WHEN state = 'bad_config' THEN '"malformed"'::jsonb ELSE '24'::jsonb END);
    END IF;
    FOR path IN SELECT unnest(ARRAY['direct', 'delivery', 'stops', 'recurring']) LOOP
      FOR supplied IN SELECT value FROM jsonb_array_elements('[{}, {"exchange_rate_usd_cup": null}, {"exchange_rate_usd_cup": 300}, {"exchange_rate_usd_cup": 520}, {"exchange_rate_usd_cup": 1234}]') LOOP
        ride_id := gen_random_uuid();
        payload := jsonb_build_object('id', ride_id, 'customer_id', rider, 'service_type', 'moto_standard',
          'pickup_location', 'POINT(-82.3599 23.1352)', 'dropoff_location', 'POINT(-82.3964 23.1375)',
          'estimated_fare_cup', CASE WHEN path = 'recurring' THEN 0 ELSE 2000 END,
          'ride_mode', CASE WHEN path = 'delivery' THEN 'cargo' ELSE 'passenger' END) || supplied;
        IF path = 'recurring' THEN
          -- The enabled recurring writer inserts an unpriced ride as its owner, without FX.
          -- Mirror that insert, rather than depending on its unrelated scheduler and cron tables.
          payload := (payload - 'exchange_rate_usd_cup') || jsonb_build_object('is_scheduled', true, 'scheduled_at', now() + interval '1 day');
          EXECUTE 'SET LOCAL ROLE postgres';
        ELSE
          EXECUTE 'SET LOCAL ROLE authenticated';
          PERFORM set_config('request.jwt.claim.sub', rider::text, true);
        END IF;
        IF path = 'delivery' THEN
          returned := public.create_ride_with_delivery(payload,
            '{"package_description":"Test envelope","recipient_name":"Test recipient","recipient_phone":"+5350000100","client_accompanies":false}'::jsonb);
        ELSIF path = 'stops' THEN
          returned := public.create_ride_with_stops(payload,
            '[{"sort_order":0,"location":"POINT(-82.37 23.136)","address":"Test stop"}]'::jsonb);
        ELSE
          INSERT INTO public.rides SELECT (jsonb_populate_record(NULL::public.rides,
            -- Populate the omitted defaults needed by the scaffold just as PostgREST does.
            jsonb_build_object('status','searching','payment_method','cash','estimated_fare_trc',0,
              'is_scheduled',false,'scheduled_notified',false,'dispatch_round',0,'created_at',now()) || payload)).*
          RETURNING * INTO returned;
        END IF;
        RESET ROLE;
        IF returned.exchange_rate_usd_cup IS DISTINCT FROM expected
          OR (SELECT exchange_rate_usd_cup FROM public.rides WHERE id = ride_id) IS DISTINCT FROM expected THEN
          INSERT INTO rehearsal._t_fail VALUES ('rate ' || state || '/' || path || '/' || supplied,
            'expected ' || coalesce(expected::text, 'NULL') || ', got ' || coalesce(returned.exchange_rate_usd_cup::text, 'NULL'));
        END IF;
        IF EXISTS (SELECT 1 FROM public.fx_observations o WHERE o.ride_id = returned.id AND o.rate IS DISTINCT FROM expected)
          OR (SELECT count(*) FROM public.ride_pricing_snapshots o WHERE o.ride_id = returned.id AND o.snapshot_type = 'estimate')
            <> (CASE WHEN path = 'recurring' THEN 0 ELSE 1 END) THEN
          INSERT INTO rehearsal._t_fail VALUES ('snapshot/version ' || state || '/' || path, NULL);
        END IF;
        IF EXISTS (SELECT 1 FROM public.ride_pricing_snapshots o WHERE o.ride_id = returned.id
          AND (o.exchange_rate_usd_cup IS DISTINCT FROM expected OR o.total IS DISTINCT FROM returned.estimated_fare_cup)) THEN
          INSERT INTO rehearsal._t_fail VALUES ('actual estimate agrees ' || state || '/' || path, NULL);
        END IF;
        IF path = 'stops' AND returned.estimated_fare_cup <> 2500 THEN
          INSERT INTO rehearsal._t_fail VALUES ('stops retain their fare', returned.estimated_fare_cup::text);
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END $tests$;

-- Provoke an actual exception in the optional read under normal insert privileges.
-- Removing only the explicit role grant would not suffice if PUBLIC could still execute it.
REVOKE EXECUTE ON FUNCTION public.get_fresh_exchange_rate() FROM PUBLIC, authenticated;
DO $error$
DECLARE r public.rides;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-0000000000a1', true);
  INSERT INTO public.rides(customer_id, service_type, pickup_location, dropoff_location, estimated_fare_cup, exchange_rate_usd_cup)
    VALUES (auth.uid(), 'moto_standard', 'POINT(-82.3599 23.1352)', 'POINT(-82.3964 23.1375)', 2000, 520) RETURNING * INTO r;
  RESET ROLE;
  IF r.exchange_rate_usd_cup IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('lookup error must insert a NULL rate', r.exchange_rate_usd_cup::text);
  END IF;
END $error$;
GRANT EXECUTE ON FUNCTION public.get_fresh_exchange_rate() TO PUBLIC, authenticated;

-- An executable invoker reader can also fail while reading its table.
REVOKE SELECT ON public.exchange_rates FROM authenticated;
DO $read_error$
DECLARE r public.rides;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-0000000000a1', true);
  INSERT INTO public.rides(customer_id, service_type, pickup_location, dropoff_location, estimated_fare_cup, exchange_rate_usd_cup)
    VALUES (auth.uid(), 'moto_standard', 'POINT(-82.3599 23.1352)', 'POINT(-82.3964 23.1375)', 2000, 520) RETURNING * INTO r;
  RESET ROLE;
  IF r.exchange_rate_usd_cup IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('table read error must insert a NULL rate', r.exchange_rate_usd_cup::text);
  END IF;
END $read_error$;
GRANT SELECT ON public.exchange_rates TO authenticated;

DO $guards$
BEGIN
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-0000000000a1', true);
    INSERT INTO public.rides(customer_id, service_type, pickup_location, dropoff_location, estimated_fare_cup)
      VALUES (auth.uid(), 'moto_standard', 'POINT(-82.3599 23.1352)', 'POINT(-82.3964 23.1375)', -1);
    INSERT INTO rehearsal._t_fail VALUES ('unrelated fare rejection must remain visible', NULL);
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  RESET ROLE;
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-0000000000a1', true);
    INSERT INTO public.rides(customer_id, service_type, pickup_location, dropoff_location, estimated_fare_cup)
      VALUES ('b0000000-0000-4000-8000-0000000000b2', 'moto_standard', 'POINT(-82.3599 23.1352)', 'POINT(-82.3964 23.1375)', 2000);
    INSERT INTO rehearsal._t_fail VALUES ('RLS must refuse another rider', NULL);
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
END $guards$;

DO $privileges$
DECLARE p pg_proc; last_trigger text; caller text;
BEGIN
  SELECT * INTO p FROM pg_proc WHERE oid = to_regprocedure('public.tg_rides_exchange_rate()');
  IF p.oid IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('server trigger function exists', NULL);
  ELSE
    IF p.prosecdef OR NOT ('search_path=public, extensions, pg_catalog' = ANY(p.proconfig)) THEN
      INSERT INTO rehearsal._t_fail VALUES ('trigger uses invoker and fixed search path', NULL);
    END IF;
    FOREACH caller IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF has_function_privilege(caller, p.oid, 'EXECUTE') THEN
        INSERT INTO rehearsal._t_fail VALUES ('no callable FX trigger RPC for ' || caller, NULL);
      END IF;
      IF NOT has_function_privilege(caller, 'public.get_fresh_exchange_rate()', 'EXECUTE')
        OR NOT has_table_privilege(caller, 'public.exchange_rates', 'SELECT')
        OR NOT has_table_privilege(caller, 'public.platform_config', 'SELECT') THEN
        INSERT INTO rehearsal._t_fail VALUES ('fresh reader privileges preserved for ' || caller, NULL);
      END IF;
    END LOOP;
  END IF;
  SELECT tgname INTO last_trigger FROM pg_trigger
    WHERE tgrelid = 'public.rides'::regclass AND NOT tgisinternal AND (tgtype & 7) = 7
    ORDER BY tgname COLLATE "C" DESC LIMIT 1;
  IF last_trigger IS DISTINCT FROM 'zz_rides_version' THEN
    INSERT INTO rehearsal._t_fail VALUES ('version trigger stays last', last_trigger);
  END IF;
END $privileges$;
