-- ============================================================
-- 00739 — scheduled rides search at their time (TG-90, TG-86)
--
-- WHY
--   dispatch_ride and the two loops that call it (a driver goes online or ends
--   a trip; the retry of every minute) never looked at the scheduled time. A
--   ride for later got its first offer as soon as any driver connected and was
--   re-dispatched every minute after that. The two real scheduled rides
--   (2026-11-22) rang 70 minutes early and both were lost.
--
-- WHAT
--   * One door. A scheduled ride is born with scheduled_notified = false and
--     only activate_scheduled_rides opens its search, scheduled_search_lead_min
--     minutes before its time (platform_config). It ships as 0, at the ride's
--     time: with an early search a driver can arrive early, and today the
--     waiting charge and the no-show count from the arrival. Raising it needs
--     those two to count from the agreed hour first. Opening stamps the new
--     column rides.search_started_at. dispatch_ride itself refuses a ride whose
--     search is closed, so every path that calls it, today's and later ones,
--     follows the rule. Support's manual offer and assignment do not go through
--     it: they are allowed from scheduled_support_early_min minutes (120) before
--     the search opens (until now, from the ride's time). A driver who takes a
--     ride that early holds it, and no other, until then: the bound keeps that
--     short.
--   * One clock. How long a ride has been waiting is measured from the start of
--     its search: the near-first stage of the dispatch, the "Conectate" push,
--     the support alerts, list and page, "Sin chofer", the automatic apology
--     and the fare raise.
--   * The advance: a client schedules between 30 minutes and 7 days ahead.
--   * The rider is told once when the hour comes without a driver and once when
--     the ride is canceled because nobody took it. The notice is written in the
--     rider's inbox here, in the transaction that records it, so there is
--     exactly one; the push that goes with it is retried when it fails.
--   * Canceling from the detail is free, and only while nobody took the ride:
--     cancel_scheduled_ride checks it under the ride's lock and cancels nothing
--     once a driver has it, because then it can cost the rider stars.
--
-- A later migration that redefines one of the patched functions must start
-- from the body this one leaves and keep its "-- 00739" lines.
-- Needs 00714, 00716, 00738 and 00753 (it patches the bodies they leave), 00769 (the
-- rides_one_active_per_customer_slot index of section 2b, one slot per rider and kind) and send-push
-- with push_only: an older one writes the notice in the inbox a second time.
-- REQUIRES 00769 (guest ride slots, TG-10), applied in production on 2026-12-13: section 2b reads
-- rides.requester_rides_along and stops the whole migration, with nothing applied, when it is
-- missing.
-- ORDER WITH 00781 (TG-4): 00781 is applied in production (2026-12-18) and runs FIRST; it is in master
-- and is not edited. Both patch admin_offer_ride_to_driver, admin_assign_ride_to_driver and
-- notify_offline_drivers_for_searching_rides: this migration also knows the bodies 00781 leaves
-- (offer 849c0a48, assign 33fc7f1c, notify c5af3ecb) and ends on offer bb359cab, assign 71499ed4,
-- notify 4cd079f1, keeping the "-- 00781" lines. The order 00739 then 00781 no longer happens: 00781
-- does not know the bodies this one leaves. Rehearsal of the production order (00769 and 00781, then
-- 00739, then 00740): supabase/tests/00739/composite.sh.
-- Plan: docs/superpowers/plans/2026-12-10-scheduled-rides.md
-- Rehearsal: supabase/tests/00739/run.sh
-- ============================================================

SET LOCAL lock_timeout = '5s';

-- 1. The column and the setting. ---------------------------------------------
ALTER TABLE public.rides ADD COLUMN IF NOT EXISTS search_started_at timestamptz;
COMMENT ON COLUMN public.rides.search_started_at IS
  '00739: when the search of a scheduled ride opened (activate_scheduled_rides). NULL for a ride asked for now and for one still waiting for its time.';

INSERT INTO public.platform_config (key, value) VALUES ('scheduled_search_lead_min', '0'::jsonb)
ON CONFLICT (key) DO NOTHING;
-- How long before the search opens support may offer or assign a scheduled ride (decided 2026-12-18).
INSERT INTO public.platform_config (key, value) VALUES ('scheduled_support_early_min', '120'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- 2. The rule and the clock. -------------------------------------------------
-- May drivers be offered this ride? A flag and not the time: the opening is
-- refused while the rider is on another ride (rides_one_active_per_customer),
-- and a time rule would offer a second ride behind that index.
CREATE OR REPLACE FUNCTION public._ride_search_open(p_ride public.rides)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $fn$ SELECT NOT COALESCE(p_ride.is_scheduled, false) OR COALESCE(p_ride.scheduled_notified, false) $fn$;

-- Since when the ride waits for a driver; NULL while its search is closed. A
-- scheduled ride opened before 00739 keeps the clock it had.
CREATE OR REPLACE FUNCTION public._ride_search_started_at(p_ride public.rides)
 RETURNS timestamptz
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $fn$ SELECT CASE WHEN NOT COALESCE(p_ride.is_scheduled, false) THEN p_ride.created_at WHEN NOT COALESCE(p_ride.scheduled_notified, false) THEN NULL ELSE COALESCE(p_ride.search_started_at, GREATEST(p_ride.created_at, p_ride.scheduled_at)) END $fn$;

-- From when support may offer or assign a scheduled ride by hand: scheduled_support_early_min
-- minutes (0..1440) before its search opens, the lead clamped as activate_scheduled_rides does.
-- NULL for a ride asked for now. An accepted ride holds its driver (rides_one_active_per_driver,
-- the busy checks of the offer, the assignment and accept_ride_v2), so the bound keeps that short.
CREATE OR REPLACE FUNCTION public._ride_support_from(p_ride public.rides)
 RETURNS timestamptz
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $fn$ SELECT CASE WHEN COALESCE(p_ride.is_scheduled, false) AND p_ride.scheduled_at IS NOT NULL THEN p_ride.scheduled_at - make_interval(mins => (LEAST(120, GREATEST(0, public.get_platform_config_numeric('scheduled_search_lead_min', 0))) + LEAST(1440, GREATEST(0, public.get_platform_config_numeric('scheduled_support_early_min', 120))))::int) END $fn$;

REVOKE ALL ON FUNCTION public._ride_search_open(public.rides) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ride_support_from(public.rides) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ride_search_started_at(public.rides) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._ride_search_open(public.rides) TO service_role;
GRANT EXECUTE ON FUNCTION public._ride_search_started_at(public.rides) TO service_role;
GRANT EXECUTE ON FUNCTION public._ride_support_from(public.rides) TO service_role;

-- 2b. A ride for later that a driver took holds the rider's slot. -------------
-- Support may assign or offer a scheduled ride before its search opens. Until now the accepted row
-- kept scheduled_notified = false and the one-active-ride index left it out, so the rider could have
-- it and a ride in progress at once, and the app showed the booking. From here a scheduled ride is
-- left out of the index only while it waits for its search ('searching' with the search closed).
-- The index is the atomic rule (two acceptances or an acceptance and a new request at the same time:
-- the second waits and fails); the trigger and the check of the two support functions give the
-- sentence. Guest rides (requester_rides_along false) keep their own slot. Needs 00769.
DO $idx$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.rides'::regclass
                  AND attname = 'requester_rides_along' AND NOT attisdropped) THEN
    RAISE EXCEPTION '00739: rides.requester_rides_along is missing; apply 00769 first';
  END IF;
  DROP INDEX IF EXISTS public.rides_one_active_per_customer_slot;
  CREATE UNIQUE INDEX rides_one_active_per_customer_slot
    ON public.rides (customer_id, requester_rides_along)
    WHERE status = ANY (ARRAY[
      'searching'::public.ride_status, 'accepted'::public.ride_status, 'driver_en_route'::public.ride_status,
      'arrived_at_pickup'::public.ride_status, 'in_progress'::public.ride_status,
      'arrived_at_destination'::public.ride_status])
      AND NOT (status = 'searching'::public.ride_status
               AND COALESCE(is_scheduled, false) AND NOT COALESCE(scheduled_notified, false));
END
$idx$;

-- Does the rider of this ride have another ride of their own (not one booked for a guest) that holds
-- the slot? The same rule as the index.
CREATE OR REPLACE FUNCTION public._rider_has_other_active_ride(p_ride public.rides)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $fn$ SELECT EXISTS (SELECT 1 FROM public.rides o
   WHERE o.customer_id = p_ride.customer_id AND o.id <> p_ride.id
     AND o.requester_rides_along = p_ride.requester_rides_along
     AND o.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
     AND NOT (o.status = 'searching' AND COALESCE(o.is_scheduled, false) AND NOT COALESCE(o.scheduled_notified, false))) $fn$;
REVOKE ALL ON FUNCTION public._rider_has_other_active_ride(public.rides) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._rider_has_other_active_ride(public.rides) TO service_role;

-- The sentence when a driver takes a ride for later while its rider is on another ride
-- (accept_ride_v2 of an early offer, the support assignment, any later path).
CREATE OR REPLACE FUNCTION public.tg_rides_scheduled_take_slot()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
BEGIN
  IF public._rider_has_other_active_ride(NEW) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El pasajero tiene otro viaje en curso. Este viaje programado se puede tomar cuando ese termine.',
      DETAIL = 'rider_has_active_ride';
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.tg_rides_scheduled_take_slot() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER rides_scheduled_take_slot
  BEFORE UPDATE OF status ON public.rides
  FOR EACH ROW
  WHEN (OLD.status = 'searching' AND NEW.status <> 'searching' AND NEW.status <> 'canceled'
        AND NEW.status <> 'completed' AND COALESCE(NEW.is_scheduled, false)
        AND NOT COALESCE(NEW.scheduled_notified, false))
  EXECUTE FUNCTION public.tg_rides_scheduled_take_slot();

-- 3. The live functions, patched in place. -----------------------------------
-- Every text in p_olds must be there p_times[i] times; the result must have p_new_md5.
-- p_alt_bases[k] is another known body (the one 00781 leaves, when it ran first) and p_alt_results[k]
-- what the same edits make of it.
CREATE OR REPLACE FUNCTION pg_temp.m00739_patch(p_fn text, p_old_md5 text, p_new_md5 text,
                                               p_times integer[], p_olds text[], p_news text[],
                                               p_alt_bases text[] DEFAULT '{}', p_alt_results text[] DEFAULT '{}')
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_oid oid := to_regprocedure(p_fn);
  v_md5 text;
  v_def text;
  v_old text;
  v_want text;
  i     integer;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION '00739: % is missing', p_fn;
  END IF;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = p_new_md5 OR v_md5 = ANY (p_alt_results) THEN
    RETURN;  -- already patched
  END IF;
  IF v_md5 = p_old_md5 THEN
    v_want := p_new_md5;
  ELSIF array_position(p_alt_bases, v_md5) IS NOT NULL THEN
    v_want := p_alt_results[array_position(p_alt_bases, v_md5)];
  ELSE
    RAISE EXCEPTION '00739: % has a body this migration does not know (md5 %, expected %)', p_fn, v_md5, p_old_md5;
  END IF;
  v_def := pg_get_functiondef(v_oid);
  FOR i IN 1 .. array_length(p_olds, 1) LOOP
    v_old := p_olds[i];
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> p_times[i] THEN
      RAISE EXCEPTION '00739: % does not have text % exactly % time(s)', p_fn, i, p_times[i];
    END IF;
    v_def := replace(v_def, v_old, p_news[i]);
  END LOOP;
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 IS DISTINCT FROM v_want THEN
    RAISE EXCEPTION '00739: % was patched to md5 %, expected %', p_fn, v_md5, v_want;
  END IF;
END
$function$;

-- 3a. The dispatch.
-- On the body 00753 leaves: its ten-minute window gives way to the opened search, so a ride whose
-- search opens scheduled_search_lead_min minutes early (00740: 20) is offered from that moment.
SELECT pg_temp.m00739_patch('public.dispatch_ride(uuid,integer)',
  '6ac19b4d0e78d2d52ea6dce74d4665f9', 'e8e31b6d01bb285d9409b87ab7605f03', ARRAY[1, 1],
  ARRAY[E'  -- 00753: all entry points share activate_scheduled_rides'' ten-minute window.\n'
        || E'  IF COALESCE(v_ride.is_scheduled,false) AND (v_ride.scheduled_at IS NULL OR v_ride.scheduled_at > now() + interval ''10 minutes'') THEN\n'
        || E'    RETURN jsonb_build_object(''success'',true,''offers_created'',0,''deferred'',''scheduled'',\n'
        || E'                              ''dispatch_round'',v_ride.dispatch_round);\n'
        || E'  END IF;\n',
        'v_ride.created_at > now() - make_interval('],
  ARRAY[E'  -- 00739: a scheduled ride is offered only once activate_scheduled_rides opened its search\n'
        || E'  -- (it replaces the ten-minute window of 00753).\n'
        || E'  IF NOT public._ride_search_open(v_ride) THEN\n'
        || E'    RETURN jsonb_build_object(''success'', true, ''offers_created'', 0,\n'
        || E'                              ''dispatch_round'', v_ride.dispatch_round,\n'
        || E'                              ''deferred'', ''scheduled_not_due'');\n'
        || E'  END IF;\n',
        'public._ride_search_started_at(v_ride) > now() - make_interval(']);

SELECT pg_temp.m00739_patch('public.dispatch_searching_rides_for_driver(uuid)',
  '5bb66ef3d51603259b1e39b8f830c806', '6a2f712053d274631e177ee4145ec5f2', ARRAY[1],
  ARRAY[E'    WHERE status = ''searching''\n'],
  ARRAY[E'    WHERE status = ''searching''\n      AND public._ride_search_open(rides)  -- 00739\n']);

SELECT pg_temp.m00739_patch('public.retry_dispatch_expired_rides()',
  '1782a21256deceb7288892daae968729', '1899600ae2d9e21ebd30f4b7483b1137', ARRAY[1],
  ARRAY[E'    WHERE status = ''searching''\n'],
  ARRAY[E'    WHERE status = ''searching''\n      AND public._ride_search_open(rides)  -- 00739\n']);

SELECT pg_temp.m00739_patch('public.activate_scheduled_rides()',
  '4ccac5902f86f94f4b4b4d3d2a7743e1', '0ff79fd76f372e4e333cf8e3e665368d', ARRAY[1, 1, 1],
  ARRAY[E'  v_activated INTEGER := 0;\n',
        'NOW() + interval ''10 minutes''',
        'UPDATE rides SET scheduled_notified = true WHERE id = v_ride.id;'],
  ARRAY[E'  v_activated INTEGER := 0;\n'
        || E'  -- 00739: how long before its time a ride starts looking for a driver.\n'
        || E'  v_lead INTERVAL := make_interval(mins => LEAST(120, GREATEST(0,\n'
        || E'    public.get_platform_config_numeric(''scheduled_search_lead_min'', 0)))::int);\n',
        'NOW() + v_lead',
        'UPDATE rides SET scheduled_notified = true, search_started_at = now() WHERE id = v_ride.id;  -- 00739']);

-- 3b. "Conectate" to offline drivers: from the start of the search.
SELECT pg_temp.m00739_patch('public.notify_offline_drivers_for_searching_rides()',
  '169dbc8b959c8366565eca55a08ab6fc', 'fdfce805ae305a0e4e545afc3e5ea4a1', ARRAY[1, 1],
  ARRAY[E'      AND r.created_at <= now() - make_interval(secs => v_after_s)\n'
        || E'      AND NOT (COALESCE(r.is_scheduled, false) AND r.scheduled_at IS NOT NULL AND r.scheduled_at > now())\n',
        E'          AND r2.created_at <= now() - make_interval(secs => v_after_s)\n'
        || E'          AND NOT (COALESCE(r2.is_scheduled, false) AND r2.scheduled_at IS NOT NULL AND r2.scheduled_at > now())\n'],
  ARRAY[E'      AND public._ride_search_started_at(r) <= now() - make_interval(secs => v_after_s)  -- 00739\n',
        E'          AND public._ride_search_started_at(r2) <= now() - make_interval(secs => v_after_s)  -- 00739\n'],
  ARRAY['c5af3ecbb9eb15cc1e1eae38ab0d0d03'], ARRAY['4cd079f1748e2e78648c2a8b4a64456b']);  -- after 00781

-- 3c. Support: the alerts, the list, the page, the manual offer and assignment.
SELECT pg_temp.m00739_patch('public.notify_support_waiting_rides()',
  '141a09e7e6a5e09dd03caee251ecb874', 'dedad26b2bf29f83e02021ba23472efd', ARRAY[5],
  ARRAY['GREATEST(r.created_at, r.scheduled_at)'], ARRAY['public._ride_search_started_at(r)']);
SELECT pg_temp.m00739_patch('public.admin_support_waiting_rides_v2()',
  '641b1d41d25edc88c172efce823953e2', '94eae699cea4a73aa63cc03bc8c87356', ARRAY[5],
  ARRAY['GREATEST(r.created_at, r.scheduled_at)'], ARRAY['public._ride_search_started_at(r)']);
SELECT pg_temp.m00739_patch('public._support_alert_text(uuid,text)',
  'ac6b21fefbdce73a32ce41d25dd775ec', '2c4e3e59f85772f6ae18b072eec87f19', ARRAY[1],
  ARRAY['GREATEST(r.created_at, r.scheduled_at)'], ARRAY['public._ride_search_started_at(r)']);
SELECT pg_temp.m00739_patch('public._support_help_email(uuid)',
  'b4715316e8e4eb6e16d7f47cad1fc587', '0855cc8583edf90c0a7ee3c26bdca860', ARRAY[1],
  ARRAY['GREATEST(r.created_at, r.scheduled_at)'], ARRAY['public._ride_search_started_at(r)']);
-- On the body 00738 leaves.
-- The page also gets the hour of a ride for later and from when support may take it (job 2).
SELECT pg_temp.m00739_patch('public.admin_ride_assist_context(uuid)',
  '07ab8b825a75a5630efbc453430f72e8', '014a632ef8f1cbd82a5863ebb088eeaf', ARRAY[1, 1],
  ARRAY['GREATEST(v_ride.created_at, v_ride.scheduled_at)', E'''created_at'', v_ride.created_at,'],
  ARRAY['public._ride_search_started_at(v_ride)',
        E'''created_at'', v_ride.created_at,\n'
        || E'      ''scheduled_at'', CASE WHEN COALESCE(v_ride.is_scheduled, false) THEN v_ride.scheduled_at END,  -- 00739\n'
        || E'      ''search_open'', public._ride_search_open(v_ride),\n'
        || E'      ''support_from'', public._ride_support_from(v_ride),']);
-- Before: from the ride's time. Now from scheduled_support_early_min minutes before its search opens
-- (on the bodies 00753 leaves). The assignment's push says the hour of a ride for later.
SELECT pg_temp.m00739_patch('public.admin_offer_ride_to_driver(uuid,uuid)',
  '1ad34cdaf337de25bcaab755cf3b1b7d', '36a04b119c44fcdaffa316d20f90b84a', ARRAY[1, 1],
  ARRAY['v_ride.scheduled_at IS NOT NULL AND v_ride.scheduled_at > now() THEN', E'RETURN jsonb_build_object(''error'', ''scheduled_not_due'', ''scheduled_at'', v_ride.scheduled_at);\n  END IF;\n'],
  ARRAY[E'v_ride.scheduled_at IS NOT NULL AND v_ride.scheduled_at > now()\n     AND NOT public._ride_search_open(v_ride)\n     AND (now() < public._ride_support_from(v_ride)  -- 00739: with no margin, only once the search opened\n          OR public.get_platform_config_numeric(''scheduled_support_early_min'', 120) <= 0) THEN', E'RETURN jsonb_build_object(''error'', ''scheduled_not_due'', ''scheduled_at'', v_ride.scheduled_at,\n                              ''support_from'', public._ride_support_from(v_ride));  -- 00739\n  END IF;\n'
        || E'  -- 00739: taken before its search opens, the ride holds the rider''s slot; not while they are on another ride.\n'
        || E'  IF NOT public._ride_search_open(v_ride) AND public._rider_has_other_active_ride(v_ride) THEN\n'
        || E'    RETURN jsonb_build_object(''error'', ''rider_busy'');\n'
        || E'  END IF;\n'],
  ARRAY['849c0a485ed366f16f4462b962e38659'], ARRAY['bb359cab986b094fbc92888df330af6a']);  -- after 00781
SELECT pg_temp.m00739_patch('public.admin_assign_ride_to_driver(uuid,uuid,text)',
  'f5e0a0a60d22890ed01e7559e8d51da0', 'd4f1fabc8cf76bf1be10009fa509953b', ARRAY[1, 1, 1, 1],
  ARRAY['v_ride.scheduled_at IS NOT NULL AND v_ride.scheduled_at > now() THEN', E'RETURN jsonb_build_object(''error'', ''scheduled_not_due'', ''scheduled_at'', v_ride.scheduled_at);\n  END IF;\n', E'''body'', ''Recogida: ''', E'  EXCEPTION WHEN unique_violation THEN\n'],
  ARRAY[E'v_ride.scheduled_at IS NOT NULL AND v_ride.scheduled_at > now()\n     AND NOT public._ride_search_open(v_ride)\n     AND (now() < public._ride_support_from(v_ride)  -- 00739: with no margin, only once the search opened\n          OR public.get_platform_config_numeric(''scheduled_support_early_min'', 120) <= 0) THEN', E'RETURN jsonb_build_object(''error'', ''scheduled_not_due'', ''scheduled_at'', v_ride.scheduled_at,\n                              ''support_from'', public._ride_support_from(v_ride));  -- 00739\n  END IF;\n'
        || E'  -- 00739: taken before its search opens, the ride holds the rider''s slot; not while they are on another ride.\n'
        || E'  IF NOT public._ride_search_open(v_ride) AND public._rider_has_other_active_ride(v_ride) THEN\n'
        || E'    RETURN jsonb_build_object(''error'', ''rider_busy'');\n'
        || E'  END IF;\n', E'''body'', CASE WHEN v_ride.scheduled_at > now() THEN ''Para las ''  -- 00739: a ride for later says its hour\n'
        || E'                    || to_char(v_ride.scheduled_at AT TIME ZONE public.cuba_tz(v_ride.scheduled_at), ''FMHH12:MI'')\n'
        || E'                    || CASE WHEN extract(hour FROM v_ride.scheduled_at AT TIME ZONE public.cuba_tz(v_ride.scheduled_at)) < 12\n'
        || E'                            THEN '' a. m.'' ELSE '' p. m.'' END || '' (hora de Cuba). '' ELSE '''' END\n'
        || E'                  || ''Recogida: ''',
        E'  EXCEPTION WHEN unique_violation THEN\n'
        || E'    IF SQLERRM LIKE ''%rides_one_active_per_customer%'' THEN  -- 00739: the rider''s slot, not the driver\n'
        || E'      RETURN jsonb_build_object(''error'', ''rider_busy'');\n'
        || E'    END IF;\n'],
  ARRAY['33fc7f1c5ee2cc4d9962381872afaad2'], ARRAY['71499ed45801a9d1fa7f3140ef9b4691']);  -- after 00781

-- 3d. "Sin chofer" and the automatic apology.
SELECT pg_temp.m00739_patch('public._missed_rider_summary(uuid)',
  '000c363a587e56216be9c32362144bf5', 'bce7b2e283f1ff68f6565d9036aa00c1', ARRAY[1],
  ARRAY['GREATEST(r.created_at, COALESCE(r.scheduled_at, r.created_at))'], ARRAY['public._ride_search_started_at(r)']);
SELECT pg_temp.m00739_patch('public.grant_missed_ride_apologies()',
  '3f4714fd9cee90970bddbff000a7ab0f', '9898fe15d11b1baaff4b7d6387f8c7dd', ARRAY[1],
  ARRAY['GREATEST(r.created_at, COALESCE(r.scheduled_at, r.created_at))'], ARRAY['public._ride_search_started_at(r)']);

-- 3e. "Sube tu oferta".
SELECT pg_temp.m00739_patch('public._fare_raise_error(public.rides,integer,integer)',
  'c799c32e30980023c2cf0463d6d04fbf', '0427e6a3b810e80c9c74a1df3a3ed579', ARRAY[1, 1],
  ARRAY['(COALESCE(p_ride.is_scheduled, false) AND p_ride.scheduled_at IS NOT NULL AND p_ride.scheduled_at > now())',
        'GREATEST(p_ride.created_at, COALESCE(p_ride.scheduled_at, p_ride.created_at))'],
  ARRAY['NOT public._ride_search_open(p_ride)', 'public._ride_search_started_at(p_ride)']);

-- 3f. The generic "Tu viaje fue cancelado" gives way to the notice of section 5.
SELECT pg_temp.m00739_patch('public.notify_ride_status_change()',
  '77b86ba35c66e0b7d75f1dfd7a4d4277', 'eefb6e1502eac914e34cc84fdb280dc3', ARRAY[1],
  ARRAY[E'      ELSE\n        v_recipient_id := NEW.customer_id;\n        v_title := ''Viaje cancelado'';\n'],
  ARRAY[E'      ELSE\n'
        || E'        -- 00739: notify_scheduled_ride_riders tells this one, with the reason.\n'
        || E'        IF NEW.is_scheduled AND NEW.driver_id IS NULL AND NEW.cancellation_reason = ''searching_abandoned'' THEN\n'
        || E'          RETURN NEW;\n'
        || E'        END IF;\n'
        || E'        v_recipient_id := NEW.customer_id;\n        v_title := ''Viaje cancelado'';\n']);

-- 4. How far ahead a client may schedule. ------------------------------------
-- Runs after rides_normalize_scheduling (triggers fire by name). The same limits
-- as SCHEDULE_MIN_ADVANCE_MIN and SCHEDULE_MAX_ADVANCE_DAYS (@tricigo/utils);
-- the 2 minutes are the time between choosing the hour and confirming.
CREATE OR REPLACE FUNCTION public.tg_rides_schedule_window()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  c_min_advance CONSTANT interval := interval '30 minutes';
  c_max_advance CONSTANT interval := interval '7 days';
BEGIN
  NEW.search_started_at := NULL;  -- only activate_scheduled_rides opens a search
  IF NEW.scheduled_at IS NULL OR current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.scheduled_at < now() + c_min_advance - interval '2 minutes' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Programa el viaje con al menos 30 minutos de anticipación.',
      DETAIL = 'schedule_too_soon';
  END IF;
  IF NEW.scheduled_at > now() + c_max_advance + interval '2 minutes' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Puedes programar un viaje hasta con 7 días de anticipación.',
      DETAIL = 'schedule_too_far';
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.tg_rides_schedule_window() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER rides_schedule_window
  BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_schedule_window();

-- 5. The two notices to the rider. -------------------------------------------
-- One row per ride and kind, written together with the rider's inbox row.
CREATE TABLE IF NOT EXISTS public.scheduled_ride_notices (
  ride_id    uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('late', 'canceled')),
  user_id    uuid NOT NULL,
  title      text NOT NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- The push: how many requests, the last one, and when it stopped mattering.
  attempts   smallint NOT NULL DEFAULT 0,
  request_id bigint,
  tried_at   timestamptz,
  settled_at timestamptz,
  PRIMARY KEY (ride_id, kind)
);
CREATE INDEX IF NOT EXISTS scheduled_ride_notices_unsettled ON public.scheduled_ride_notices (created_at) WHERE settled_at IS NULL;
ALTER TABLE public.scheduled_ride_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scheduled_ride_notices FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scheduled_ride_notices TO service_role;

