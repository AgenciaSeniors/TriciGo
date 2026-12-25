-- Checks of the rehearsal of migration 00834. A check that does not hold inserts a row into
-- rehearsal._t_fail. Without the migration all of them fail.

-- What the function answers for a ride in p_in, as p_role, with this configuration and these steps
-- [{in, fetched, multiplier, condition}]. It leaves nothing behind.
CREATE FUNCTION rehearsal.surge(p_in interval, p_steps jsonb DEFAULT '[]', p_config jsonb DEFAULT '{}', p_role text DEFAULT 'authenticated')
RETURNS text LANGUAGE plpgsql AS $f$
DECLARE
  v_out text;
BEGIN
  BEGIN
    INSERT INTO public.platform_config (key, value) SELECT key, value FROM jsonb_each(p_config)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    EXECUTE $i$INSERT INTO public.weather_forecast (slot_at, multiplier, condition, rain_chance_pct, temp_c, points_ok, fetched_at)
      SELECT now() + (s ->> 'in')::interval, (s ->> 'multiplier')::numeric, COALESCE(s ->> 'condition', 'rain'), 80, 26, 5,
             now() - COALESCE((s ->> 'fetched')::interval, '10 minutes') FROM jsonb_array_elements($1) s$i$ USING p_steps;
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    EXECUTE 'SELECT public.get_weather_surge_at($1)' INTO v_out USING now() + p_in;
    RAISE EXCEPTION USING ERRCODE = 'P0098', MESSAGE = 'undo';
  EXCEPTION
    WHEN SQLSTATE 'P0098' THEN NULL;
    WHEN OTHERS THEN v_out := 'ERR ' || SQLSTATE || ' ' || SQLERRM;
  END;
  RETURN v_out;
END
$f$;
CREATE FUNCTION rehearsal.same(p_name text, p_got text, p_multiplier numeric, p_source text, p_condition text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  v_got jsonb;
BEGIN
  BEGIN
    v_got := p_got::jsonb;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, COALESCE(p_got, 'NULL'));
    RETURN;
  END;
  IF ((v_got ->> 'multiplier')::numeric = p_multiplier AND v_got ->> 'source' = p_source AND v_got ->> 'condition' IS NOT DISTINCT FROM p_condition) IS NOT TRUE THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, COALESCE(p_got, 'NULL'));
  END IF;
END
$f$;

-- It rains now (1.7 in the scaffold). The step that ends in 72 hours says storm.
SELECT rehearsal.same('T01 a ride without an hour pays the weather of now', rehearsal.surge(NULL), 1.7, 'now');
SELECT rehearsal.same('T02 so does one in half an hour, whatever the forecast says',
  rehearsal.surge('30 minutes', '[{"in": "1 hour", "multiplier": 1, "condition": "clear"}]'), 1.7, 'now');
SELECT rehearsal.same('T03 and one an instant before the two hours',
  rehearsal.surge('119 minutes 59 seconds', '[{"in": "3 hours", "multiplier": 1, "condition": "clear"}]'), 1.7, 'now');
SELECT rehearsal.same('T04 from the two hours on, the forecast: the rain of now does not reach a dry hour',
  rehearsal.surge('2 hours', '[{"in": "3 hours", "multiplier": 1, "condition": "clear"}]'), 1, 'forecast', 'clear');
SELECT rehearsal.same('T05 a storm in three days raises, on a dry day too',
  rehearsal.surge('70 hours', '[{"in": "69 hours", "multiplier": 1, "condition": "clear"}, {"in": "72 hours", "multiplier": 2.2, "condition": "storm"}, {"in": "75 hours", "multiplier": 1.3, "condition": "drizzle"}]',
                  '{"weather_surge_multiplier": "1.0"}'), 2.2, 'forecast', 'storm');
SELECT rehearsal.same('T06 a ride on the edge is in the three hours that begin then: not in the storm that has just ended',
  rehearsal.surge('72 hours', '[{"in": "72 hours", "multiplier": 2.2, "condition": "storm"}, {"in": "75 hours", "multiplier": 1, "condition": "clear"}]'), 1, 'forecast', 'clear');
