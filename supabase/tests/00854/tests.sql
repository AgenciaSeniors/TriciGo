-- Checks of the rehearsal of migration 00854 (the triciclo's night minimum, TG-2). A check that
-- does not hold inserts a row into rehearsal._t_fail. Without the migration, T1, T2 and T3 fail.
DO $t$
DECLARE
  r     record;
  v_bad text;
BEGIN
  -- T1: the new minimums in CUP, at the scaffold's 980 CUP per dollar (2,900 and 3,550 at 970).
  FOR r IN
    SELECT e.start_at, e.want, pr.min_fare_cup AS got
    FROM (VALUES (time '18:00', 2930), (time '00:00', 3587)) AS e(start_at, want)
    LEFT JOIN public.pricing_rules pr
      ON pr.service_type = 'triciclo_basico' AND pr.time_window_start = e.start_at AND pr.is_active
  LOOP
    IF r.got IS DISTINCT FROM r.want THEN
      INSERT INTO rehearsal._t_fail VALUES ('T1 triciclo minimum at ' || r.start_at || ' = ' || r.want,
        'got ' || coalesce(r.got::text, 'NULL'));
    END IF;
  END LOOP;

  -- T2: in no band does a triciclo have a higher minimum than an auto.
  SELECT string_agg(t.time_window_start::text, ', ') INTO v_bad
  FROM public.pricing_rules t
  JOIN public.pricing_rules a
    ON a.service_type = 'auto_standard' AND a.is_active AND a.time_window_start = t.time_window_start
  WHERE t.service_type = 'triciclo_basico' AND t.is_active AND t.min_fare_cup >= a.min_fare_cup;
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 the triciclo minimum is under the auto one', v_bad);
  END IF;

  -- T3: what the rider reads for trips of 1 to 12 km (3 minutes per km), as the app computes it:
  -- max(base + km x per_km + min x per_min, minimum). A triciclo is never dearer than an auto.
  SELECT string_agg(q.start_at || ' ' || q.km || ' km', ', ') INTO v_bad
  FROM (
    SELECT t.time_window_start AS start_at, k.km,
           greatest(t.base_fare_cup + k.km * t.per_km_rate_cup + 3 * k.km * t.per_minute_rate_cup, t.min_fare_cup) AS tri,
           greatest(a.base_fare_cup + k.km * a.per_km_rate_cup + 3 * k.km * a.per_minute_rate_cup, a.min_fare_cup) AS aut
    FROM public.pricing_rules t
    JOIN public.pricing_rules a
      ON a.service_type = 'auto_standard' AND a.is_active AND a.time_window_start = t.time_window_start
    CROSS JOIN generate_series(1, 12) AS k(km)
    WHERE t.service_type = 'triciclo_basico' AND t.is_active AND t.time_window_start IN ('18:00', '00:00')
  ) q
  WHERE q.tri >= q.aut;
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 at night a triciclo costs less than an auto', v_bad);
  END IF;

  -- T4: in the two bands, only the minimum moved.
  SELECT string_agg(n.time_window_start::text, ', ') INTO v_bad
  FROM public.pricing_rules n JOIN snap.pricing_rules o USING (id)
  WHERE n.service_type = 'triciclo_basico' AND n.time_window_start IN ('18:00', '00:00')
    AND (to_jsonb(n) - 'updated_at' - 'min_fare_usd' - 'min_fare_cup')
        IS DISTINCT FROM (to_jsonb(o) - 'updated_at' - 'min_fare_usd' - 'min_fare_cup');
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 only the minimum moved in the night bands', v_bad);
  END IF;

  -- T5: every other band and every service default (the fare floor) is untouched.
  SELECT string_agg(n.service_type || ' ' || n.time_window_start, ', ') INTO v_bad
  FROM public.pricing_rules n JOIN snap.pricing_rules o USING (id)
  WHERE NOT (n.service_type = 'triciclo_basico' AND n.time_window_start IN ('18:00', '00:00'))
    AND (to_jsonb(n) - 'updated_at') IS DISTINCT FROM (to_jsonb(o) - 'updated_at');
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 other bands untouched', v_bad);
  END IF;
  IF (SELECT count(*) FROM public.pricing_rules) <> (SELECT count(*) FROM snap.pricing_rules) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 no band added or removed', NULL);
  END IF;
  SELECT string_agg(n.slug, ', ') INTO v_bad
  FROM public.service_type_configs n JOIN snap.service_type_configs o USING (id)
  WHERE (to_jsonb(n) - 'updated_at') IS DISTINCT FROM (to_jsonb(o) - 'updated_at');
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 service defaults and fare floor untouched', v_bad);
  END IF;

  -- T6: a minimum never lets a short trip fall under the floor the trigger enforces.
  IF EXISTS (SELECT 1 FROM public.pricing_rules pr JOIN public.service_type_configs sc ON sc.slug = pr.service_type
             WHERE pr.service_type = 'triciclo_basico' AND pr.is_active AND pr.min_fare_cup < sc.min_fare_cup) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T6 every minimum is at or above the floor', NULL);
  END IF;
END
$t$;
