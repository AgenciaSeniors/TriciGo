-- 00853: a driver's acceptance rate counts the offers he answered or let expire
--
-- tg_ride_offer_refresh_acceptance divided the accepted offers by every offer, also the ones another
-- driver took first ('superseded'). Each offer goes to all the drivers around at once (00524), so the
-- rate mostly measured how many drivers were near. Read in production on 2026-12-25: 907 of 1,849 offers
-- were superseded, 209 accepted, and 315 profiles showed 0 %.
--
-- The rule (Eduardo, 2026-12-25):
--   * an offer counts when he accepted it, refused it or let its time run out. One that another driver took
--     in time, or that the server took back, does not.
--   * with fewer than 5 counted offers there is no rate: acceptance_rate is NULL, and the app and the
--     panel show a dash.
--   * dispatch is not touched, and a refusal takes no offers away. The rate is a tenth of the order of
--     find_best_drivers, where NULL counts as 80, and never a filter. That order only decides who gets an
--     offer when a round has a limit: the first one of a rider under 3 stars (5 drivers) or
--     dispatch_offer_limit > 0. driver_churn_risk reads NULL as 100.
--
-- ride_offers.not_taken_at marks an offer he refused or let expire. The status cannot say it: there is one
-- row per ride and driver, which is offered again, closed by the server while it is alive (a raised fare, a
-- change of vehicle, his own pause) or closed by another driver when its time had already run out. A trigger
-- sets the mark, so none of the functions that close an offer has to say why. The idea is of the other
-- branch of TG-494 (claude/tg494-acceptance-rate).
--
-- Not touched: the other two numbers of 00412. match_score never moves with an offer, and
-- total_rides_offered is a count, not a rate.
--
-- Locks. The new column takes ride_offers until the migration ends, and nobody can accept a ride meanwhile.
-- So everything slow goes before it: the profiles whose phone is not reporting, which are nearly all. With
-- the table taken, only the marks and the connected drivers are left. It never waits for a profile or for
-- the table: it tries again, and if they stay busy it stops, whole. Run it again. Waiting would not do: a
-- ride being taken can need a profile already written here, and then PostgreSQL may cancel the ride.
-- Afterwards this has to say 0. A sign-up that was in flight can keep its 100: run the file again.
--   SELECT count(*) FROM driver_profiles WHERE acceptance_rate IS DISTINCT FROM _driver_acceptance_rate(id);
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
  IF to_regprocedure('public._driver_acceptance_rate(uuid)') IS NULL THEN
    RAISE EXCEPTION '00853: the rule is not there: run the whole file, in one transaction';
  END IF;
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

-- Before any row is written, because it is the one lock of driver_profiles this waits for.
COMMENT ON COLUMN public.driver_profiles.acceptance_rate IS
  '00853: percentage (0-100) of the offers he answered or let expire that he accepted; NULL with fewer than 5. '
  'Written by tg_ride_offer_refresh_acceptance. The DEFAULT never applies: tg_driver_profiles_protect_insert sets NULL.';

-- ── First, what makes nobody wait ───────────────────────────────────────────
-- The offers of the history he refused or let expire. The expiry job stamps responded_at. The other
-- functions that write 'expired' do not, and _reopen_ride_offers leaves the one of the driver who took the
-- ride: the same instant, to the microsecond, as the ride's transition to 'accepted'. A 'superseded' offer
-- closed after its own deadline had run out before anybody closed it.
CREATE OR REPLACE FUNCTION pg_temp.m00853_not_taken(p_ride uuid, p_status text, p_responded timestamptz, p_expires timestamptz)
 RETURNS boolean LANGUAGE sql STABLE AS $fn$
  SELECT CASE p_status
    WHEN 'rejected' THEN true
    WHEN 'superseded' THEN COALESCE(p_responded >= p_expires, false)
    WHEN 'expired' THEN p_responded IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.ride_transitions t WHERE t.ride_id = p_ride AND t.to_status = 'accepted' AND t.created_at = p_responded)
    ELSE false END
$fn$;

-- The rate of every driver: from the marks, or worked out as above while there are none.
CREATE OR REPLACE FUNCTION pg_temp.m00853_rates(p_marked boolean)
 RETURNS TABLE(id uuid, rate numeric) LANGUAGE plpgsql AS $fn$
BEGIN
  IF p_marked THEN
    RETURN QUERY
    SELECT dp.id, CASE WHEN count(o.id) >= 5 THEN round(100.0 * count(*) FILTER (WHERE o.status = 'accepted') / count(o.id), 1) END
      FROM public.driver_profiles dp LEFT JOIN public.ride_offers o
        ON o.driver_profile_id = dp.id AND (o.status = 'accepted' OR o.not_taken_at IS NOT NULL)
     GROUP BY dp.id;
  ELSE
    RETURN QUERY
    SELECT dp.id, CASE WHEN count(o.id) >= 5 THEN round(100.0 * count(*) FILTER (WHERE o.status = 'accepted') / count(o.id), 1) END
      FROM public.driver_profiles dp LEFT JOIN public.ride_offers o
        ON o.driver_profile_id = dp.id AND (o.status = 'accepted' OR pg_temp.m00853_not_taken(o.ride_id, o.status, o.responded_at, o.expires_at))
     GROUP BY dp.id;
  END IF;
