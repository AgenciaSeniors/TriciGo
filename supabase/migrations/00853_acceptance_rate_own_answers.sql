-- 00853: a driver's acceptance rate counts the offers he answered or let expire
--
-- tg_ride_offer_refresh_acceptance divided the accepted offers by every offer, also the ones another
-- driver took first ('superseded'). Each offer goes to all the drivers around at once (00524), so the
-- rate mostly measured how many drivers were near. Read in production on 2026-12-25: 904 of 1,840 offers
-- were superseded, 208 accepted, and 314 profiles showed 0 %.
--
-- The rule (Eduardo, 2026-12-25):
--   * accepted, rejected and expired count. superseded, pending and taken back (withdrawn_at, 00781) do not.
--   * with fewer than 5 counted offers there is no rate: acceptance_rate is NULL, and the app and the
--     panel show a dash.
--   * dispatch is not touched, and a refusal takes no offers away. The rate is a tenth of the order of
--     find_best_drivers, where NULL counts as 80, and never a filter. That order only decides who gets an
--     offer when a round has a limit: the first one of a rider under 3 stars (5 drivers) or
--     dispatch_offer_limit > 0. driver_churn_risk reads NULL as 100.
--
-- One case turned an offer another driver took into an expired one: when that driver is released,
-- _reopen_ride_offers moves the others from 'superseded' to 'expired' so that dispatch can offer them the
-- ride again. An offer never re-armed after that stayed 'expired' without the driver having let it expire.
-- It is now marked withdrawn_at, which dispatch clears when it re-arms the offer (00781).
-- Left as it was: a live offer that support's change of vehicle, a raised fare or the driver's own pause or
-- change of vehicle closes stays 'expired', so it counts.
--
-- Not touched: the other two numbers of 00412. match_score never moves with an offer, and
-- total_rides_offered is a count, not a rate; like any offer taken back (00781), a reopened one leaves
-- that count until dispatch offers it again. The ones of the history stay in it.
--
-- Locks: no ALTER TABLE. The rows of driver_profiles are written at the end: first the drivers whose phone
-- is not reporting and, when all of those are done, the ones who are connected. A row somebody holds is
-- skipped and tried again, never waited for, so it cannot deadlock with a heartbeat or an accepted ride,
-- and those wait for the last step at most.
-- An offer that changes in the instant the migration ends can still write the old formula. Afterwards:
--   SELECT count(*) FROM driver_profiles WHERE acceptance_rate IS DISTINCT FROM _driver_acceptance_rate(id);
-- has to say 0. If it does not, run this file again: it only touches what is not right.
-- audit_log keeps the rate each profile had.

SET LOCAL lock_timeout = '500ms';

CREATE OR REPLACE FUNCTION pg_temp.m00853_patch(p_fn text, p_base text, p_new text, p_pairs text[])
 RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  v_oid regprocedure := p_fn::regprocedure;
  v_md5 text;
  v_def text;
  v_old text;
BEGIN
  SELECT md5(prosrc), pg_get_functiondef(oid) INTO v_md5, v_def FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = p_new THEN RETURN; END IF;
  IF v_md5 IS DISTINCT FROM p_base THEN
    RAISE EXCEPTION '00853: % has an unknown body (md5 %): re-read it from production and redo the patch', p_fn, v_md5;
  END IF;
  FOR i IN 1 .. array_length(p_pairs, 1) / 2 LOOP
    v_old := replace(p_pairs[2 * i - 1], chr(13), '');
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00853: % does not have exactly once: %', p_fn, v_old;
    END IF;
    v_def := replace(v_def, v_old, replace(p_pairs[2 * i], chr(13), ''));
  END LOOP;
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 IS DISTINCT FROM p_new THEN
    RAISE EXCEPTION '00853: % patched to md5 %, expected %', p_fn, v_md5, p_new;
  END IF;
END
$fn$;

-- ── The rule, in one place ──────────────────────────────────────────────────
-- VOLATILE on purpose: two offers of one driver can change at the same time. The second UPDATE of his
-- profile waits for the first one and then runs this again, and only a volatile function reads the offer
-- the first one had just saved.
CREATE OR REPLACE FUNCTION public._driver_acceptance_rate(p_driver_profile_id uuid)
 RETURNS numeric
 LANGUAGE sql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00853: get_driver_acceptance_trend counts the same offers.
  SELECT CASE WHEN count(*) >= 5
              THEN round(100.0 * count(*) FILTER (WHERE status = 'accepted') / count(*), 1) END
  FROM public.ride_offers
  WHERE driver_profile_id = p_driver_profile_id
    AND status IN ('accepted', 'rejected', 'expired')
    AND withdrawn_at IS NULL;  -- 00781: taken back when he turned on "Solo mensajería"
