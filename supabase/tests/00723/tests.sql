-- Checks of the rehearsal of migration 00723 (afternoon per-km rate, TG-36). A check that does not
-- hold inserts a row into rehearsal._t_fail. Without the migration, T1, T2 and T5 fail.
DO $t$
DECLARE
  r      record;
  v_bad  text;
  v_fare int;
BEGIN
  -- T1: the afternoon per-km rate in CUP, at 980 CUP per dollar.
  FOR r IN
    SELECT e.slug, e.per_km, pr.per_km_rate_cup
    FROM (VALUES ('triciclo_basico', 295), ('moto_standard', 275), ('moto_deportiva', 275)) AS e(slug, per_km)
    LEFT JOIN public.pricing_rules pr
      ON pr.service_type = e.slug AND pr.time_window_start = '12:00:00' AND pr.is_active
  LOOP
    IF r.per_km_rate_cup IS DISTINCT FROM r.per_km THEN
      INSERT INTO rehearsal._t_fail VALUES ('T1 ' || r.slug || ' 12-18 per km = ' || r.per_km || ' CUP',
        'got ' || coalesce(r.per_km_rate_cup::text, 'NULL'));
    END IF;
  END LOOP;

  -- T2: the USD column is the source of truth, and it carries the new rate.
  SELECT string_agg(pr.service_type || '=' || pr.per_km_rate_usd, ', ') INTO v_bad
  FROM public.pricing_rules pr
  JOIN (VALUES ('triciclo_basico', 295), ('moto_standard', 275), ('moto_deportiva', 275)) AS e(slug, per_km)
    ON pr.service_type = e.slug
  WHERE pr.time_window_start = '12:00:00' AND pr.is_active
    AND (pr.per_km_rate_usd IS NULL OR round(pr.per_km_rate_usd * 980) <> e.per_km);
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 per_km_rate_usd x 980 rounds to the new rate', v_bad);
  END IF;

  -- T3: in the three afternoon bands, only the per-km rate moved (base, per minute, minimum,
  -- waiting rate and the band itself are the same as before).
  SELECT string_agg(n.service_type, ', ') INTO v_bad
  FROM public.pricing_rules n JOIN snap.pricing_rules o USING (id)
  WHERE n.service_type IN ('triciclo_basico', 'moto_standard', 'moto_deportiva')
    AND n.time_window_start = '12:00:00'
    AND (n.base_fare_usd, n.per_minute_rate_usd, n.min_fare_usd, n.per_wait_minute_rate_usd,
         n.base_fare_cup, n.per_minute_rate_cup, n.min_fare_cup, n.per_wait_minute_rate_cup,
         n.time_window_start, n.time_window_end, n.is_active, n.zone_id, n.day_of_week)
        IS DISTINCT FROM
        (o.base_fare_usd, o.per_minute_rate_usd, o.min_fare_usd, o.per_wait_minute_rate_usd,
         o.base_fare_cup, o.per_minute_rate_cup, o.min_fare_cup, o.per_wait_minute_rate_cup,
         o.time_window_start, o.time_window_end, o.is_active, o.zone_id, o.day_of_week);
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 only per km moved in the afternoon bands', v_bad);
  END IF;

  -- T4: every other band, and every service default, is untouched (all columns but updated_at).
  SELECT string_agg(n.service_type || ' ' || n.time_window_start, ', ') INTO v_bad
  FROM public.pricing_rules n JOIN snap.pricing_rules o USING (id)
  WHERE NOT (n.service_type IN ('triciclo_basico', 'moto_standard', 'moto_deportiva')
             AND n.time_window_start = '12:00:00')
    AND (to_jsonb(n) - 'updated_at') IS DISTINCT FROM (to_jsonb(o) - 'updated_at');
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 other bands untouched', v_bad);
  END IF;
  IF (SELECT count(*) FROM public.pricing_rules) <> (SELECT count(*) FROM snap.pricing_rules) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 no band added or removed', NULL);
  END IF;
  SELECT string_agg(n.slug, ', ') INTO v_bad
  FROM public.service_type_configs n JOIN snap.service_type_configs o USING (id)
  WHERE (to_jsonb(n) - 'updated_at') IS DISTINCT FROM (to_jsonb(o) - 'updated_at');
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 service defaults and fare floor untouched', v_bad);
  END IF;

  -- T5: a 5 km afternoon trip (per minute is 0 in this band), as the app computes it:
  -- max(base + km x per_km + min x per_min, minimum).
  FOR r IN
    SELECT e.slug, e.fare,
           greatest(pr.base_fare_cup + 5 * pr.per_km_rate_cup, pr.min_fare_cup) AS got
    FROM (VALUES ('triciclo_basico', 2931), ('moto_standard', 1811)) AS e(slug, fare)
    JOIN public.pricing_rules pr ON pr.service_type = e.slug AND pr.time_window_start = '12:00:00' AND pr.is_active
  LOOP
    IF r.got IS DISTINCT FROM r.fare THEN
      INSERT INTO rehearsal._t_fail VALUES ('T5 ' || r.slug || ' 5 km at 14:00 = ' || r.fare, 'got ' || r.got);
    END IF;
  END LOOP;

  -- T6: the ceiling of 00631 takes each component's highest value across the service's bands and
  -- default; none of them moves.
  SELECT string_agg(service_type, ', ') INTO v_bad FROM (
    SELECT service_type, max(base_fare_cup) b, max(per_km_rate_cup) k, max(per_minute_rate_cup) m, max(min_fare_cup) f
    FROM (SELECT service_type, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup FROM public.pricing_rules WHERE is_active
          UNION ALL SELECT slug, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup FROM public.service_type_configs) u
    GROUP BY 1
    EXCEPT
    SELECT service_type, max(base_fare_cup), max(per_km_rate_cup), max(per_minute_rate_cup), max(min_fare_cup)
    FROM (SELECT service_type, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup FROM snap.pricing_rules WHERE is_active
          UNION ALL SELECT slug, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup FROM snap.service_type_configs) u
    GROUP BY 1
  ) d;
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T6 the ceiling components do not move', v_bad);
  END IF;

  -- T7: the afternoon is still cheaper per km than the morning (the new rate sits between them).
  SELECT string_agg(a.service_type, ', ') INTO v_bad
  FROM public.pricing_rules a JOIN public.pricing_rules m
    ON m.service_type = a.service_type AND m.time_window_start = '06:00:00' AND m.is_active
  WHERE a.time_window_start = '12:00:00' AND a.is_active
    AND a.service_type IN ('triciclo_basico', 'moto_standard', 'moto_deportiva')
    AND a.per_km_rate_cup >= m.per_km_rate_cup;
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T7 the afternoon per km stays under the morning one', v_bad);
  END IF;
END
$t$;
