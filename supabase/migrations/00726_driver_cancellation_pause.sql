-- 00726: a pause of offers for drivers who cancel, and the reason they give (TG-64).
--
-- Decided by Eduardo on 2026-12-05 (Jira TG-64). Measured over 90 days of real accounts: 24 of the
-- 69 rides a driver accepted were cancelled by that driver, and no penalty was ever applied: every
-- cancellation fell in the 120 s grace, used an exempt reason or was "the first in 24 h" (00373).
-- Stars do not decide who gets an offer either: offers go to every eligible driver at once (00524).
--
-- What this migration does:
--   a. Four new reason codes for drivers: too_far, accepted_by_mistake, rider_asked, cant_find_rider.
--   b. driver_cancellations: one row per cancellation by a driver (reason, optional text, verdict,
--      pause, review). A locked table: RLS without policies, only service_role. Past driver
--      cancellations are copied in as kind 'history' so the panel shows them from the start.
--   c. _driver_cancellation_assess decides whether a cancellation counts:
--        trip_done         the GPS trail reached the pickup and then the destination (00697): not
--                          counted, sent to review (the ride was probably finished outside the app);
--        exempt_reason     breakdown, safety, emergency: not counted, sent to review from the 2nd
--                          in the window;
--        no_show_verified  no-show with the ride at the pickup, 5 min of waiting and the driver
--                          within 150 m of it: not counted. An unverified no-show counts;
--        grace             within free_cancel_window_s of accepting: not counted, unless another
--                          quick cancellation happened in the window (quick_repeat, counted);
--        counted           everything else.
--      A counted cancellation is strike n in 7 days and pauses offers 15, 60 or 1440 minutes
--      (platform_config). From strike 3 it goes to review.
--   d. cancel_ride: the live body (md5 a10b32fa...) with the driver branch. For a driver, the star
--      exemption follows the same verdict (an unverified no-show is no longer exempt). When the driver
--      app sends the consequence its sheet showed (driver_cancel_ride), cancel_ride compares it with
--      the verdict it applies, by the server's clock and under the ride lock, and cancels nothing when
--      they differ (verdict_changed): the phone's clock never decides whether a verdict still holds.
--   e. find_best_drivers: one line, patched in place on the live body (md5 401af518...), leaves a
--      paused driver out of new and re-armed offers. The "Conectate" reminder is not patched here:
--      PR #1353 (TG-9) patches that function with md5 guards, so a paused offline driver may still
--      get the reminder.
--   f. RPCs: driver_cancel_ride (the reason text and the consequence shown), preview_driver_cancellation
--      (what the sheet shows, with changes_in_ms: how long the verdict holds by the server's clock),
--      get_my_offer_pause (the home banner), admin_driver_cancellations and
--      admin_driver_cancellation_summary (admin, operator, marketing), ops_review_driver_cancellation
--      (admin, operator).
--
-- Rehearsal: supabase/tests/00726/run.sh. Plan: docs/superpowers/plans/2026-12-05-driver-cancel-pause-tg64.md.

SET lock_timeout = '3s';

-- ── a. Reason codes ──────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.rides DROP CONSTRAINT IF EXISTS rides_cancellation_reason_code_chk;
ALTER TABLE public.rides ADD CONSTRAINT rides_cancellation_reason_code_chk
  CHECK (cancellation_reason_code IS NULL OR cancellation_reason_code = ANY (ARRAY[
    'changed_plans','driver_delay','wrong_price','other',
    'no_show','passenger_gone','breakdown','safety','emergency',
    'too_far','accepted_by_mistake','rider_asked','cant_find_rider'
  ]));

-- ── b. Settings (editable from the panel; the panel saves text, the readers accept both) ───────
INSERT INTO public.platform_config (key, value) VALUES
  ('driver_cancel_pause_enabled', 'true'::jsonb),
  ('driver_cancel_window_days', '7'::jsonb),
  ('driver_cancel_pause_1_min', '15'::jsonb),
  ('driver_cancel_pause_2_min', '60'::jsonb),
  ('driver_cancel_pause_3_min', '1440'::jsonb),
  ('driver_cancel_exempt_review_count', '2'::jsonb),
  ('driver_no_show_wait_s', '300'::jsonb),
  ('driver_no_show_radius_m', '150'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ── c. The table ─────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.driver_cancellations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id              uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  driver_profile_id    uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  reason_code          text,
  note                 text CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 300),
  from_status          text,
  seconds_since_accept integer,
  distance_to_pickup_m integer,
  kind                 text NOT NULL CHECK (kind IN
                         ('counted','quick_repeat','grace','exempt_reason','no_show_verified','trip_done','history')),
  counted              boolean NOT NULL DEFAULT false,
  strike               integer,
  pause_minutes        integer CHECK (pause_minutes IS NULL OR pause_minutes > 0),
  pause_until          timestamptz,
  needs_review         boolean NOT NULL DEFAULT false,
  review_reason        text CHECK (review_reason IS NULL OR review_reason IN ('trip_done','exempt_repeat','repeat')),
  reviewed_at          timestamptz,
  reviewed_by          uuid,  -- no FK on purpose: the review survives the reviewer's account
  review_note          text CHECK (review_note IS NULL OR char_length(review_note) <= 300),
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT driver_cancellations_ride_driver_key UNIQUE (ride_id, driver_profile_id)
);
CREATE INDEX IF NOT EXISTS idx_driver_cancellations_driver_created
  ON public.driver_cancellations (driver_profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_driver_cancellations_created
  ON public.driver_cancellations (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_driver_cancellations_pause
  ON public.driver_cancellations (driver_profile_id, pause_until) WHERE pause_until IS NOT NULL;

ALTER TABLE public.driver_cancellations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_cancellations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.driver_cancellations TO service_role;

-- Past driver cancellations, so the panel shows the history from day one. Never counted.
INSERT INTO public.driver_cancellations
  (ride_id, driver_profile_id, reason_code, from_status, seconds_since_accept, kind, counted, created_at)
SELECT r.id, r.driver_id, r.cancellation_reason_code,
       (SELECT t.from_status::text FROM public.ride_transitions t
         WHERE t.ride_id = r.id AND t.to_status = 'canceled' ORDER BY t.created_at DESC LIMIT 1),
       CASE WHEN r.accepted_at IS NOT NULL AND r.canceled_at IS NOT NULL
            THEN GREATEST(0, floor(EXTRACT(EPOCH FROM (r.canceled_at - r.accepted_at))))::int END,
       'history', false, COALESCE(r.canceled_at, r.updated_at)
  FROM public.rides r
  JOIN public.driver_profiles dp ON dp.id = r.driver_id
 WHERE r.status = 'canceled' AND r.canceled_by = dp.user_id
ON CONFLICT (ride_id, driver_profile_id) DO NOTHING;

-- ── d. Helpers ───────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._driver_cancel_pause_enabled()
RETURNS boolean
LANGUAGE sql STABLE
SET search_path TO 'public', 'pg_catalog'
AS $fn$
  SELECT COALESCE((SELECT lower(btrim(value #>> '{}', ' "')) <> 'false'
                     FROM public.platform_config WHERE key = 'driver_cancel_pause_enabled'), true)
$fn$;

CREATE OR REPLACE FUNCTION public._driver_offers_paused(p_driver_profile_id uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path TO 'public', 'pg_catalog'
AS $fn$
  SELECT public._driver_cancel_pause_enabled() AND EXISTS (
    SELECT 1 FROM public.driver_cancellations dc
     WHERE dc.driver_profile_id = p_driver_profile_id AND dc.pause_until > now())
$fn$;

CREATE OR REPLACE FUNCTION public._driver_cancel_reason_codes()
RETURNS text[]
LANGUAGE sql IMMUTABLE
AS $fn$
  SELECT ARRAY['too_far','accepted_by_mistake','rider_asked','cant_find_rider',
               'breakdown','safety','emergency','changed_plans','other','no_show']
$fn$;

CREATE OR REPLACE FUNCTION public._driver_cancellation_assess(p_ride public.rides, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_driver        uuid := p_ride.driver_id;
  v_reason        text := COALESCE(p_reason, '');
  -- Every setting is clamped before its cast: a typo in the panel must never make a cancellation fail.
  v_days          integer := GREATEST(1, LEAST(365, COALESCE(public.get_platform_config_numeric('driver_cancel_window_days', 7), 7)))::int;
  v_since         timestamptz;
  v_window_s      integer;
  v_secs          integer;
  v_dist          integer;
  v_proof         jsonb;
  v_trip_done     boolean := false;
  v_wait_s        integer := GREATEST(0, LEAST(86400, COALESCE(public.get_platform_config_numeric('driver_no_show_wait_s', 300), 300)))::int;
  v_radius        integer := GREATEST(1, LEAST(10000, COALESCE(public.get_platform_config_numeric('driver_no_show_radius_m', 150), 150)))::int;
  v_no_show_ok    boolean := false;
  v_kind          text;
  v_counted       boolean := false;
  v_strike        integer;
  v_minutes       integer := 0;
  v_review        boolean := false;
  v_review_reason text;
  v_changes_at    timestamptz;
BEGIN
  IF v_driver IS NULL THEN
    RETURN NULL;
  END IF;
  v_since := now() - make_interval(days => v_days);

  SELECT COALESCE(free_cancel_window_s, 120) INTO v_window_s
    FROM public.cancellation_fee_configs
   WHERE service_type = p_ride.service_type AND is_active = true;
  IF v_window_s IS NULL THEN v_window_s := 120; END IF;

  IF p_ride.accepted_at IS NOT NULL THEN
    v_secs := GREATEST(0, floor(EXTRACT(EPOCH FROM (now() - p_ride.accepted_at))))::int;
  END IF;

  SELECT round(ST_Distance(dp.current_location, p_ride.pickup_location))::int INTO v_dist
    FROM public.driver_profiles dp WHERE dp.id = v_driver;

  -- A failed proof must never block a cancellation: it only means "not proven".
  BEGIN
    v_proof := public._ride_trail_finish_proof(p_ride.id);
    v_trip_done := COALESCE((v_proof->>'ok')::boolean, false);
  EXCEPTION WHEN OTHERS THEN
    v_trip_done := false;
  END;

  IF v_reason IN ('no_show', 'passenger_no_show', 'passenger_gone') THEN
    v_no_show_ok := p_ride.status = 'arrived_at_pickup'
      AND p_ride.driver_arrived_at IS NOT NULL
      AND p_ride.driver_arrived_at <= now() - make_interval(secs => v_wait_s)
      AND (COALESCE(v_dist, v_radius + 1) <= v_radius OR EXISTS (
            SELECT 1 FROM public.ride_location_events le
             WHERE le.ride_id = p_ride.id AND le.driver_id = v_driver
               AND ST_Distance(le.location, p_ride.pickup_location) <= v_radius));
  END IF;

  IF v_trip_done THEN
    v_kind := 'trip_done';
    v_review := true;
    v_review_reason := 'trip_done';
  ELSIF v_reason IN ('breakdown', 'safety', 'emergency') THEN
    v_kind := 'exempt_reason';
    IF (SELECT count(*) FROM public.driver_cancellations dc
         WHERE dc.driver_profile_id = v_driver AND dc.kind = 'exempt_reason'
           AND dc.created_at > v_since AND dc.ride_id <> p_ride.id) + 1
       >= GREATEST(1, LEAST(1000, COALESCE(public.get_platform_config_numeric('driver_cancel_exempt_review_count', 2), 2)))::int THEN
      v_review := true;
      v_review_reason := 'exempt_repeat';
    END IF;
  ELSIF v_no_show_ok THEN
    v_kind := 'no_show_verified';
  ELSIF v_secs IS NOT NULL AND v_secs <= v_window_s THEN
    IF EXISTS (SELECT 1 FROM public.driver_cancellations dc
                WHERE dc.driver_profile_id = v_driver AND dc.kind IN ('grace', 'quick_repeat')
                  AND dc.created_at > v_since AND dc.ride_id <> p_ride.id) THEN
      v_kind := 'quick_repeat';
      v_counted := true;
    ELSE
      v_kind := 'grace';
    END IF;
  ELSE
    v_kind := 'counted';
    v_counted := true;
  END IF;

  IF v_counted THEN
    v_strike := (SELECT count(*) FROM public.driver_cancellations dc
                  WHERE dc.driver_profile_id = v_driver AND dc.counted
                    AND dc.created_at > v_since AND dc.ride_id <> p_ride.id)::int + 1;
    IF public._driver_cancel_pause_enabled() THEN
      -- At most 30 days.
      v_minutes := GREATEST(0, LEAST(43200, COALESCE(CASE v_strike
        WHEN 1 THEN public.get_platform_config_numeric('driver_cancel_pause_1_min', 15)
        WHEN 2 THEN public.get_platform_config_numeric('driver_cancel_pause_2_min', 60)
        ELSE        public.get_platform_config_numeric('driver_cancel_pause_3_min', 1440)
      END, 0)))::int;
    END IF;
    IF v_strike >= 3 THEN
      v_review := true;
      v_review_reason := COALESCE(v_review_reason, 'repeat');
    END IF;
  END IF;

  IF v_kind = 'grace' AND p_ride.accepted_at IS NOT NULL THEN
    -- v_secs is floored, so the grace still holds during the second after the window: it ends at
    -- window + 1 s. Saying window would send the app asking again during that second.
    v_changes_at := p_ride.accepted_at + make_interval(secs => v_window_s + 1);
  ELSIF v_reason IN ('no_show', 'passenger_no_show', 'passenger_gone') AND NOT v_no_show_ok
        AND p_ride.status = 'arrived_at_pickup' AND p_ride.driver_arrived_at IS NOT NULL
        AND p_ride.driver_arrived_at > now() - make_interval(secs => v_wait_s) THEN
    v_changes_at := p_ride.driver_arrived_at + make_interval(secs => v_wait_s);
  END IF;

  RETURN jsonb_build_object(
    'kind', v_kind,
    'counted', v_counted,
    'strike', v_strike,
    'pause_minutes', v_minutes,
    'needs_review', v_review,
    'review_reason', v_review_reason,
    'reason_exempt', (v_reason IN ('breakdown', 'safety', 'emergency') OR v_no_show_ok),
    'no_show_verified', v_no_show_ok,
    'seconds_since_accept', v_secs,
    'grace_seconds', v_window_s,
    'distance_to_pickup_m', v_dist,
    'from_status', p_ride.status::text,
    'window_days', v_days,
    'changes_at', v_changes_at,
    -- How long the verdict holds from now, by the server's clock: the app asks again after that long,
    -- counted from the answer's arrival, so a phone clock that is off does not move it.
    'changes_in_ms', CASE WHEN v_changes_at IS NULL THEN NULL
                          ELSE GREATEST(0, ceil(EXTRACT(EPOCH FROM (v_changes_at - now())) * 1000))::bigint END
  );
END
$fn$;

CREATE OR REPLACE FUNCTION public._driver_cancellation_record(p_ride public.rides, p_reason text, p_assess jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_note    text := NULLIF(btrim(COALESCE(current_setting('app.driver_cancel_note', true), '')), '');
  v_minutes integer := COALESCE((p_assess->>'pause_minutes')::int, 0);
  v_prev    timestamptz;
  v_until   timestamptz;
  v_id      uuid;
BEGIN
  PERFORM set_config('app.driver_cancel_note', '', true);
  IF p_assess IS NULL OR p_ride.driver_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF v_note IS NOT NULL THEN
    v_note := left(v_note, 300);
  END IF;
  IF v_minutes > 0 THEN
    SELECT max(dc.pause_until) INTO v_prev FROM public.driver_cancellations dc
     WHERE dc.driver_profile_id = p_ride.driver_id AND dc.pause_until > now();
    v_until := GREATEST(COALESCE(v_prev, now()), now() + make_interval(mins => v_minutes));
  END IF;

  INSERT INTO public.driver_cancellations
    (ride_id, driver_profile_id, reason_code, note, from_status, seconds_since_accept, distance_to_pickup_m,
     kind, counted, strike, pause_minutes, pause_until, needs_review, review_reason)
  VALUES
    (p_ride.id, p_ride.driver_id, NULLIF(p_reason, ''), v_note, p_assess->>'from_status',
     (p_assess->>'seconds_since_accept')::int, (p_assess->>'distance_to_pickup_m')::int,
     p_assess->>'kind', COALESCE((p_assess->>'counted')::boolean, false), (p_assess->>'strike')::int,
     NULLIF(v_minutes, 0), v_until, COALESCE((p_assess->>'needs_review')::boolean, false), p_assess->>'review_reason')
  ON CONFLICT (ride_id, driver_profile_id) DO NOTHING
  RETURNING id INTO v_id;

  -- A paused driver keeps no live offer: find_best_drivers leaves it out, and these would still
  -- ring. Expired with a past expiry, so the re-arm cooldown runs from now.
  IF v_id IS NOT NULL AND v_until IS NOT NULL THEN
    UPDATE public.ride_offers
       SET status = 'expired', expires_at = LEAST(expires_at, now())
     WHERE driver_profile_id = p_ride.driver_id AND status = 'pending';
  END IF;

  RETURN jsonb_build_object(
    'id', v_id,
    'kind', p_assess->>'kind',
    'counted', COALESCE((p_assess->>'counted')::boolean, false),
    'strike', (p_assess->>'strike')::int,
    'pause_minutes', v_minutes,
    'pause_until', v_until,
    'needs_review', COALESCE((p_assess->>'needs_review')::boolean, false)
  );
END
$fn$;

-- ── e. cancel_ride (whole body, md5-guarded) and find_best_drivers (one line, md5-guarded) ─────
DO $cr$
DECLARE
  c_live text := 'a10b32faa70317e5bd2c02dfa9e1da5c';
  c_new  text := 'e76dcf712e7a037d39ac3cc806af8b57';
  v_md5  text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.cancel_ride(uuid,text)'::regprocedure;
  IF v_md5 = c_new THEN
    RAISE NOTICE '00726: cancel_ride already has the 00726 body';
  ELSIF v_md5 = c_live THEN
    -- chr(13): a copy pasted with Windows line ends must install the same body.
    EXECUTE replace($def$
CREATE OR REPLACE FUNCTION public.cancel_ride(p_ride_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_caller_uid      uuid;
  v_ride            rides%ROWTYPE;
  v_is_customer     boolean := false;
  v_is_driver       boolean := false;
  v_canceled_by     uuid;
  v_window_s        integer := 120;
  v_active          boolean := false;
  v_within_grace    boolean := false;
  v_eligible        boolean := false;
  v_count_24h       integer := 0;
  v_rating_value    numeric := NULL;
  v_is_grace        boolean := true;
  v_stars_before    numeric := NULL;
  v_stars_after     numeric := NULL;
  v_assess          jsonb := NULL;  -- 00726
  v_reason_exempt   boolean;        -- 00726
  v_dc              jsonb := NULL;  -- 00726
  v_expect          jsonb := NULL;  -- 00726
BEGIN
  -- 00726: the consequence the driver's sheet showed, set by driver_cancel_ride (a client cannot set
  -- app.* through PostgREST). Read once and cleared, so it never reaches another call.
  v_expect := NULLIF(current_setting('app.driver_cancel_expect', true), '')::jsonb;
  PERFORM set_config('app.driver_cancel_expect', '', true);

  v_caller_uid := auth.uid();
  IF v_caller_uid IS NULL THEN
    PERFORM log_rpc_attempt('cancel_ride', NULL, p_ride_id, 'unauthenticated', NULL);
    RETURN jsonb_build_object('error','unauthenticated');
  END IF;

  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'ride_not_found', NULL);
    RETURN jsonb_build_object('error','ride_not_found');
  END IF;

  IF v_ride.status IN ('completed','canceled') THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'ride_already_closed', jsonb_build_object('status', v_ride.status));
    RETURN jsonb_build_object('error','ride_already_closed','status',v_ride.status);
  END IF;

  v_is_customer := (v_ride.customer_id = v_caller_uid);
  IF v_ride.driver_id IS NOT NULL THEN
    v_is_driver := EXISTS (
      SELECT 1 FROM driver_profiles WHERE id = v_ride.driver_id AND user_id = v_caller_uid
    );
  END IF;

  IF NOT v_is_customer AND NOT v_is_driver THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'unauthorized', NULL);
    RETURN jsonb_build_object('error','unauthorized');
  END IF;

  v_canceled_by := v_caller_uid;

  -- 00726: the driver's verdict is read before the UPDATE (the trail proof reads the live status).
  -- A failure here never stops the cancellation: it is logged and the ride cancels as before 00726.
  IF v_is_driver AND NOT v_is_customer THEN
    BEGIN
      v_assess := public._driver_cancellation_assess(v_ride, p_reason);
    EXCEPTION WHEN OTHERS THEN
      v_assess := NULL;
      PERFORM log_rpc_attempt('driver_cancellation', v_caller_uid, p_ride_id, 'assess_failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
    END;
  END IF;

  -- 00726: the driver confirmed the consequence the sheet showed. It must be the verdict applied now,
  -- by the server's clock and under the ride lock; when it changed (the grace ended, the no-show wait
  -- passed, another pause began) nothing is cancelled and the app asks again. Without a verdict
  -- (v_assess NULL: the assessment failed) there is nothing to compare: the ride cancels as before
  -- 00726, with no pause, never harsher than what was shown.
  IF v_expect IS NOT NULL AND v_assess IS NOT NULL
     AND ((v_expect->>'kind') IS DISTINCT FROM (v_assess->>'kind')
          OR COALESCE((v_expect->>'pause_minutes')::int, 0) <> COALESCE((v_assess->>'pause_minutes')::int, 0)) THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'verdict_changed',
      jsonb_build_object('expected', v_expect, 'kind', v_assess->>'kind',
                         'pause_minutes', COALESCE((v_assess->>'pause_minutes')::int, 0)));
    RETURN jsonb_build_object('error', 'verdict_changed', 'kind', v_assess->>'kind',
                              'pause_minutes', COALESCE((v_assess->>'pause_minutes')::int, 0));
  END IF;

  UPDATE rides SET
    status = 'canceled',
    canceled_at = now(),
    canceled_by = v_canceled_by,
    cancellation_reason = COALESCE(p_reason, cancellation_reason), cancellation_reason_code = CASE WHEN p_reason = ANY(ARRAY['changed_plans','driver_delay','wrong_price','other','no_show','passenger_gone','breakdown','safety','emergency','too_far','accepted_by_mistake','rider_asked','cant_find_rider']) THEN p_reason ELSE cancellation_reason_code END
  WHERE id = p_ride_id;

  UPDATE ride_offers SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND status = 'pending';

  SELECT COALESCE(free_cancel_window_s, 120) INTO v_window_s
    FROM cancellation_fee_configs
   WHERE service_type = v_ride.service_type AND is_active = true;
  IF v_window_s IS NULL THEN v_window_s := 120; END IF;

  v_active := v_ride.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress');
  v_within_grace := (v_ride.accepted_at IS NOT NULL
                     AND EXTRACT(EPOCH FROM (now() - v_ride.accepted_at)) <= v_window_s);
  -- A driver cancelling for passenger no-show is NOT penalized.
  -- 00726: for a driver the exemption is the server's verdict: a no-show counts as one only when the
  -- driver arrived, waited and was near the pickup.
  IF v_assess IS NOT NULL THEN
    v_reason_exempt := COALESCE((v_assess->>'reason_exempt')::boolean, false);
  ELSE
    v_reason_exempt := COALESCE(p_reason, '') = ANY(ARRAY['no_show','passenger_no_show','passenger_gone','breakdown','safety','emergency']);
  END IF;
  v_eligible := v_active AND NOT v_within_grace AND NOT v_reason_exempt;

  IF v_is_driver THEN
    SELECT rating_avg INTO v_stars_before FROM driver_profiles WHERE user_id = v_canceled_by;
  ELSE
    SELECT rating_avg INTO v_stars_before FROM customer_profiles WHERE user_id = v_canceled_by;
  END IF;
  v_stars_after := v_stars_before;

  IF v_eligible THEN
    SELECT COUNT(*) INTO v_count_24h
      FROM cancellation_rating_events
     WHERE user_id = v_canceled_by
       AND created_at > now() - INTERVAL '24 hours';

    v_rating_value := CASE
      WHEN v_count_24h = 0 THEN NULL
      WHEN v_count_24h = 1 THEN get_platform_config_numeric('cancel_rating_value_second', 3.0)
      ELSE                        get_platform_config_numeric('cancel_rating_value_third', 2.0)
    END;
    v_is_grace := (v_rating_value IS NULL);

    INSERT INTO cancellation_rating_events (user_id, ride_id, rating_value, role_at_event, reason)
    VALUES (
      v_canceled_by, p_ride_id, v_rating_value,
      CASE WHEN v_is_customer THEN 'customer' ELSE 'driver' END,
      COALESCE(p_reason, 'late_cancellation')
    )
    ON CONFLICT (user_id, ride_id) WHERE ride_id IS NOT NULL DO NOTHING;

    PERFORM set_config('app.trusted_cancel_update', '1', true);
    UPDATE users
       SET cancellation_count = COALESCE(cancellation_count, 0) + 1,
           last_cancellation_at = now()
     WHERE id = v_canceled_by;
    PERFORM set_config('app.trusted_cancel_update', 'off', true);

    IF v_is_driver THEN
      SELECT rating_avg INTO v_stars_after FROM driver_profiles WHERE user_id = v_canceled_by;
    ELSE
      SELECT rating_avg INTO v_stars_after FROM customer_profiles WHERE user_id = v_canceled_by;
    END IF;
  ELSE
    v_is_grace := true;
  END IF;

  -- 00726: the driver's cancellation, and the pause of offers when it counts.
  IF v_assess IS NOT NULL THEN
    BEGIN
      v_dc := public._driver_cancellation_record(v_ride, p_reason, v_assess);
    EXCEPTION WHEN OTHERS THEN
      v_dc := NULL;
      PERFORM log_rpc_attempt('driver_cancellation', v_caller_uid, p_ride_id, 'record_failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
    END;
  END IF;

  PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'success',
    jsonb_build_object(
      'canceled_role', CASE WHEN v_is_customer THEN 'customer' ELSE 'driver' END,
      'eligible', v_eligible,
      'is_grace', v_is_grace,
      'rating_value', v_rating_value,
      'cancel_count_24h', v_count_24h,
      'stars_before', v_stars_before,
      'stars_after', v_stars_after
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'ride_id', p_ride_id,
    'canceled_by', v_canceled_by,
    'canceled_role', CASE WHEN v_is_customer THEN 'customer' ELSE 'driver' END,
    'fee_cup', 0,
    'fee_trc', 0,
    'fee_reason', CASE WHEN v_eligible AND NOT v_is_grace THEN 'rating_penalty' ELSE 'free_cancel' END,
    'penalty_amount', 0,
    'is_blocked', false,
    'rating_penalized', (v_eligible AND v_rating_value IS NOT NULL),
    'is_grace', v_is_grace,
    'cancel_count_24h', v_count_24h,
    'rating_value', v_rating_value,
    'stars_before', v_stars_before,
    'stars_after', v_stars_after,
    'driver_cancellation', v_dc  -- 00726
  );
END;
$function$;
$def$, chr(13), '');
  ELSE
    RAISE EXCEPTION '00726: cancel_ride has an unknown body (md5 %): re-read it from production and redo the migration', v_md5;
  END IF;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.cancel_ride(uuid,text)'::regprocedure;
  IF v_md5 <> c_new THEN
    RAISE EXCEPTION '00726: cancel_ride has md5 % after the migration, expected %', v_md5, c_new;
  END IF;
END
$cr$;

DO $fbd$
DECLARE
  c_live text := '401af5186bc34c13559d75a0f7e19cfe';
  c_new  text := 'f64ea326afba4021f716970f2b3f92fc';
  c_old  text := E'      AND public._md_driver_allowed(dp.id, p_service_type)  -- 00679\n';
  c_add  text := E'      AND NOT public._driver_offers_paused(dp.id)  -- 00726\n';
  v_oid  regprocedure := 'public.find_best_drivers(double precision,double precision,text,integer,integer,boolean,integer,text,numeric,integer,integer,integer,uuid)'::regprocedure;
  v_md5  text;
  v_def  text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = c_new THEN
    RAISE NOTICE '00726: find_best_drivers already patched';
  ELSIF v_md5 = c_live THEN
    v_def := pg_get_functiondef(v_oid);
    IF (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old) <> 1 THEN
      RAISE EXCEPTION '00726: the 00679 line of find_best_drivers is not there exactly once';
    END IF;
    EXECUTE replace(v_def, c_old, c_old || c_add);
  ELSE
    RAISE EXCEPTION '00726: find_best_drivers has an unknown body (md5 %): re-read it from production and redo the patch', v_md5;
  END IF;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 <> c_new THEN
    RAISE EXCEPTION '00726: find_best_drivers has md5 % after the patch, expected %', v_md5, c_new;
  END IF;
END
$fbd$;

DO $md$
DECLARE
  c_live text := '3952fad16248c4bc3cd12a0c47de58fa';
  c_new  text := '25ff0c6437d67c9e1a933859216a229b';
  c_old  text := E'      AND dp.is_financially_eligible AND dp.match_score > 10\n';
  c_add  text := E'      AND NOT public._driver_offers_paused(dp.id)  -- 00726\n';
  v_oid  regprocedure := 'public._moto_deportiva_raw_status()'::regprocedure;
  v_md5  text;
  v_def  text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = c_new THEN
    RAISE NOTICE '00726: _moto_deportiva_raw_status already patched';
  ELSIF v_md5 = c_live THEN
    v_def := pg_get_functiondef(v_oid);
    IF (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old) <> 1 THEN
      RAISE EXCEPTION '00726: the eligibility line of _moto_deportiva_raw_status is not there exactly once';
    END IF;
    EXECUTE replace(v_def, c_old, c_old || c_add);
  ELSE
    RAISE EXCEPTION '00726: _moto_deportiva_raw_status has an unknown body (md5 %): re-read it from production and redo the patch', v_md5;
  END IF;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 <> c_new THEN
    RAISE EXCEPTION '00726: _moto_deportiva_raw_status has md5 % after the patch, expected %', v_md5, c_new;
  END IF;
END
$md$;

-- ── f. RPCs ──────────────────────────────────────────────────────────────────────────────────────
-- What the new driver app calls: checks the reason and the text, then cancel_ride. The app also sends
-- the consequence its sheet showed (p_expected_kind, p_expected_pause_minutes); cancel_ride compares it
-- with the verdict it applies and cancels nothing when they differ (verdict_changed). Without it (an
-- unknown verdict: the sheet showed nothing) nothing is compared.
CREATE OR REPLACE FUNCTION public.driver_cancel_ride(p_ride_id uuid, p_reason text, p_note text DEFAULT NULL,
  p_expected_kind text DEFAULT NULL, p_expected_pause_minutes integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_note   text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_expect text := NULLIF(btrim(COALESCE(p_expected_kind, '')), '');
  v_res    jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('error', 'unauthenticated');
  END IF;
  -- Only the ride's driver (cancel_ride answers a ride that does not exist).
  IF EXISTS (SELECT 1 FROM public.rides r WHERE r.id = p_ride_id) AND NOT EXISTS (
       SELECT 1 FROM public.rides r JOIN public.driver_profiles dp ON dp.id = r.driver_id
        WHERE r.id = p_ride_id AND dp.user_id = auth.uid()) THEN
    RETURN jsonb_build_object('error', 'unauthorized');
  END IF;
  IF p_reason IS NULL OR NOT (p_reason = ANY (public._driver_cancel_reason_codes())) THEN
    RETURN jsonb_build_object('error', 'invalid_reason');
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 300 THEN
    RETURN jsonb_build_object('error', 'note_too_long');
  END IF;
  IF p_reason = 'other' AND v_note IS NULL THEN
    RETURN jsonb_build_object('error', 'note_required');
  END IF;
  -- Transaction settings: a client cannot set app.* through PostgREST, and cancel_ride clears them.
  PERFORM set_config('app.driver_cancel_note', COALESCE(v_note, ''), true);
  PERFORM set_config('app.driver_cancel_expect',
    CASE WHEN v_expect IS NULL THEN ''
         ELSE jsonb_build_object('kind', v_expect, 'pause_minutes', COALESCE(p_expected_pause_minutes, 0))::text END,
    true);
  v_res := public.cancel_ride(p_ride_id, p_reason);
  PERFORM set_config('app.driver_cancel_note', '', true);
  PERFORM set_config('app.driver_cancel_expect', '', true);
  RETURN v_res;
END
$fn$;

-- What the cancel sheet shows before the driver confirms.
CREATE OR REPLACE FUNCTION public.preview_driver_cancellation(p_ride_id uuid, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_uid   uuid := auth.uid();
  v_ride  public.rides%ROWTYPE;
  v_res   jsonb;
  v_min   integer;
  v_prev  timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('error', 'unauthenticated');
  END IF;
  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'ride_not_found');
  END IF;
  IF v_ride.driver_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.driver_profiles WHERE id = v_ride.driver_id AND user_id = v_uid) THEN
    RETURN jsonb_build_object('error', 'unauthorized');
  END IF;
  IF v_ride.status NOT IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress') THEN
    RETURN jsonb_build_object('error', 'ride_not_active', 'status', v_ride.status::text);
  END IF;
  v_res := public._driver_cancellation_assess(v_ride, p_reason);
  v_min := COALESCE((v_res->>'pause_minutes')::int, 0);
  IF v_min > 0 THEN
    SELECT max(dc.pause_until) INTO v_prev FROM public.driver_cancellations dc
     WHERE dc.driver_profile_id = v_ride.driver_id AND dc.pause_until > now();
    v_res := v_res || jsonb_build_object('pause_until',
      GREATEST(COALESCE(v_prev, now()), now() + make_interval(mins => v_min)));
  END IF;
  RETURN v_res;
END
$fn$;

-- The driver's own active pause (home banner). Null when none.
CREATE OR REPLACE FUNCTION public.get_my_offer_pause()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
  SELECT CASE WHEN p.until IS NULL THEN NULL
              ELSE jsonb_build_object('paused_until', p.until, 'strike', p.strike) END
    FROM (
      SELECT max(dc.pause_until) AS until,
             (array_agg(dc.strike ORDER BY dc.pause_until DESC))[1] AS strike
        FROM public.driver_cancellations dc
        JOIN public.driver_profiles dp ON dp.id = dc.driver_profile_id
       WHERE dp.user_id = auth.uid() AND dc.pause_until > now()
         AND public._driver_cancel_pause_enabled()
    ) p
$fn$;

-- The panel list. Admins, operators and marketing (read only). Test accounts are left out.
CREATE OR REPLACE FUNCTION public.admin_driver_cancellations(
  p_days integer DEFAULT 30,
  p_reason text DEFAULT NULL,
  p_driver_profile_id uuid DEFAULT NULL,
  p_needs_review boolean DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0)
RETURNS TABLE (
  id uuid, created_at timestamptz, ride_id uuid, driver_profile_id uuid, driver_name text,
  service_type text, reason_code text, note text, from_status text, seconds_since_accept integer,
  distance_to_pickup_m integer, kind text, counted boolean, strike integer, pause_minutes integer,
  pause_until timestamptz, needs_review boolean, review_reason text, reviewed_at timestamptz,
  review_note text, total_count bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
#variable_conflict use_column
BEGIN
  IF NOT (public.is_admin() OR public.is_operator() OR public.is_marketing()) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'No tienes acceso a las cancelaciones de conductores.',
      DETAIL = 'driver_cancellations_forbidden';
  END IF;
  RETURN QUERY
  SELECT dc.id, dc.created_at, dc.ride_id, dc.driver_profile_id, du.full_name, r.service_type,
         dc.reason_code, dc.note, dc.from_status, dc.seconds_since_accept, dc.distance_to_pickup_m,
         dc.kind, dc.counted, dc.strike, dc.pause_minutes, dc.pause_until, dc.needs_review,
         dc.review_reason, dc.reviewed_at, dc.review_note, count(*) OVER ()
    FROM public.driver_cancellations dc
    JOIN public.driver_profiles dp ON dp.id = dc.driver_profile_id
    JOIN public.users du ON du.id = dp.user_id
    JOIN public.rides r ON r.id = dc.ride_id
    JOIN public.users cu ON cu.id = r.customer_id
   WHERE dc.created_at > now() - make_interval(days => GREATEST(1, LEAST(COALESCE(p_days, 30), 366)))
     AND NOT du.is_test AND NOT cu.is_test
     AND (p_reason IS NULL OR dc.reason_code IS NOT DISTINCT FROM NULLIF(p_reason, 'none'))
     AND (p_driver_profile_id IS NULL OR dc.driver_profile_id = p_driver_profile_id)
     AND (p_needs_review IS NULL OR (dc.needs_review AND dc.reviewed_at IS NULL) = p_needs_review)
   ORDER BY dc.created_at DESC, dc.id
   LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 500)) OFFSET GREATEST(0, COALESCE(p_offset, 0));
END
$fn$;

-- The panel totals: rides of the period and the driver cancellations, by reason, status and driver.
CREATE OR REPLACE FUNCTION public.admin_driver_cancellation_summary(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_since timestamptz;
  v_res   jsonb;
BEGIN
  IF NOT (public.is_admin() OR public.is_operator() OR public.is_marketing()) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'No tienes acceso a las cancelaciones de conductores.',
      DETAIL = 'driver_cancellations_forbidden';
  END IF;
  v_since := now() - make_interval(days => GREATEST(1, LEAST(COALESCE(p_days, 30), 366)));

  WITH rr AS (
    SELECT r.status, r.accepted_at, r.canceled_by, r.customer_id, dp.user_id AS driver_user
      FROM public.rides r
      JOIN public.users cu ON cu.id = r.customer_id
      LEFT JOIN public.driver_profiles dp ON dp.id = r.driver_id
      LEFT JOIN public.users du ON du.id = dp.user_id
     WHERE r.created_at > v_since AND NOT cu.is_test AND NOT COALESCE(du.is_test, false)
  ), dc AS (
    SELECT dc.*, du.full_name AS driver_name
      FROM public.driver_cancellations dc
      JOIN public.driver_profiles dp ON dp.id = dc.driver_profile_id
      JOIN public.users du ON du.id = dp.user_id
      JOIN public.rides r ON r.id = dc.ride_id
      JOIN public.users cu ON cu.id = r.customer_id
     WHERE dc.created_at > v_since AND NOT du.is_test AND NOT cu.is_test
  ), acc AS (
    SELECT r.driver_id, count(*) AS accepted, count(*) FILTER (WHERE r.status = 'completed') AS completed
      FROM public.rides r
      JOIN public.users cu ON cu.id = r.customer_id
     WHERE r.created_at > v_since AND r.accepted_at IS NOT NULL AND r.driver_id IS NOT NULL AND NOT cu.is_test
     GROUP BY r.driver_id
  )
  SELECT jsonb_build_object(
    'days', GREATEST(1, LEAST(COALESCE(p_days, 30), 366)),
    'rides', (SELECT jsonb_build_object(
        'requested', count(*),
        'accepted', count(*) FILTER (WHERE accepted_at IS NOT NULL),
        'completed', count(*) FILTER (WHERE status = 'completed'),
        'canceled_by_driver', count(*) FILTER (WHERE status = 'canceled' AND canceled_by = driver_user),
        'canceled_by_rider_after_accept', count(*) FILTER (WHERE status = 'canceled' AND canceled_by = customer_id AND accepted_at IS NOT NULL),
        'canceled_by_rider_searching', count(*) FILTER (WHERE status = 'canceled' AND canceled_by = customer_id AND accepted_at IS NULL)
      ) FROM rr),
    'cancellations', (SELECT jsonb_build_object(
        'total', count(*),
        'counted', count(*) FILTER (WHERE counted),
        'paused', count(*) FILTER (WHERE pause_minutes IS NOT NULL),
        'pending_review', count(*) FILTER (WHERE needs_review AND reviewed_at IS NULL),
        'with_note', count(*) FILTER (WHERE note IS NOT NULL),
        'drivers', count(DISTINCT driver_profile_id)
      ) FROM dc),
    'by_reason', COALESCE((SELECT jsonb_agg(jsonb_build_object('reason_code', x.reason_code, 'count', x.n) ORDER BY x.n DESC, x.reason_code)
        FROM (SELECT reason_code, count(*) AS n FROM dc GROUP BY reason_code) x), '[]'::jsonb),
    'by_status', COALESCE((SELECT jsonb_agg(jsonb_build_object('from_status', x.from_status, 'count', x.n) ORDER BY x.n DESC, x.from_status)
        FROM (SELECT from_status, count(*) AS n FROM dc GROUP BY from_status) x), '[]'::jsonb),
    'by_kind', COALESCE((SELECT jsonb_agg(jsonb_build_object('kind', x.kind, 'count', x.n) ORDER BY x.n DESC, x.kind)
        FROM (SELECT kind, count(*) AS n FROM dc GROUP BY kind) x), '[]'::jsonb),
    'top_drivers', COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'driver_profile_id', x.driver_profile_id, 'driver_name', x.driver_name, 'cancellations', x.n,
          'accepted', COALESCE(a.accepted, 0), 'completed', COALESCE(a.completed, 0)) ORDER BY x.n DESC, x.driver_name)
        FROM (SELECT driver_profile_id, driver_name, count(*) AS n FROM dc
               GROUP BY driver_profile_id, driver_name ORDER BY count(*) DESC, driver_name LIMIT 10) x
        LEFT JOIN acc a ON a.driver_id = x.driver_profile_id), '[]'::jsonb)
  ) INTO v_res;
  RETURN v_res;