END
$fn$;

CREATE OR REPLACE FUNCTION pg_temp.m00853_write(p_marked boolean, p_everybody boolean, p_for interval)
 RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  v_until timestamptz := clock_timestamp() + p_for;
  v_left  integer;
BEGIN
  LOOP
    WITH pick AS (
      SELECT dp.id, r.rate FROM public.driver_profiles dp JOIN pg_temp.m00853_rates(p_marked) r USING (id)
      WHERE (p_everybody OR (NOT dp.is_online AND COALESCE(dp.last_heartbeat_at < now() - interval '15 minutes', true)))
        AND dp.acceptance_rate IS DISTINCT FROM r.rate
      FOR NO KEY UPDATE OF dp SKIP LOCKED
    )
    UPDATE public.driver_profiles dp SET acceptance_rate = pick.rate FROM pick WHERE dp.id = pick.id;

    SELECT count(*) INTO v_left FROM public.driver_profiles dp JOIN pg_temp.m00853_rates(p_marked) r USING (id)
     WHERE (p_everybody OR (NOT dp.is_online AND COALESCE(dp.last_heartbeat_at < now() - interval '15 minutes', true)))
       AND dp.acceptance_rate IS DISTINCT FROM r.rate;
    EXIT WHEN v_left = 0;
    IF clock_timestamp() > v_until THEN
      RAISE EXCEPTION '00853: % profiles were busy the whole time; run it again', v_left;
    END IF;
    PERFORM pg_sleep(0.025);
  END LOOP;
END
$fn$;

DO $history$
DECLARE
  v_until timestamptz;
BEGIN
  -- Only the first time: later offers are marked as they happen.
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.ride_offers'::regclass AND attname = 'not_taken_at' AND NOT attisdropped) THEN
    RETURN;
  END IF;
  PERFORM pg_temp.m00853_write(false, false, interval '2 seconds');

  -- From here to the end nobody else reads or writes an offer.
  v_until := clock_timestamp() + interval '0.5 seconds';
  LOOP
    BEGIN
      LOCK TABLE public.ride_offers IN ACCESS EXCLUSIVE MODE NOWAIT;
      EXIT;
    EXCEPTION WHEN lock_not_available THEN
      IF clock_timestamp() > v_until THEN
        RAISE EXCEPTION '00853: ride_offers was busy the whole time; run it again';
      END IF;
    END;
    PERFORM pg_sleep(0.01);
  END LOOP;
  ALTER TABLE public.ride_offers ADD COLUMN not_taken_at timestamptz;
  UPDATE public.ride_offers SET not_taken_at = LEAST(responded_at, expires_at)
   WHERE pg_temp.m00853_not_taken(ride_id, status, responded_at, expires_at);
END
$history$;
COMMENT ON COLUMN public.ride_offers.not_taken_at IS
  '00853: when he refused this offer or its time ran out. It stays if the ride is offered to him again. NULL when '
  'another driver took it in time or the server took it back.';

-- ── The rule, in one place ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.tg_ride_offers_mark_not_taken()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00853: an offer closed with time left was not his to lose, whoever closed it: another driver, the server or his own pause.
  IF NEW.status = 'rejected' AND OLD.status <> 'rejected' THEN
    NEW.not_taken_at := now();
  ELSIF OLD.status = 'pending' AND NEW.status IN ('expired', 'superseded') AND OLD.expires_at <= now() THEN
    NEW.not_taken_at := OLD.expires_at;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_ride_offers_mark_not_taken() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER ride_offers_mark_not_taken
  BEFORE UPDATE OF status ON public.ride_offers
  FOR EACH ROW WHEN (NEW.not_taken_at IS NULL) EXECUTE FUNCTION public.tg_ride_offers_mark_not_taken();

-- One row per ride and driver, so a ride counts once however many times it was offered to him.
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
    AND (status = 'accepted' OR not_taken_at IS NOT NULL);  -- 00781: one taken back by "Solo mensajería" has no mark
$function$;
REVOKE ALL ON FUNCTION public._driver_acceptance_rate(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._driver_acceptance_rate(uuid) TO service_role;

-- What writes the rate, at every change of an offer.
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

-- ── A new profile ───────────────────────────────────────────────────────────
-- It has no offers, so it has no rate, whoever creates it. This stands in for changing the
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
      AND (o.status = 'accepted' OR o.not_taken_at IS NOT NULL)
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

DO $check$
DECLARE
  v_fn regprocedure;
BEGIN
  -- Pasted from Windows, the new bodies keep the carriage returns and their md5 is not the one of git.
  FOREACH v_fn IN ARRAY ARRAY['public.tg_ride_offers_mark_not_taken()', 'public._driver_acceptance_rate(uuid)',
                              'public.get_driver_acceptance_trend(uuid,integer)']::regprocedure[] LOOP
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

-- ── Whoever is left ─────────────────────────────────────────────────────────
-- The connected drivers, and any profile whose offers changed since the first pass.
DO $recalc$
BEGIN
  PERFORM pg_temp.m00853_write(true, true, interval '0.5 seconds');
END
$recalc$;