SELECT rehearsal.same('T06 and in the one that begins, that it is',
  rehearsal.surge('72 hours', '[{"in": "72 hours", "multiplier": 1, "condition": "clear"}, {"in": "75 hours", "multiplier": 2.2, "condition": "storm"}]'), 2.2, 'forecast', 'storm');
SELECT rehearsal.same('T07 a step of another moment is not used', rehearsal.surge('72 hours', '[{"in": "75 hours 1 second", "multiplier": 2.2}, {"in": "71 hours", "multiplier": 2}]'), 1, 'none');
SELECT rehearsal.same('T08 beyond the forecast there is no surcharge, although it rains now', rehearsal.surge('6 days', '[{"in": "72 hours", "multiplier": 2.2}]'), 1, 'none');
SELECT rehearsal.same('T09 a forecast of more than six hours ago is not one', rehearsal.surge('70 hours', '[{"in": "72 hours", "multiplier": 2.2, "fetched": "6 hours 1 minute"}]'), 1, 'none');
SELECT rehearsal.same('T10 one of almost six hours ago is', rehearsal.surge('70 hours', '[{"in": "72 hours", "multiplier": 2.2, "condition": "storm", "fetched": "5 hours 59 minutes"}]'), 2.2, 'forecast', 'storm');
SELECT rehearsal.same('T11 switched off, no ride pays for the weather (text, as the panel saves it)',
  rehearsal.surge('70 hours', '[{"in": "72 hours", "multiplier": 2.2}]', '{"weather_surge_enabled": "false"}'), 1, 'off');
SELECT rehearsal.same('T12 nor with a JSON false', rehearsal.surge('70 hours', '[{"in": "72 hours", "multiplier": 2.2}]', '{"weather_surge_enabled": false}'), 1, 'off');
SELECT rehearsal.same('T13 nor for now', rehearsal.surge('10 minutes', '[]', '{"weather_surge_enabled": "false"}'), 1, 'now');
SELECT rehearsal.same('T14 rain declared by hand counts for a ride of now',
  rehearsal.surge('1 hour', '[]', jsonb_build_object('weather_surge_multiplier', '1.0', 'weather_manual_surge_multiplier', 2, 'weather_manual_surge_until', now() + interval '2 hours')), 2, 'now');
SELECT rehearsal.same('T15 and not for one of the day after tomorrow',
  rehearsal.surge('48 hours', '[{"in": "49 hours", "multiplier": 1, "condition": "clear"}]', jsonb_build_object('weather_manual_surge_until', now() + interval '6 hours')), 1, 'forecast', 'clear');
SELECT rehearsal.same('T16 who has not signed in sees the same price', rehearsal.surge('70 hours', '[{"in": "72 hours", "multiplier": 2.2, "condition": "storm"}]', '{}', 'anon'), 2.2, 'forecast', 'storm');

-- Will the price of that ride follow the forecast? (00835 brings the switch.)
CREATE FUNCTION rehearsal.moves(p_name text, p_got text, p_want boolean) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO rehearsal._t_fail SELECT p_name, COALESCE(p_got, 'NULL') WHERE (p_got::jsonb ->> 'may_change')::boolean IS DISTINCT FROM p_want $f$;
CREATE FUNCTION rehearsal.at_hour(p_hour integer) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  -- POSIX: '<X>+5' is five hours behind UTC.
  v_behind integer := (extract(hour FROM now() AT TIME ZONE 'UTC')::integer - p_hour + 36) % 24 - 12;
BEGIN
  PERFORM set_config('test.zone', '<X>' || CASE WHEN v_behind < 0 THEN '-' ELSE '+' END || abs(v_behind), false);
