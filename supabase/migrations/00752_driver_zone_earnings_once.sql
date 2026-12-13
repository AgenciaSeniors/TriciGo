-- TG-97: assign each paid ride to one active pickup zone before aggregating.
-- Smallest geography area wins; id breaks ties. Keep the existing commission
-- calculation, period, completed/disputed statuses, top five and caller checks.
-- The top five is now chosen by the computed net sum: ORDER BY total_earnings_cup
-- named the OUT parameter, not the column, and kept an arbitrary five zones.
-- Live body reconstructed from master tests/00700/scaffold.sql plus the 00700
-- patch: md5 646ea034f688a65c9140a3233ba18e21, length 1070.
-- CREATE OR REPLACE preserves owner, ACL, SECURITY DEFINER and search_path.
SET LOCAL lock_timeout = '5s';

DO $patch$
DECLARE
  v_fn regprocedure := 'public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz)'::regprocedure;
  v_src text;
  v_def text;
  v_md5 text;
  v_from text := replace($from$  RETURN QUERY
  SELECT
    z.id,
    z.name,
    count(r.id)::int,
    COALESCE(sum(r.final_fare_cup), 0)::bigint,
    COALESCE(sum((r.final_fare_cup * (1.0 - v_commission))::int), 0)::bigint
  FROM rides r
  JOIN zones z ON z.is_active
    AND ST_Contains(z.boundary::geometry, r.pickup_location::geometry)
  WHERE r.driver_id = p_driver_id
    -- 00700: a disputed ride is a completed one under review; completed_at keeps out one that never completed.
    AND r.status IN ('completed', 'disputed')
    AND r.completed_at BETWEEN p_start AND p_end
  GROUP BY z.id, z.name
  HAVING count(r.id) > 0
  ORDER BY total_earnings_cup DESC
  LIMIT 5;
$from$, chr(13), '');
  v_to text := replace($to$  RETURN QUERY
  WITH assigned_rides AS (
    SELECT DISTINCT ON (r.id)
      r.id, r.final_fare_cup, z.id AS assigned_zone_id
    FROM rides r
    JOIN zones z ON z.is_active
      AND ST_Contains(z.boundary::geometry, r.pickup_location::geometry)
    WHERE r.driver_id = p_driver_id
      -- 00700: a disputed ride is a completed one under review; completed_at keeps out one that never completed.
      AND r.status IN ('completed', 'disputed')
      AND r.completed_at BETWEEN p_start AND p_end
    -- 00752: one zone per ride; geography area is measured in square metres.
    ORDER BY r.id, ST_Area(z.boundary), z.id
  )
  SELECT
    z.id,
    z.name,
    count(r.id)::int,
    COALESCE(sum(r.final_fare_cup), 0)::bigint,
    COALESCE(sum((r.final_fare_cup * (1.0 - v_commission))::int), 0)::bigint AS zone_net_earnings
  FROM assigned_rides r
  JOIN zones z ON z.id = r.assigned_zone_id
  GROUP BY z.id, z.name
  HAVING count(r.id) > 0
  -- 00752: the bare name total_earnings_cup was the OUT parameter (NULL), so the top five was arbitrary.
  ORDER BY zone_net_earnings DESC, z.id
  LIMIT 5;
$to$, chr(13), '');
BEGIN
  SELECT prosrc, md5(prosrc) INTO v_src, v_md5 FROM pg_proc WHERE oid = v_fn;
  IF v_md5 = '321cacef8951f32b49f167d03b8aaba7' THEN
    RETURN;
  END IF;
  IF v_md5 IS DISTINCT FROM '646ea034f688a65c9140a3233ba18e21' THEN
    RAISE EXCEPTION '00752: unknown body for % (md5 %)', v_fn, v_md5;
  END IF;
  IF (length(v_src) - length(replace(v_src, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION '00752: expected exactly one query to replace';
  END IF;
  v_def := pg_get_functiondef(v_fn);
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION '00752: expected exactly one query in the definition';
  END IF;
  EXECUTE replace(v_def, v_from, v_to);
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_fn;
  IF v_md5 IS DISTINCT FROM '321cacef8951f32b49f167d03b8aaba7' THEN
    RAISE EXCEPTION '00752: unexpected patched body (md5 %)', v_md5;
  END IF;
END
$patch$;