CREATE OR REPLACE FUNCTION public.notify_scheduled_ride_riders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  c_max_attempts CONSTANT smallint := 3;
  v_key     text;
  v_rec     record;
  v_at      timestamp;
  v_hour    text;
  v_title   text;
  v_body    text;
  v_request bigint;
  v_written integer := 0;
  v_sent    integer := 0;
  v_failed  integer := 0;
  v_error   text;
BEGIN
  -- 1. The notice, in the rider's inbox.
  FOR v_rec IN
    SELECT r.id, r.customer_id, r.scheduled_at, COALESCE(r.scheduled_notified, false) AS searched, k.kind
      FROM rides r
      CROSS JOIN LATERAL (SELECT CASE WHEN r.status = 'searching' THEN 'late' ELSE 'canceled' END AS kind) k
     WHERE r.is_scheduled
       AND r.driver_id IS NULL
       AND r.customer_id IS NOT NULL
       AND r.scheduled_at <= now()
       AND r.scheduled_at > now() - interval '6 hours'
       -- "Still looking" only after looking for a while: the search may open at the hour itself.
       AND ((r.status = 'searching' AND public._ride_search_started_at(r) <= now() - interval '5 minutes')
            OR (r.status = 'canceled' AND r.cancellation_reason = 'searching_abandoned'
                AND r.canceled_at > now() - interval '1 hour'))
       AND NOT EXISTS (SELECT 1 FROM scheduled_ride_notices n WHERE n.ride_id = r.id AND n.kind = k.kind)
     ORDER BY r.scheduled_at, r.id
     LIMIT 50
  LOOP
    BEGIN
      v_at   := v_rec.scheduled_at AT TIME ZONE public.cuba_tz(v_rec.scheduled_at);
      v_hour := to_char(v_at, 'FMHH12:MI') || CASE WHEN extract(hour FROM v_at) < 12 THEN ' a. m.' ELSE ' p. m.' END;
      IF v_rec.kind = 'late' THEN
        v_title := 'Todavía buscamos conductor';
        v_body  := 'Tu viaje de las ' || v_hour || ' aún no tiene conductor. Seguimos buscando unos minutos más. '
                   || 'Puedes cancelarlo gratis.';
      ELSIF v_rec.searched THEN
        v_title := 'No encontramos conductor';
        v_body  := 'Cancelamos tu viaje de las ' || v_hour || ' porque ningún conductor lo tomó a tiempo. '
                   || 'Puedes pedirlo de nuevo.';
      ELSE
        -- The search never opened: the rider was on another ride the whole time.
        v_title := 'Cancelamos tu viaje programado';
        v_body  := 'A las ' || v_hour || ' tenías otro viaje en curso, así que no buscamos conductor. '
                   || 'Puedes pedirlo de nuevo.';
      END IF;

      INSERT INTO scheduled_ride_notices (ride_id, kind, user_id, title, body)
      VALUES (v_rec.id, v_rec.kind, v_rec.customer_id, v_title, v_body)
      ON CONFLICT DO NOTHING;
      CONTINUE WHEN NOT FOUND;  -- another run wrote it
      INSERT INTO notifications (user_id, type, title, body, data)
      VALUES (v_rec.customer_id, 'ride', v_title, v_body,
              jsonb_build_object('type', 'ride', 'ride_id', v_rec.id::text, 'event', 'scheduled_' || v_rec.kind));
      v_written := v_written + 1;
    EXCEPTION WHEN OTHERS THEN
      -- This ride only: both rows are undone and the next run tries again.
      v_failed := v_failed + 1;
      v_error  := 'ride ' || v_rec.id || ': ' || SQLSTATE || ' ' || SQLERRM;
      RAISE WARNING '[scheduled_notice] not written, %', v_error;
    END;
  END LOOP;

  -- 2. The push. cron_http_post only queues a request, so a notice is settled by what it answered:
  -- a 2xx, unless every phone refused the push; too old or too many tries; or a ride that moved on.
  UPDATE scheduled_ride_notices n SET settled_at = now()
   WHERE n.settled_at IS NULL
     AND (n.created_at < now() - interval '15 minutes'
          OR (n.attempts >= c_max_attempts AND n.tried_at <= now() - interval '1 minute')
          OR EXISTS (SELECT 1 FROM net._http_response h
                      WHERE h.id = n.request_id AND h.status_code BETWEEN 200 AND 299
                        AND COALESCE(h.content, '') !~ '"sent":0,"failed":[1-9]')
          OR (n.kind = 'late' AND NOT EXISTS (SELECT 1 FROM rides r
                                               WHERE r.id = n.ride_id AND r.status = 'searching')));

  FOR v_rec IN
    SELECT n.ride_id, n.kind, n.user_id, n.title, n.body
      FROM scheduled_ride_notices n
     WHERE n.settled_at IS NULL
       AND n.attempts < c_max_attempts
       AND (n.request_id IS NULL
            OR n.tried_at <= now() - interval '1 minute'
            OR EXISTS (SELECT 1 FROM net._http_response h WHERE h.id = n.request_id))
     ORDER BY n.created_at, n.ride_id
     LIMIT 50
     FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      v_key := COALESCE(v_key, get_service_role_key());
      IF COALESCE(v_key, '') = '' THEN
        RAISE EXCEPTION 'no service role key in the vault';
      END IF;
      v_request := cron_http_post('scheduled-ride-notice',
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object('Content-Type', 'application/json',
                                      'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
        body    := jsonb_build_object(
                     'user_id', v_rec.user_id::text,
                     'title', v_rec.title,
                     'body', v_rec.body,
                     'category', 'ride',
                     'push_only', true,
                     'data', jsonb_build_object('type', 'ride', 'ride_id', v_rec.ride_id::text,
                                                'event', 'scheduled_' || v_rec.kind)));
      UPDATE scheduled_ride_notices SET attempts = attempts + 1, request_id = v_request, tried_at = now()
       WHERE ride_id = v_rec.ride_id AND kind = v_rec.kind;
      v_sent := v_sent + 1;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      v_error  := 'ride ' || v_rec.ride_id || ': ' || SQLSTATE || ' ' || SQLERRM;
      RAISE WARNING '[scheduled_notice] push not queued, %', v_error;
    END;
  END LOOP;

  -- Nothing worked: fail the run, so check_cron_sql_failures reports it. Never in a run that wrote a
  -- notice, because failing would undo it; if the push keeps failing, the next run fails.
  IF v_failed > 0 AND v_sent = 0 AND v_written = 0 THEN
    RAISE EXCEPTION 'notify_scheduled_ride_riders: % failed and nothing went out, last error: %', v_failed, v_error;
  END IF;
  RETURN v_sent;
END;
$fn$;
REVOKE ALL ON FUNCTION public.notify_scheduled_ride_riders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_scheduled_ride_riders() TO service_role;

-- The notices are kept 30 days, to look into a complaint. Nothing reads a row for longer than 6 hours:
-- a ride whose hour is older gets no notice, so deleting its row writes none again. An unsettled row
-- stays: the run above settles it within minutes. No handler: a failure fails the run, which is what
-- check_cron_sql_failures reads.
CREATE OR REPLACE FUNCTION public.prune_scheduled_ride_notices(p_batch integer DEFAULT 5000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  c_keep    CONSTANT interval := interval '30 days';
  v_deleted integer;
BEGIN
  IF COALESCE(p_batch, 0) < 1 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'prune_scheduled_ride_notices: the batch must be at least 1';
  END IF;
  DELETE FROM scheduled_ride_notices WHERE (ride_id, kind) IN (
    SELECT n.ride_id, n.kind FROM scheduled_ride_notices n
     WHERE n.settled_at < now() - c_keep
     ORDER BY n.settled_at, n.ride_id, n.kind
     LIMIT p_batch);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$fn$;
REVOKE ALL ON FUNCTION public.prune_scheduled_ride_notices(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_scheduled_ride_notices(integer) TO service_role;

-- cron.schedule with a name replaces the job of that name. The opening ran every 5 minutes.
SELECT cron.schedule('activate-scheduled-rides', '* * * * *', 'SELECT public.activate_scheduled_rides();');
SELECT cron.schedule('notify-scheduled-ride-riders', '* * * * *', 'SELECT public.notify_scheduled_ride_riders();');
SELECT cron.schedule('prune-scheduled-ride-notices', '37 3 * * *', 'SELECT public.prune_scheduled_ride_notices();');

-- 6. Canceling for free. ------------------------------------------------------
-- The detail of a scheduled ride says that canceling is free. It is while the ride looks for a driver;
-- once one took it, cancel_ride can lower the rider's stars. The screen can be old, and a driver can
-- accept while the question is open, so the promise is checked here: the lock waits for an acceptance
-- in flight and reads what it left. cancel_ride locks the same row and does the rest.
CREATE OR REPLACE FUNCTION public.cancel_scheduled_ride(p_ride_id uuid, p_reason text DEFAULT 'rider_canceled')
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_status text;
BEGIN
  SELECT r.status::text INTO v_status FROM rides r
   WHERE r.id = p_ride_id AND r.customer_id = auth.uid()
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'ride_not_found');
  END IF;
  -- A closed ride goes on to cancel_ride, which answers ride_already_closed.
  IF v_status NOT IN ('searching', 'canceled', 'completed') THEN
    PERFORM log_rpc_attempt('cancel_scheduled_ride', auth.uid(), p_ride_id, 'ride_changed',
                            jsonb_build_object('status', v_status));
    RETURN jsonb_build_object('error', 'ride_changed', 'status', v_status);
  END IF;
  RETURN cancel_ride(p_ride_id, p_reason);
END;
$fn$;
REVOKE ALL ON FUNCTION public.cancel_scheduled_ride(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_scheduled_ride(uuid, text) TO authenticated, service_role;

-- 7. Checks. -----------------------------------------------------------------
DO $check$
DECLARE
  v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.dispatch_ride(uuid,integer)', 'public.activate_scheduled_rides()',
    'public.retry_dispatch_expired_rides()', 'public.dispatch_searching_rides_for_driver(uuid)',
    'public.notify_scheduled_ride_riders()', 'public.prune_scheduled_ride_notices(integer)',
    'public._ride_search_open(public.rides)', 'public._ride_search_started_at(public.rides)',
    'public._ride_support_from(public.rides)', 'public._rider_has_other_active_ride(public.rides)',
    'public.tg_rides_scheduled_take_slot()']
  LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00739: a client can execute %', v_fn;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.cancel_scheduled_ride(uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.cancel_scheduled_ride(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00739: cancel_scheduled_ride must be for signed-in riders only';
  END IF;
  IF to_regprocedure('public.cancel_ride(uuid,text)') IS NULL THEN
    RAISE EXCEPTION '00739: cancel_ride(uuid, text) is missing: cancel_scheduled_ride needs it';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.rides'::regclass AND t.tgname = 'rides_normalize_scheduling'
              AND t.tgname COLLATE "C" > 'rides_schedule_window' COLLATE "C") THEN
    RAISE EXCEPTION '00739: rides_normalize_scheduling must fire before rides_schedule_window';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'activate-scheduled-rides' AND active) THEN
    RAISE EXCEPTION '00739: the job activate-scheduled-rides is missing or inactive: no scheduled ride would ever search';
  END IF;
  IF has_table_privilege('anon', 'public.scheduled_ride_notices', 'SELECT')
     OR has_table_privilege('authenticated', 'public.scheduled_ride_notices', 'SELECT') THEN
    RAISE EXCEPTION '00739: a client can read scheduled_ride_notices';
  END IF;
END
$check$;