END
$f$;
SELECT rehearsal.at_hour(12);
SELECT rehearsal.moves('T20 without the switch no price moves', rehearsal.surge('70 hours', '[{"in": "72 hours", "multiplier": 2.2}]'), false);
SELECT rehearsal.moves('T21 with it, the one of a ride with a forecast', rehearsal.surge('70 hours', '[{"in": "72 hours", "multiplier": 2.2}]', '{"scheduled_weather_reprice_enabled": "true"}'), true);
SELECT rehearsal.moves('T22 and of one without a forecast yet', rehearsal.surge('6 days', '[]', '{"scheduled_weather_reprice_enabled": true}'), true);
SELECT rehearsal.moves('T23 not of one in little more than three hours', rehearsal.surge('3 hours 10 minutes', '[{"in": "5 hours", "multiplier": 2.2}]', '{"scheduled_weather_reprice_enabled": true}'), false);
SELECT rehearsal.moves('T24 nor of one for now', rehearsal.surge(NULL, '[]', '{"scheduled_weather_reprice_enabled": true}'), false);
SELECT rehearsal.moves('T25 nor with the weather surcharge off', rehearsal.surge('70 hours', '[]', '{"scheduled_weather_reprice_enabled": true, "weather_surge_enabled": false}'), false);
SELECT rehearsal.moves('T26 one of this afternoon, booked at noon', rehearsal.surge('5 hours', '[]', '{"scheduled_weather_reprice_enabled": true}'), true);
SELECT rehearsal.at_hour(22);
SELECT rehearsal.moves('T27 one of tomorrow at eight, booked at ten at night: nobody will look at it again', rehearsal.surge('10 hours', '[]', '{"scheduled_weather_reprice_enabled": true}'), false);
SELECT rehearsal.moves('T28 one of tomorrow at two in the afternoon', rehearsal.surge('16 hours', '[]', '{"scheduled_weather_reprice_enabled": true}'), true);
SELECT set_config('test.zone', '', false);

-- Who touches the table.
DO $t$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    BEGIN
      EXECUTE format('SET LOCAL ROLE %I', r);
      EXECUTE 'INSERT INTO public.weather_forecast VALUES (now(), 1, ''clear'', 0, 20, 5, now())';
      RESET ROLE;
      INSERT INTO rehearsal._t_fail VALUES ('T17 ' || r || ' cannot write a forecast', NULL);
    EXCEPTION
      WHEN insufficient_privilege THEN RESET ROLE;
      WHEN OTHERS THEN RESET ROLE; INSERT INTO rehearsal._t_fail VALUES ('T17 ' || r || ' cannot write a forecast', SQLERRM);
    END;
  END LOOP;
  BEGIN
    SET LOCAL ROLE service_role;
    EXECUTE $i$INSERT INTO public.weather_forecast VALUES ('2030-01-01', 1.7, 'rain', 80, 26, 5, now())
      ON CONFLICT (slot_at) DO UPDATE SET multiplier = EXCLUDED.multiplier$i$;
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN RESET ROLE; INSERT INTO rehearsal._t_fail VALUES ('T18 the function saves its rows', SQLERRM);
  END;
  BEGIN
    EXECUTE $i$INSERT INTO public.weather_forecast VALUES ('2030-01-02', 5, 'rain', 80, 26, 5, now())$i$;
    INSERT INTO rehearsal._t_fail VALUES ('T19 a multiplier of 5 is refused', NULL);
  EXCEPTION WHEN check_violation THEN NULL;
    WHEN OTHERS THEN INSERT INTO rehearsal._t_fail VALUES ('T19 a multiplier of 5 is refused', SQLERRM);
  END;
END
$t$;

INSERT INTO rehearsal._t_fail SELECT 'T20 one hourly job that leaves a trace', NULL
 WHERE (SELECT count(*) FROM cron.job WHERE jobname = 'sync-weather-forecast' AND schedule = '11 * * * *'
         AND command LIKE '%public.cron_http_post(%' AND command LIKE '%/functions/v1/sync-weather-forecast%' AND command NOT LIKE '%eyJ%') <> 1;
INSERT INTO rehearsal._t_fail SELECT 'T21 the chance of rain is there to edit', NULL
 WHERE (SELECT value #>> '{}' FROM public.platform_config WHERE key = 'weather_forecast_min_rain_chance_pct') IS DISTINCT FROM '60';