$function$;
REVOKE ALL ON FUNCTION public._driver_acceptance_rate(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._driver_acceptance_rate(uuid) TO service_role;

SELECT pg_temp.m00853_patch('public.tg_ride_offer_refresh_acceptance()', '8e41f4bab75a8ca29c6a4c9b6b4a96cd', 'baeb75f59de4997f62b99ed07bc10405', ARRAY[
$p$DECLARE
  v_total    integer;
  v_accepted integer;
BEGIN
$p$,
$p$BEGIN
$p$,
$p$  SELECT COUNT(*) INTO v_total
  FROM ride_offers
  WHERE driver_profile_id = NEW.driver_profile_id
    AND withdrawn_at IS NULL;  -- 00781: taken back when he turned on "Solo mensajería"

  SELECT COUNT(*) INTO v_accepted
  FROM ride_offers
  WHERE driver_profile_id = NEW.driver_profile_id
    AND status = 'accepted';

$p$, '',
$p$     SET acceptance_rate = CASE
       WHEN v_total = 0 THEN 100.0
       ELSE LEAST(100.0, ROUND(100.0 * v_accepted::numeric / v_total, 1))
     END
$p$,
$p$     -- 00853: only the offers he answered or let expire, without the ones taken back (00781).
     SET acceptance_rate = public._driver_acceptance_rate(id)
$p$]);

SELECT pg_temp.m00853_patch('public._reopen_ride_offers(uuid,uuid)', 'b3c929242d1d033321c1f613748f52e6', 'cdae05e8f6f26780159b1a005617b445', ARRAY[
$p$     SET status = 'expired',
$p$,
$p$     SET status = 'expired',
         -- 00853: another driver took it, he did not let it expire. Dispatch clears this if it offers him the ride again.
         withdrawn_at = CASE WHEN status = 'superseded' THEN clock_timestamp() ELSE withdrawn_at END,
$p$]);

-- A new profile has no offers, so it has no rate, whoever creates it. This stands in for changing the
-- column's DEFAULT (100), which would lock the whole table.
SELECT pg_temp.m00853_patch('public.tg_driver_profiles_protect_insert()', '058a94b679a9a9c635e507aa61b26d9f', 'a0431e09076f35e8c32495a34a93784f', ARRAY[
$p$BEGIN
  IF is_admin() THEN RETURN NEW; END IF;
$p$,
$p$BEGIN
  NEW.acceptance_rate := NULL;  -- 00853: no offers yet, whoever creates it
  IF is_admin() THEN RETURN NEW; END IF;
$p$,
$p$  NEW.acceptance_rate         := 100.0;
$p$, '']);

-- ── "Mi desempeño", day by day ──────────────────────────────────────────────
-- The page drew accepted / (accepted + canceled) rides as if it were the acceptance, and a day without
-- offers as 0 %. SECURITY INVOKER: a driver reads his own offers (ro_select_driver), nobody else's.
CREATE OR REPLACE FUNCTION public.get_driver_acceptance_trend(p_driver_id uuid, p_days integer DEFAULT 30)
 RETURNS TABLE(day date, accepted_count integer, counted_count integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  WITH span AS (
    SELECT (now() AT TIME ZONE public.cuba_tz(now()))::date AS today,
           LEAST(GREATEST(COALESCE(p_days, 30), 1), 90) AS days
  ), offers AS (
    -- 00853: the same offers as _driver_acceptance_rate, on the day (in Cuba) they were made.
    SELECT (o.offered_at AT TIME ZONE public.cuba_tz(o.offered_at))::date AS day, o.status
    FROM public.ride_offers o
    WHERE o.driver_profile_id = p_driver_id
      AND o.status IN ('accepted', 'rejected', 'expired')
      AND o.withdrawn_at IS NULL
  )
  SELECT span.today - back.n,
         (count(offers.status) FILTER (WHERE offers.status = 'accepted'))::integer,
         count(offers.status)::integer
  FROM span
  CROSS JOIN LATERAL generate_series(0, span.days - 1) AS back(n)
  LEFT JOIN offers ON offers.day = span.today - back.n
  GROUP BY 1
  ORDER BY 1;
$function$;
REVOKE ALL ON FUNCTION public.get_driver_acceptance_trend(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_driver_acceptance_trend(uuid, integer) TO authenticated, service_role;

COMMENT ON COLUMN public.driver_profiles.acceptance_rate IS
  '00853: percentage (0-100) of the offers he answered or let expire that he accepted; NULL with fewer than 5. '
  'Written by tg_ride_offer_refresh_acceptance. The DEFAULT never applies: tg_driver_profiles_protect_insert sets NULL.';
COMMENT ON COLUMN public.ride_offers.withdrawn_at IS
  '00781, 00853: this offer was taken back, because the driver turned on "Solo mensajería" or because another driver '
  'took the ride and was released. It does not count in acceptance_rate; cleared when he is offered the ride again.';

-- ── The history ─────────────────────────────────────────────────────────────
-- Offers _reopen_ride_offers had already turned into expired ones. accept_ride_v2 and support's direct
-- assignment stamp responded_at and the ride's transition to 'accepted' in one transaction, so the two
-- times are the same to the microsecond. An offer that expired by itself has the time of the cron. No
-- trigger runs, because the status does not change.
UPDATE public.ride_offers o
   SET withdrawn_at = o.responded_at
 WHERE o.status = 'expired'
   AND o.withdrawn_at IS NULL
   AND EXISTS (SELECT 1 FROM public.ride_transitions t
                WHERE t.ride_id = o.ride_id AND t.to_status = 'accepted' AND t.created_at = o.responded_at);

DO $check$
DECLARE
  v_fn regprocedure;
BEGIN
  -- Pasted from Windows, the two new bodies keep the carriage returns and their md5 is not the one of git.
  FOREACH v_fn IN ARRAY ARRAY['public._driver_acceptance_rate(uuid)', 'public.get_driver_acceptance_trend(uuid,integer)']::regprocedure[] LOOP
    IF position(chr(13) IN pg_get_functiondef(v_fn)) > 0 THEN
      EXECUTE replace(pg_get_functiondef(v_fn), chr(13), '');
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public._driver_acceptance_rate(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._driver_acceptance_rate(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_driver_acceptance_trend(uuid,integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_driver_acceptance_trend(uuid,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '00853: the permissions of the new functions are not the expected ones';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.get_driver_acceptance_trend(uuid,integer)'::regprocedure) THEN
    RAISE EXCEPTION '00853: get_driver_acceptance_trend has to read the offers as whoever calls it';
  END IF;
END
$check$;

DO $recalc$
DECLARE
  v_all   boolean;
  v_until timestamptz;
  v_left  integer;
BEGIN
  -- false: the drivers whose phone has not reported for a while; nobody waits for them. true: whoever is
  -- left, the connected ones, held only from here to the end of the migration.
  FOREACH v_all IN ARRAY ARRAY[false, true] LOOP
    v_until := clock_timestamp() + CASE WHEN v_all THEN interval '0.5 seconds' ELSE interval '2 seconds' END;
    LOOP
      WITH pick AS (
        SELECT dp.id FROM public.driver_profiles dp
        WHERE (v_all OR (NOT dp.is_online AND COALESCE(dp.last_heartbeat_at < now() - interval '15 minutes', true)))
          AND dp.acceptance_rate IS DISTINCT FROM public._driver_acceptance_rate(dp.id)
        FOR NO KEY UPDATE SKIP LOCKED
      )
      UPDATE public.driver_profiles dp SET acceptance_rate = public._driver_acceptance_rate(dp.id)
        FROM pick WHERE dp.id = pick.id;

      SELECT count(*) INTO v_left FROM public.driver_profiles dp
       WHERE (v_all OR (NOT dp.is_online AND COALESCE(dp.last_heartbeat_at < now() - interval '15 minutes', true)))
         AND dp.acceptance_rate IS DISTINCT FROM public._driver_acceptance_rate(dp.id);
      EXIT WHEN v_left = 0;
      IF clock_timestamp() > v_until THEN
        RAISE EXCEPTION '00853: % profiles were busy the whole time; run it again', v_left;
      END IF;
      PERFORM pg_sleep(0.025);
    END LOOP;
  END LOOP;
END
$recalc$;