END
$fn$;

-- Mark a cancellation reviewed, and lift the driver's pause (every active one, so the driver gets
-- offers again). Admins and operators, never on oneself; an operator never on a team member.
CREATE OR REPLACE FUNCTION public.ops_review_driver_cancellation(
  p_id uuid, p_lift_pause boolean DEFAULT false, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_uid    uuid := auth.uid();
  v_row    public.driver_cancellations%ROWTYPE;
  v_driver uuid;
  v_note   text := left(NULLIF(btrim(COALESCE(p_note, '')), ''), 300);
  v_lift   boolean;
  v_refuse text;
  v_until  timestamptz;
BEGIN
  IF NOT public.is_ops_staff() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  SELECT * INTO v_row FROM public.driver_cancellations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;
  SELECT user_id INTO v_driver FROM public.driver_profiles WHERE id = v_row.driver_profile_id;
  v_refuse := public._ops_target_refusal(v_driver);
  IF v_refuse IS NOT NULL THEN
    RETURN jsonb_build_object('error', v_refuse);
  END IF;
  SELECT max(dc.pause_until) INTO v_until FROM public.driver_cancellations dc
   WHERE dc.driver_profile_id = v_row.driver_profile_id AND dc.pause_until > now();
  v_lift := COALESCE(p_lift_pause, false) AND v_until IS NOT NULL;

  UPDATE public.driver_cancellations
     SET reviewed_at = now(), reviewed_by = v_uid, review_note = COALESCE(v_note, review_note)
   WHERE id = p_id;
  IF v_lift THEN
    UPDATE public.driver_cancellations SET pause_until = now()
     WHERE driver_profile_id = v_row.driver_profile_id AND pause_until > now();
  END IF;

  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values, reason)
  VALUES (v_uid, 'review_driver_cancellation', 'driver_cancellation', p_id::text,
          jsonb_build_object('pause_until', v_until, 'reviewed_at', v_row.reviewed_at),
          jsonb_build_object('pause_lifted', v_lift, 'driver_profile_id', v_row.driver_profile_id),
          v_note);

  RETURN jsonb_build_object('ok', true, 'pause_lifted', v_lift);
END
$fn$;

-- ── g. Permissions ───────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public._driver_cancel_pause_enabled() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._driver_offers_paused(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._driver_cancel_reason_codes() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._driver_cancellation_assess(public.rides, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._driver_cancellation_record(public.rides, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.driver_cancel_ride(uuid, text, text, text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.preview_driver_cancellation(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_offer_pause() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_driver_cancellations(integer, text, uuid, boolean, integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_driver_cancellation_summary(integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ops_review_driver_cancellation(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_cancel_ride(uuid, text, text, text, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.preview_driver_cancellation(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_offer_pause() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_driver_cancellations(integer, text, uuid, boolean, integer, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_driver_cancellation_summary(integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ops_review_driver_cancellation(uuid, boolean, text) TO authenticated, service_role;

-- ── h. Self-checks ───────────────────────────────────────────────────────────────────────────────
DO $chk$
DECLARE
  v_fn  text;
  v_def text;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.driver_cancellations'::regclass) THEN
    RAISE EXCEPTION '00726: driver_cancellations has no RLS';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.driver_cancellations'::regclass) THEN
    RAISE EXCEPTION '00726: driver_cancellations must have no policies (a locked table)';
  END IF;
  IF has_table_privilege('anon', 'public.driver_cancellations', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     OR has_table_privilege('authenticated', 'public.driver_cancellations', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
    RAISE EXCEPTION '00726: clients have privileges on driver_cancellations';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.driver_cancellations', 'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION '00726: service_role lacks privileges on driver_cancellations';
  END IF;

  FOREACH v_fn IN ARRAY ARRAY['public._driver_cancel_pause_enabled()', 'public._driver_offers_paused(uuid)',
      'public._driver_cancel_reason_codes()', 'public._driver_cancellation_assess(public.rides,text)',
      'public._driver_cancellation_record(public.rides,text,jsonb)'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00726: % must not be executable by clients', v_fn;
    END IF;
  END LOOP;
  FOREACH v_fn IN ARRAY ARRAY['public.driver_cancel_ride(uuid,text,text,text,integer)', 'public.preview_driver_cancellation(uuid,text)',
      'public.get_my_offer_pause()', 'public.admin_driver_cancellations(integer,text,uuid,boolean,integer,integer)',
      'public.admin_driver_cancellation_summary(integer)', 'public.ops_review_driver_cancellation(uuid,boolean,text)'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00726: % must not be executable by anon', v_fn;
    END IF;
    IF NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00726: % must be executable by authenticated', v_fn;
    END IF;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_fn::regprocedure) THEN
      RAISE EXCEPTION '00726: % must be SECURITY DEFINER', v_fn;
    END IF;
  END LOOP;

  -- One driver_cancel_ride: a second overload would make PostgREST's call ambiguous (PGRST203).
  IF (SELECT count(*) FROM pg_proc WHERE proname = 'driver_cancel_ride'
        AND pronamespace = 'public'::regnamespace) <> 1 THEN
    RAISE EXCEPTION '00726: driver_cancel_ride must have exactly one signature';
  END IF;

  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint
   WHERE conname = 'rides_cancellation_reason_code_chk' AND conrelid = 'public.rides'::regclass;
  IF v_def IS NULL OR position('cant_find_rider' IN v_def) = 0 OR position('emergency' IN v_def) = 0 THEN
    RAISE EXCEPTION '00726: rides_cancellation_reason_code_chk is not the 00726 one';
  END IF;
END
$chk$;

RESET lock_timeout;
