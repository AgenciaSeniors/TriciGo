-- Checks of the 00726 rehearsal. Each check that does not hold inserts into rehearsal._t_fail.
-- Without the migration the new functions are missing and T0 fails, so `run.sh none` fails.
CREATE OR REPLACE FUNCTION rehearsal._t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;

DO $t0$
BEGIN
  PERFORM rehearsal._t('T0 driver_cancel_ride exists', to_regprocedure('public.driver_cancel_ride(uuid,text,text,text,integer)') IS NOT NULL);
  PERFORM rehearsal._t('T0 driver_cancellations exists', to_regclass('public.driver_cancellations') IS NOT NULL);
END $t0$;

-- Runs one statement as a signed-in user (role authenticated, auth.uid() = p_uid; NULL = anon).
-- An error comes back as {sqlstate, message, detail}.
CREATE OR REPLACE FUNCTION rehearsal.as_user(p_uid uuid, p_sql text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE v jsonb; v_state text; v_msg text; v_detail text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true);
  IF p_uid IS NULL THEN SET LOCAL ROLE anon; ELSE SET LOCAL ROLE authenticated; END IF;
  EXECUTE p_sql INTO v;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN jsonb_build_object('sqlstate', v_state, 'message', v_msg, 'detail', v_detail);
END $$;

-- A ride of customer C with driver p_driver, accepted p_accepted ago, in p_status.
CREATE OR REPLACE FUNCTION rehearsal.mk_ride(p_id uuid, p_driver uuid, p_status text, p_accepted interval,
  p_arrived interval DEFAULT NULL, p_pickup interval DEFAULT NULL, p_service text DEFAULT 'moto_standard') RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.rides (id, customer_id, driver_id, service_type, status, pickup_location, dropoff_location,
    accepted_at, driver_arrived_at, pickup_at)
  VALUES (p_id, '00000000-0000-0000-0000-0000000000c1', p_driver, p_service, p_status::public.ride_status,
    ST_SetSRID(ST_MakePoint(-82.3600, 23.1300), 4326)::geography,
    ST_SetSRID(ST_MakePoint(-82.3800, 23.1400), 4326)::geography,
    now() - p_accepted, now() - p_arrived, now() - p_pickup);
$$;

-- Without the migration the table is missing: skip the rest (T0 already failed).
SELECT to_regclass('public.driver_cancellations') IS NOT NULL AS has_table \gset
\if :has_table
CREATE OR REPLACE FUNCTION rehearsal.dc(p_ride uuid) RETURNS public.driver_cancellations
LANGUAGE sql AS $$ SELECT * FROM public.driver_cancellations WHERE ride_id = p_ride $$;

-- People. C customer, X another customer, A admin, O operator, M marketing, D1..D6 drivers.
INSERT INTO public.users (id, full_name, role) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'Cliente Uno', 'customer'),
  ('00000000-0000-0000-0000-0000000000c2', 'Cliente Dos', 'customer'),
  ('00000000-0000-0000-0000-0000000000a1', 'Admin', 'admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'Operadora', 'operator'),
  ('00000000-0000-0000-0000-0000000000a3', 'Marketing', 'marketing'),
  ('00000000-0000-0000-0000-0000000000d1', 'Conductor Uno', 'driver'),
  ('00000000-0000-0000-0000-0000000000d2', 'Conductor Dos', 'driver'),
  ('00000000-0000-0000-0000-0000000000d3', 'Conductor Tres', 'driver'),
  ('00000000-0000-0000-0000-0000000000d4', 'Conductor Cuatro', 'driver'),
  ('00000000-0000-0000-0000-0000000000d5', 'Conductor Cinco', 'driver'),
  ('00000000-0000-0000-0000-0000000000d6', 'Conductor Seis', 'driver');
-- Near the pickup (about 40 m): D1, D2, D3, D5. Far (about 2 km): D4, D6.
INSERT INTO public.driver_profiles (id, user_id, current_location) VALUES
  ('00000000-0000-0000-0000-00000000dd01', '00000000-0000-0000-0000-0000000000d1', ST_SetSRID(ST_MakePoint(-82.3603, 23.1302), 4326)::geography),
  ('00000000-0000-0000-0000-00000000dd02', '00000000-0000-0000-0000-0000000000d2', ST_SetSRID(ST_MakePoint(-82.3603, 23.1302), 4326)::geography),
  ('00000000-0000-0000-0000-00000000dd03', '00000000-0000-0000-0000-0000000000d3', ST_SetSRID(ST_MakePoint(-82.3603, 23.1302), 4326)::geography),
  ('00000000-0000-0000-0000-00000000dd04', '00000000-0000-0000-0000-0000000000d4', ST_SetSRID(ST_MakePoint(-82.3400, 23.1300), 4326)::geography),
  ('00000000-0000-0000-0000-00000000dd05', '00000000-0000-0000-0000-0000000000d5', ST_SetSRID(ST_MakePoint(-82.3603, 23.1302), 4326)::geography),
  ('00000000-0000-0000-0000-00000000dd06', '00000000-0000-0000-0000-0000000000d6', ST_SetSRID(ST_MakePoint(-82.3400, 23.1300), 4326)::geography),
  ('00000000-0000-0000-0000-00000000dd07', '00000000-0000-0000-0000-0000000000a2', ST_SetSRID(ST_MakePoint(-82.3400, 23.1300), 4326)::geography);
INSERT INTO public.vehicles (driver_id, type)
SELECT id, 'moto' FROM public.driver_profiles WHERE id::text LIKE '%dd0_';

DO $t$
DECLARE
  C  uuid := '00000000-0000-0000-0000-0000000000c1';
  X  uuid := '00000000-0000-0000-0000-0000000000c2';
  A  uuid := '00000000-0000-0000-0000-0000000000a1';
  O  uuid := '00000000-0000-0000-0000-0000000000a2';
  M  uuid := '00000000-0000-0000-0000-0000000000a3';
  U1 uuid := '00000000-0000-0000-0000-0000000000d1';
  U2 uuid := '00000000-0000-0000-0000-0000000000d2';
  U3 uuid := '00000000-0000-0000-0000-0000000000d3';
  U4 uuid := '00000000-0000-0000-0000-0000000000d4';
  U5 uuid := '00000000-0000-0000-0000-0000000000d5';
  U6 uuid := '00000000-0000-0000-0000-0000000000d6';
  D1 uuid := '00000000-0000-0000-0000-00000000dd01';
  D2 uuid := '00000000-0000-0000-0000-00000000dd02';
  D3 uuid := '00000000-0000-0000-0000-00000000dd03';
  D4 uuid := '00000000-0000-0000-0000-00000000dd04';
  D5 uuid := '00000000-0000-0000-0000-00000000dd05';
  D6 uuid := '00000000-0000-0000-0000-00000000dd06';
  D7 uuid := '00000000-0000-0000-0000-00000000dd07';
  v  jsonb;
  d  public.driver_cancellations;
  n  int;
  ids uuid[];
BEGIN
  IF to_regprocedure('public.driver_cancel_ride(uuid,text,text,text,integer)') IS NULL THEN RETURN; END IF;

  -- Permissions.
  PERFORM rehearsal._t('P1 anon cannot execute driver_cancel_ride',
    NOT has_function_privilege('anon', 'public.driver_cancel_ride(uuid,text,text,text,integer)', 'EXECUTE'));
  PERFORM rehearsal._t('P2 clients cannot read driver_cancellations',
    NOT has_table_privilege('authenticated', 'public.driver_cancellations', 'SELECT'));
  PERFORM rehearsal._t('P3 clients cannot execute the assessment',
    NOT has_function_privilege('authenticated', 'public._driver_cancellation_assess(public.rides,text)', 'EXECUTE'));

  -- History: the driver cancellation from before 00726.
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f0009');
  PERFORM rehearsal._t('H1 a past driver cancellation is copied as history',
    d.kind = 'history' AND NOT d.counted AND d.reason_code = 'other' AND d.from_status = 'driver_en_route'
    AND d.pause_until IS NULL AND d.seconds_since_accept = 300, row_to_json(d)::text);

  -- A pending offer of D1 on a searching ride, to see it expire when D1 is paused.
  INSERT INTO public.rides (id, customer_id, status, pickup_location, dropoff_location)
  VALUES ('00000000-0000-0000-0000-0000000f0000', X, 'searching',
    ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography, ST_SetSRID(ST_MakePoint(-82.38, 23.14), 4326)::geography);
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, expires_at)
  VALUES ('00000000-0000-0000-0000-0000000f0000', D1, now() + interval '1 minute');

  -- S1: D1 cancels 30 s after accepting: grace.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0001', D1, 'accepted', interval '30 seconds');
  v := rehearsal.as_user(U1, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0001', 'too_far', NULL)$q$);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f0001');
  PERFORM rehearsal._t('S1 cancel succeeds', (v->>'success')::boolean, v::text);
  PERFORM rehearsal._t('S1 grace, not counted, no pause',
    d.kind = 'grace' AND NOT d.counted AND d.pause_until IS NULL AND d.from_status = 'accepted', row_to_json(d)::text);
  PERFORM rehearsal._t('S1 the new reason code is stored',
    (SELECT cancellation_reason_code FROM public.rides WHERE id = '00000000-0000-0000-0000-0000000f0001') = 'too_far');
  PERFORM rehearsal._t('S1 the answer carries the driver cancellation',
    v->'driver_cancellation'->>'kind' = 'grace', v::text);
  PERFORM rehearsal._t('S1 D1 is not paused', NOT public._driver_offers_paused(D1));

  -- S2: D1 cancels quickly again (old app path, cancel_ride): the 2nd quick one counts.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0002', D1, 'accepted', interval '20 seconds');
  v := rehearsal.as_user(U1, $q$SELECT public.cancel_ride('00000000-0000-0000-0000-0000000f0002', 'changed_plans')$q$);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f0002');
  PERFORM rehearsal._t('S2 quick_repeat counts as strike 1 with 15 min',
    d.kind = 'quick_repeat' AND d.counted AND d.strike = 1 AND d.pause_minutes = 15
    AND d.pause_until = now() + interval '15 minutes', row_to_json(d)::text);
  PERFORM rehearsal._t('S2 D1 is paused', public._driver_offers_paused(D1));
  PERFORM rehearsal._t('S2 D1 pending offer expired',
    (SELECT status = 'expired' AND expires_at <= now() FROM public.ride_offers
      WHERE ride_id = '00000000-0000-0000-0000-0000000f0000' AND driver_profile_id = D1));
  SELECT array_agg(f.id) INTO ids FROM public.find_best_drivers(23.13, -82.36, 'moto_standard', 0, 50000) f;
  PERFORM rehearsal._t('S2 find_best_drivers leaves D1 out', NOT (D1 = ANY (ids)), ids::text);
  PERFORM rehearsal._t('S2 find_best_drivers keeps D2 and D3', D2 = ANY (ids) AND D3 = ANY (ids), ids::text);

  -- S3: D2 cancels 10 min after accepting with a note: counted, strike 1. Stars as before (first in 24 h).
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0003', D2, 'driver_en_route', interval '10 minutes');
  v := rehearsal.as_user(U2, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0003', 'other', '  Se me pinchó la goma  ')$q$);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f0003');
  PERFORM rehearsal._t('S3 counted strike 1, 15 min, note trimmed',
    d.kind = 'counted' AND d.counted AND d.strike = 1 AND d.pause_minutes = 15 AND d.note = 'Se me pinchó la goma'
    AND d.from_status = 'driver_en_route' AND d.seconds_since_accept = 600, row_to_json(d)::text);
  PERFORM rehearsal._t('S3 the star event is recorded as before (grace)',
    EXISTS (SELECT 1 FROM public.cancellation_rating_events WHERE ride_id = '00000000-0000-0000-0000-0000000f0003'
             AND user_id = U2 AND rating_value IS NULL AND role_at_event = 'driver'));
  PERFORM rehearsal._t('S3 the note setting is cleared', COALESCE(current_setting('app.driver_cancel_note', true), '') = '');

  -- S4, S5: D2 again: strike 2 (60 min) and strike 3 (24 h, review).
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0004', D2, 'accepted', interval '5 minutes');
  v := rehearsal.as_user(U2, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0004', 'changed_plans', NULL)$q$);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f0004');
  PERFORM rehearsal._t('S4 strike 2 with 60 min',
    d.strike = 2 AND d.pause_minutes = 60 AND d.pause_until = now() + interval '60 minutes' AND NOT d.needs_review,
    row_to_json(d)::text);
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0005', D2, 'accepted', interval '5 minutes');
  v := rehearsal.as_user(U2, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0005', 'rider_asked', NULL)$q$);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f0005');
  PERFORM rehearsal._t('S5 strike 3 with 24 h and review',
    d.strike = 3 AND d.pause_minutes = 1440 AND d.needs_review AND d.review_reason = 'repeat'
    AND d.pause_until = now() + interval '1440 minutes', row_to_json(d)::text);
  v := rehearsal.as_user(U2, $q$SELECT public.get_my_offer_pause()$q$);
  PERFORM rehearsal._t('S5 get_my_offer_pause shows the longest pause',
    (v->>'paused_until')::timestamptz = now() + interval '1440 minutes' AND (v->>'strike')::int = 3, v::text);

  -- S6: exempt reasons: breakdown does not count; the 2nd one in the window goes to review.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0006', D3, 'accepted', interval '10 minutes');
  v := rehearsal.as_user(U3, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0006', 'breakdown', NULL)$q$);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f0006');
  PERFORM rehearsal._t('S6 breakdown is exempt, no pause, no review yet',
    d.kind = 'exempt_reason' AND NOT d.counted AND d.pause_until IS NULL AND NOT d.needs_review, row_to_json(d)::text);
  PERFORM rehearsal._t('S6 an exempt reason leaves no star event',
    NOT EXISTS (SELECT 1 FROM public.cancellation_rating_events WHERE ride_id = '00000000-0000-0000-0000-0000000f0006'));
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0007', D3, 'accepted', interval '10 minutes');
  v := rehearsal.as_user(U3, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0007', 'emergency', NULL)$q$);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f0007');
  PERFORM rehearsal._t('S6 the 2nd exempt reason goes to review',
    d.kind = 'exempt_reason' AND d.needs_review AND d.review_reason = 'exempt_repeat' AND d.pause_until IS NULL,
    row_to_json(d)::text);

  -- S7: a no-show before arriving is not verified: it counts, and it is no longer star-exempt.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0008', D4, 'driver_en_route', interval '10 minutes');
  v := rehearsal.as_user(U4, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0008', 'no_show', NULL)$q$);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f0008');
  PERFORM rehearsal._t('S7 unverified no-show counts', d.kind = 'counted' AND d.counted AND d.pause_minutes = 15,
    row_to_json(d)::text);
  PERFORM rehearsal._t('S7 unverified no-show gets the star event',
    EXISTS (SELECT 1 FROM public.cancellation_rating_events WHERE ride_id = '00000000-0000-0000-0000-0000000f0008' AND user_id = U4));

  -- S8: a verified no-show (at the pickup, 6 min of waiting, 40 m away) does not count.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f000a', D5, 'arrived_at_pickup', interval '15 minutes', interval '6 minutes');
  v := rehearsal.as_user(U5, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f000a', 'no_show', NULL)$q$);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f000a');
  PERFORM rehearsal._t('S8 verified no-show does not count',
    d.kind = 'no_show_verified' AND NOT d.counted AND d.pause_until IS NULL AND d.distance_to_pickup_m < 150,
    row_to_json(d)::text);
  PERFORM rehearsal._t('S8 verified no-show leaves no star event',
    NOT EXISTS (SELECT 1 FROM public.cancellation_rating_events WHERE ride_id = '00000000-0000-0000-0000-0000000f000a'));
  -- S8b: after only 2 min of waiting it is not verified.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f000b', D5, 'arrived_at_pickup', interval '15 minutes', interval '2 minutes');
  v := rehearsal.as_user(U5, $q$SELECT public.cancel_ride('00000000-0000-0000-0000-0000000f000b', 'no_show')$q$);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f000b');
  PERFORM rehearsal._t('S8b a no-show after 2 min counts', d.kind = 'counted' AND d.counted, row_to_json(d)::text);

  -- S9: the trail reached the pickup and then the destination: trip_done, review, not counted.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f000c', D6, 'in_progress', interval '20 minutes', interval '16 minutes', interval '15 minutes');
  INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at, received_at)
  VALUES ('00000000-0000-0000-0000-0000000f000c', D6, ST_SetSRID(ST_MakePoint(-82.3801, 23.1401), 4326)::geography,
          now() - interval '2 minutes', now() - interval '2 minutes');
  v := rehearsal.as_user(U6, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f000c', 'other', 'El pasajero ya llegó')$q$);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f000c');
  PERFORM rehearsal._t('S9 a finished trip goes to review, not counted',
    d.kind = 'trip_done' AND NOT d.counted AND d.needs_review AND d.review_reason = 'trip_done' AND d.pause_until IS NULL
    AND d.from_status = 'in_progress', row_to_json(d)::text);

  -- S10: the checks of driver_cancel_ride.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f000d', D6, 'accepted', interval '10 minutes');
  v := rehearsal.as_user(U6, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f000d', 'wrong_price', NULL)$q$);
  PERFORM rehearsal._t('S10 a passenger reason is refused', v->>'error' = 'invalid_reason', v::text);
  v := rehearsal.as_user(U6, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f000d', 'other', '   ')$q$);
  PERFORM rehearsal._t('S10 other needs a note', v->>'error' = 'note_required', v::text);
  v := rehearsal.as_user(U6, format('SELECT public.driver_cancel_ride(%L, %L, %L)', '00000000-0000-0000-0000-0000000f000d', 'other', repeat('a', 301)));
  PERFORM rehearsal._t('S10 a note over 300 characters is refused', v->>'error' = 'note_too_long', v::text);
  PERFORM rehearsal._t('S10 the ride is still active',
    (SELECT status::text FROM public.rides WHERE id = '00000000-0000-0000-0000-0000000f000d') = 'accepted');
  v := rehearsal.as_user(NULL, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f000d', 'too_far', NULL)$q$);
  PERFORM rehearsal._t('S10 anon is refused', v->>'sqlstate' = '42501', v::text);

  -- S11: a passenger cancellation is not a driver cancellation.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f000e', D3, 'driver_en_route', interval '10 minutes');
  v := rehearsal.as_user(C, $q$SELECT public.cancel_ride('00000000-0000-0000-0000-0000000f000e', 'changed_plans')$q$);
  PERFORM rehearsal._t('S11 passenger cancel succeeds and has no driver cancellation',
    (v->>'success')::boolean AND v->'driver_cancellation' = 'null'::jsonb
    AND NOT EXISTS (SELECT 1 FROM public.driver_cancellations WHERE ride_id = '00000000-0000-0000-0000-0000000f000e'), v::text);
  PERFORM rehearsal._t('S11 passenger star event as before',
    EXISTS (SELECT 1 FROM public.cancellation_rating_events WHERE ride_id = '00000000-0000-0000-0000-0000000f000e'
             AND user_id = C AND role_at_event = 'customer'));

  -- S12: the preview.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f000f', D3, 'accepted', interval '10 minutes');
  v := rehearsal.as_user(U3, $q$SELECT public.preview_driver_cancellation('00000000-0000-0000-0000-0000000f000f', 'too_far')$q$);
  PERFORM rehearsal._t('S12 preview: counted, strike 1, 15 min, pause_until',
    v->>'kind' = 'counted' AND (v->>'strike')::int = 1 AND (v->>'pause_minutes')::int = 15
    AND (v->>'pause_until')::timestamptz = now() + interval '15 minutes', v::text);
  v := rehearsal.as_user(U3, $q$SELECT public.preview_driver_cancellation('00000000-0000-0000-0000-0000000f000f', 'safety')$q$);
  PERFORM rehearsal._t('S12 preview of an exempt reason', v->>'kind' = 'exempt_reason' AND (v->>'pause_minutes')::int = 0, v::text);
  v := rehearsal.as_user(X, $q$SELECT public.preview_driver_cancellation('00000000-0000-0000-0000-0000000f000f', 'too_far')$q$);
  PERFORM rehearsal._t('S12 preview by someone else is refused', v->>'error' = 'unauthorized', v::text);
  PERFORM rehearsal._t('S12 the preview changes nothing',
    NOT EXISTS (SELECT 1 FROM public.driver_cancellations WHERE ride_id = '00000000-0000-0000-0000-0000000f000f'));
  v := rehearsal.as_user(U3, $q$SELECT public.get_my_offer_pause()$q$);
  PERFORM rehearsal._t('S12 a driver without a pause has none', v IS NULL, COALESCE(v::text, 'null'));

  -- S13: the switch stops every pause at once.
  UPDATE public.platform_config SET value = '"false"' WHERE key = 'driver_cancel_pause_enabled';
  PERFORM rehearsal._t('S13 switched off: D2 is not paused', NOT public._driver_offers_paused(D2));
  v := rehearsal.as_user(U2, $q$SELECT public.get_my_offer_pause()$q$);
  PERFORM rehearsal._t('S13 switched off: no pause shown', v IS NULL, COALESCE(v::text, 'null'));
  v := rehearsal.as_user(U3, $q$SELECT public.preview_driver_cancellation('00000000-0000-0000-0000-0000000f000f', 'too_far')$q$);
  PERFORM rehearsal._t('S13 switched off: still counted, no pause',
    (v->>'counted')::boolean AND (v->>'pause_minutes')::int = 0, v::text);
  UPDATE public.platform_config SET value = 'true' WHERE key = 'driver_cancel_pause_enabled';
  PERFORM rehearsal._t('S13 switched on again: D2 is paused', public._driver_offers_paused(D2));

  -- S14: the panel. Admin, operator and marketing read; anyone else is refused.
  v := rehearsal.as_user(A, $q$SELECT jsonb_agg(x) FROM public.admin_driver_cancellations(30) x$q$);
  PERFORM rehearsal._t('S14 admin lists them, history included',
    jsonb_array_length(v) = 12 AND (v->0->>'total_count')::int = 12
    AND v @> '[{"kind": "history", "driver_name": "Conductor Viejo"}]', v::text);
  v := rehearsal.as_user(M, $q$SELECT jsonb_agg(x) FROM public.admin_driver_cancellations(30, 'other') x$q$);
  PERFORM rehearsal._t('S14 marketing lists them, filtered by reason', jsonb_array_length(v) = 3, v::text);
  v := rehearsal.as_user(O, $q$SELECT jsonb_agg(x) FROM public.admin_driver_cancellations(30, NULL, NULL, true) x$q$);
  PERFORM rehearsal._t('S14 operator lists the ones to review', jsonb_array_length(v) = 3, v::text);
  v := rehearsal.as_user(X, $q$SELECT jsonb_agg(x) FROM public.admin_driver_cancellations(30) x$q$);
  PERFORM rehearsal._t('S14 a customer is refused', v->>'sqlstate' = '42501' AND v->>'detail' = 'driver_cancellations_forbidden', v::text);
  v := rehearsal.as_user(M, $q$SELECT public.admin_driver_cancellation_summary(30)$q$);
  PERFORM rehearsal._t('S14 marketing reads the totals',
    (v->'cancellations'->>'total')::int = 12 AND (v->'cancellations'->>'counted')::int = 6
    AND (v->'cancellations'->>'pending_review')::int = 3 AND (v->'cancellations'->>'with_note')::int = 2
    AND (v->'rides'->>'canceled_by_driver')::int = 12 AND (v->'rides'->>'canceled_by_rider_after_accept')::int = 1
    AND v->'by_reason' @> '[{"reason_code": "other", "count": 3}]'
    AND v->'top_drivers'->0->>'driver_name' = 'Conductor Dos' AND (v->'top_drivers'->0->>'cancellations')::int = 3, v::text);
  v := rehearsal.as_user(X, $q$SELECT public.admin_driver_cancellation_summary(30)$q$);
  PERFORM rehearsal._t('S14 a customer cannot read the totals', v->>'sqlstate' = '42501', v::text);

  -- S15: review and lifting a pause: admins and operators, not marketing, never on oneself.
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f0005');
  v := rehearsal.as_user(M, format('SELECT public.ops_review_driver_cancellation(%L, true, NULL)', d.id));
  PERFORM rehearsal._t('S15 marketing cannot review', v->>'error' = 'forbidden', v::text);
  v := rehearsal.as_user(O, format('SELECT public.ops_review_driver_cancellation(%L, true, %L)', d.id, 'Hablé con él'));
  PERFORM rehearsal._t('S15 operator reviews and lifts the pause', (v->>'pause_lifted')::boolean, v::text);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f0005');
  PERFORM rehearsal._t('S15 the row is reviewed and its pause ended',
    d.reviewed_at IS NOT NULL AND d.reviewed_by = O AND d.review_note = 'Hablé con él' AND d.pause_until <= now(),
    row_to_json(d)::text);
  PERFORM rehearsal._t('S15 the review is in admin_actions',
    EXISTS (SELECT 1 FROM public.admin_actions WHERE admin_id = O AND action = 'review_driver_cancellation' AND target_id = d.id::text));
  PERFORM rehearsal._t('S15 lifting the pause lifts all of D2''s pauses', NOT public._driver_offers_paused(D2));
  PERFORM rehearsal._t('S15 every pause of D2 ended',
    NOT EXISTS (SELECT 1 FROM public.driver_cancellations WHERE driver_profile_id = D2 AND pause_until > now()));
  INSERT INTO public.rides (id, customer_id, driver_id, status, pickup_location, dropoff_location)
  VALUES ('00000000-0000-0000-0000-0000000f0010', C, D7, 'canceled',
    ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography, ST_SetSRID(ST_MakePoint(-82.38, 23.14), 4326)::geography);
  INSERT INTO public.driver_cancellations (ride_id, driver_profile_id, kind, counted, pause_minutes, pause_until)
  VALUES ('00000000-0000-0000-0000-0000000f0010', D7, 'counted', true, 15, now() + interval '15 minutes');
  v := rehearsal.as_user(O, format('SELECT public.ops_review_driver_cancellation(%L, true, NULL)',
    (rehearsal.dc('00000000-0000-0000-0000-0000000f0010')).id));
  PERFORM rehearsal._t('S15 an operator cannot review their own cancellation', v->>'error' = 'self_action', v::text);

  -- S16: the reason check accepts the new codes and still refuses others.
  BEGIN
    UPDATE public.rides SET cancellation_reason_code = 'bogus' WHERE id = '00000000-0000-0000-0000-0000000f0001';
    PERFORM rehearsal._t('S16 an unknown reason code is refused', false);
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  -- S17: an operator never acts on a team member who also drives; an admin does.
  INSERT INTO public.users (id, full_name, role) VALUES ('00000000-0000-0000-0000-0000000000a4', 'Admin Conductor', 'admin');
  INSERT INTO public.driver_profiles (id, user_id) VALUES ('00000000-0000-0000-0000-00000000dd08', '00000000-0000-0000-0000-0000000000a4');
  INSERT INTO public.rides (id, customer_id, driver_id, status, pickup_location, dropoff_location)
  VALUES ('00000000-0000-0000-0000-0000000f0013', C, '00000000-0000-0000-0000-00000000dd08', 'canceled',
    ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography, ST_SetSRID(ST_MakePoint(-82.38, 23.14), 4326)::geography);
  INSERT INTO public.driver_cancellations (ride_id, driver_profile_id, kind, counted, pause_minutes, pause_until)
  VALUES ('00000000-0000-0000-0000-0000000f0013', '00000000-0000-0000-0000-00000000dd08', 'counted', true, 15, now() + interval '15 minutes');
  v := rehearsal.as_user(O, format('SELECT public.ops_review_driver_cancellation(%L, true, NULL)',
    (rehearsal.dc('00000000-0000-0000-0000-0000000f0013')).id));
  PERFORM rehearsal._t('S17 an operator cannot act on a team member', v->>'error' = 'target_is_staff', v::text);
  PERFORM rehearsal._t('S17 the team member is still paused', public._driver_offers_paused('00000000-0000-0000-0000-00000000dd08'));
  v := rehearsal.as_user(A, format('SELECT public.ops_review_driver_cancellation(%L, true, NULL)',
    (rehearsal.dc('00000000-0000-0000-0000-0000000f0013')).id));
  PERFORM rehearsal._t('S17 an admin can', (v->>'pause_lifted')::boolean, v::text);

  -- S18: a typo in the settings never stops a cancellation: the values are clamped.
  INSERT INTO public.users (id, full_name, role) VALUES ('00000000-0000-0000-0000-0000000000d9', 'Conductor Nueve', 'driver');
  INSERT INTO public.driver_profiles (id, user_id) VALUES ('00000000-0000-0000-0000-00000000dd09', '00000000-0000-0000-0000-0000000000d9');
  UPDATE public.platform_config SET value = '3000000000'::jsonb WHERE key = 'driver_cancel_pause_1_min';
  UPDATE public.platform_config SET value = '99999999'::jsonb WHERE key = 'driver_cancel_window_days';
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0014', '00000000-0000-0000-0000-00000000dd09', 'accepted', interval '10 minutes');
  v := rehearsal.as_user('00000000-0000-0000-0000-0000000000d9', $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0014', 'too_far', NULL)$q$);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f0014');
  PERFORM rehearsal._t('S18 the cancellation goes through', (v->>'success')::boolean, v::text);
  PERFORM rehearsal._t('S18 the pause is clamped to 30 days',
    d.strike = 1 AND d.pause_minutes = 43200 AND d.pause_until = now() + interval '43200 minutes', row_to_json(d)::text);
  UPDATE public.platform_config SET value = '15'::jsonb WHERE key = 'driver_cancel_pause_1_min';
  UPDATE public.platform_config SET value = '7'::jsonb WHERE key = 'driver_cancel_window_days';

  -- S19: the preview says when its verdict changes by itself.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0011', D3, 'accepted', interval '30 seconds');
  v := rehearsal.as_user(U3, $q$SELECT public.preview_driver_cancellation('00000000-0000-0000-0000-0000000f0011', 'too_far')$q$);
  PERFORM rehearsal._t('S19 grace ends when the free window does (the floored second included)',
    v->>'kind' = 'grace' AND (v->>'changes_at')::timestamptz = now() - interval '30 seconds' + interval '121 seconds', v::text);
  PERFORM rehearsal._t('S19 the grace says how long it holds, by the server clock', (v->>'changes_in_ms')::bigint = 91000, v::text);
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f001b', D3, 'accepted', interval '120.5 seconds');
  v := rehearsal.as_user(U3, $q$SELECT public.preview_driver_cancellation('00000000-0000-0000-0000-0000000f001b', 'too_far')$q$);
  PERFORM rehearsal._t('S19 half a second past the window it is still grace, for half a second more',
    v->>'kind' = 'grace' AND (v->>'changes_in_ms')::bigint = 500, v::text);
  UPDATE public.rides SET status = 'canceled' WHERE id = '00000000-0000-0000-0000-0000000f001b';
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0012', D5, 'arrived_at_pickup', interval '15 minutes', interval '2 minutes');
  v := rehearsal.as_user(U5, $q$SELECT public.preview_driver_cancellation('00000000-0000-0000-0000-0000000f0012', 'no_show')$q$);
  PERFORM rehearsal._t('S19 a no-show is verified once the wait is over',
    v->>'kind' = 'counted' AND (v->>'changes_at')::timestamptz = now() - interval '2 minutes' + interval '300 seconds', v::text);
  PERFORM rehearsal._t('S19 the no-show wait says how long it holds', (v->>'changes_in_ms')::bigint = 180000, v::text);
  v := rehearsal.as_user(U3, $q$SELECT public.preview_driver_cancellation('00000000-0000-0000-0000-0000000f000f', 'too_far')$q$);
  PERFORM rehearsal._t('S19 a counted verdict has no change time',
    v->'changes_at' = 'null'::jsonb AND v->'changes_in_ms' = 'null'::jsonb, v::text);

  -- S20: driver_cancel_ride is only for the ride's driver.
  v := rehearsal.as_user(C, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0011', 'too_far', NULL)$q$);
  PERFORM rehearsal._t('S20 the passenger cannot use it', v->>'error' = 'unauthorized', v::text);
  PERFORM rehearsal._t('S20 the ride is still active',
    (SELECT status::text FROM public.rides WHERE id = '00000000-0000-0000-0000-0000000f0011') = 'accepted');

  -- S21: if the assessment or the record fails, the ride still cancels and the failure is logged.
  ALTER TABLE public.driver_cancellations ADD CONSTRAINT rehearsal_no_too_far CHECK (reason_code IS DISTINCT FROM 'too_far') NOT VALID;
  v := rehearsal.as_user(U3, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0011', 'too_far', NULL)$q$);
  PERFORM rehearsal._t('S21 a failed record does not stop the cancellation',
    (v->>'success')::boolean AND v->'driver_cancellation' = 'null'::jsonb, v::text);
  PERFORM rehearsal._t('S21 the failed record is logged',
    EXISTS (SELECT 1 FROM public.rpc_attempt_log WHERE rpc_name = 'driver_cancellation' AND outcome = 'record_failed'
             AND target_id = '00000000-0000-0000-0000-0000000f0011'));
  ALTER TABLE public.driver_cancellations DROP CONSTRAINT rehearsal_no_too_far;
  ALTER TABLE public.driver_cancellations RENAME TO driver_cancellations_away;
  v := rehearsal.as_user(U5, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0012', 'no_show', NULL)$q$);
  ALTER TABLE public.driver_cancellations_away RENAME TO driver_cancellations;
  PERFORM rehearsal._t('S21 a failed assessment does not stop the cancellation', (v->>'success')::boolean, v::text);
  PERFORM rehearsal._t('S21 the failed assessment is logged',
    EXISTS (SELECT 1 FROM public.rpc_attempt_log WHERE rpc_name = 'driver_cancellation' AND outcome = 'assess_failed'
             AND target_id = '00000000-0000-0000-0000-0000000f0012'));

  -- S22: a paused Moto Deportiva pilot is not available.
  INSERT INTO public.users (id, full_name, role) VALUES ('00000000-0000-0000-0000-0000000000da', 'Piloto', 'driver');
  INSERT INTO public.driver_profiles (id, user_id) VALUES ('00000000-0000-0000-0000-00000000dd0a', '00000000-0000-0000-0000-0000000000da');
  INSERT INTO public.moto_deportiva_pilots VALUES ('00000000-0000-0000-0000-00000000dd0a');
  PERFORM rehearsal._t('S22 an online pilot is available', public._moto_deportiva_raw_status() = 'available');
  INSERT INTO public.rides (id, customer_id, driver_id, status, pickup_location, dropoff_location)
  VALUES ('00000000-0000-0000-0000-0000000f0015', C, '00000000-0000-0000-0000-00000000dd0a', 'canceled',
    ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography, ST_SetSRID(ST_MakePoint(-82.38, 23.14), 4326)::geography);
  INSERT INTO public.driver_cancellations (ride_id, driver_profile_id, kind, counted, pause_minutes, pause_until)
  VALUES ('00000000-0000-0000-0000-0000000f0015', '00000000-0000-0000-0000-00000000dd0a', 'counted', true, 15, now() + interval '15 minutes');
  PERFORM rehearsal._t('S22 a paused pilot is not available', public._moto_deportiva_raw_status() = 'busy',
    public._moto_deportiva_raw_status());

  -- S23: the driver confirms the consequence the sheet showed; the server checks it with its own clock.
  -- The cross-review case (pr1376-tg64-r3, B1): the phone clock was 25 s behind, so the sheet still
  -- showed the grace that had ended on the server. The confirmation carries {grace, 0}; the server's
  -- verdict is counted with 15 min, so nothing is cancelled.
  INSERT INTO public.users (id, full_name, role) VALUES ('00000000-0000-0000-0000-0000000000db', 'Conductor Once', 'driver');
  INSERT INTO public.driver_profiles (id, user_id, current_location) VALUES
    ('00000000-0000-0000-0000-00000000dd0b', '00000000-0000-0000-0000-0000000000db', ST_SetSRID(ST_MakePoint(-82.3400, 23.1300), 4326)::geography);
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0016', '00000000-0000-0000-0000-00000000dd0b', 'accepted', interval '130 seconds');
  v := rehearsal.as_user('00000000-0000-0000-0000-0000000000db',
    $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0016', 'too_far', 'Lejos', 'grace', 0)$q$);
  PERFORM rehearsal._t('S23 a grace that ended on the server is refused: verdict_changed',
    v->>'error' = 'verdict_changed' AND v->>'kind' = 'counted' AND (v->>'pause_minutes')::int = 15, v::text);
  PERFORM rehearsal._t('S23 the refused ride is still active',
    (SELECT status::text FROM public.rides WHERE id = '00000000-0000-0000-0000-0000000f0016') = 'accepted');
  PERFORM rehearsal._t('S23 the refusal records no cancellation, no pause, no star event',
    NOT EXISTS (SELECT 1 FROM public.driver_cancellations WHERE ride_id = '00000000-0000-0000-0000-0000000f0016')
    AND NOT public._driver_offers_paused('00000000-0000-0000-0000-00000000dd0b')
    AND NOT EXISTS (SELECT 1 FROM public.cancellation_rating_events WHERE ride_id = '00000000-0000-0000-0000-0000000f0016'));
  PERFORM rehearsal._t('S23 the refusal is logged',
    EXISTS (SELECT 1 FROM public.rpc_attempt_log WHERE rpc_name = 'cancel_ride' AND outcome = 'verdict_changed'
             AND target_id = '00000000-0000-0000-0000-0000000f0016'
             AND metadata->'expected'->>'kind' = 'grace'));
  PERFORM rehearsal._t('S23 the settings are cleared after a refusal',
    COALESCE(current_setting('app.driver_cancel_expect', true), '') = ''
    AND COALESCE(current_setting('app.driver_cancel_note', true), '') = '');
  -- The same pause minutes with another kind are refused too: the sheet showed something else.
  v := rehearsal.as_user('00000000-0000-0000-0000-0000000000db',
    $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0016', 'too_far', NULL, 'quick_repeat', 15)$q$);
  PERFORM rehearsal._t('S23 another kind with the same minutes is refused', v->>'error' = 'verdict_changed', v::text);
  -- The right kind with other minutes is refused.
  v := rehearsal.as_user('00000000-0000-0000-0000-0000000000db',
    $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0016', 'too_far', NULL, 'counted', 60)$q$);
  PERFORM rehearsal._t('S23 the same kind with other minutes is refused', v->>'error' = 'verdict_changed', v::text);
  -- The verdict the server applies now: the cancellation goes through, with that verdict and the note.
  v := rehearsal.as_user('00000000-0000-0000-0000-0000000000db',
    $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0016', 'too_far', 'Lejos', 'counted', 15)$q$);
  d := rehearsal.dc('00000000-0000-0000-0000-0000000f0016');
  PERFORM rehearsal._t('S23 the current verdict cancels', (v->>'success')::boolean, v::text);
  PERFORM rehearsal._t('S23 recorded as shown: counted, 15 min, the note',
    d.kind = 'counted' AND d.strike = 1 AND d.pause_minutes = 15 AND d.note = 'Lejos', row_to_json(d)::text);
  -- A grace still running on the server is confirmed as shown.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0017', '00000000-0000-0000-0000-00000000dd0b', 'accepted', interval '20 seconds');
  v := rehearsal.as_user('00000000-0000-0000-0000-0000000000db',
    $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0017', 'accepted_by_mistake', NULL, 'grace', 0)$q$);
  PERFORM rehearsal._t('S23 a grace still running is confirmed',
    (v->>'success')::boolean AND v->'driver_cancellation'->>'kind' = 'grace', v::text);
  -- A no-show shown as counted (the wait was not over) that the server now verifies: refused, the
  -- driver sees the better verdict before confirming.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0018', D5, 'arrived_at_pickup', interval '15 minutes', interval '6 minutes');
  v := rehearsal.as_user(U5, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0018', 'no_show', NULL, 'counted', 15)$q$);
  PERFORM rehearsal._t('S23 a no-show verified since the sheet showed it is refused',
    v->>'error' = 'verdict_changed' AND v->>'kind' = 'no_show_verified' AND (v->>'pause_minutes')::int = 0, v::text);
  -- Without an expected consequence (an unknown verdict: the sheet showed none) nothing is compared.
  v := rehearsal.as_user(U5, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f0018', 'no_show', NULL, NULL, NULL)$q$);
  PERFORM rehearsal._t('S23 without an expected consequence the cancellation goes through',
    (v->>'success')::boolean AND v->'driver_cancellation'->>'kind' = 'no_show_verified', v::text);
  -- The comparison is in cancel_ride itself, under the ride lock, with the verdict it records; it
  -- reads the transaction setting once and clears it, so nothing is left for a later call.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f0019', '00000000-0000-0000-0000-00000000dd0b', 'accepted', interval '10 minutes');
  PERFORM set_config('app.driver_cancel_expect', '{"kind": "grace", "pause_minutes": 0}', true);
  v := rehearsal.as_user('00000000-0000-0000-0000-0000000000db', $q$SELECT public.cancel_ride('00000000-0000-0000-0000-0000000f0019', 'changed_plans')$q$);
  PERFORM rehearsal._t('S23 cancel_ride compares the expected consequence itself', v->>'error' = 'verdict_changed', v::text);
  PERFORM rehearsal._t('S23 cancel_ride cleared the setting it read',
    COALESCE(current_setting('app.driver_cancel_expect', true), '') = '');
  -- The old apps call cancel_ride without an expectation: it cancels as before.
  v := rehearsal.as_user('00000000-0000-0000-0000-0000000000db', $q$SELECT public.cancel_ride('00000000-0000-0000-0000-0000000f0019', 'changed_plans')$q$);
  PERFORM rehearsal._t('S23 the old path (cancel_ride, no expectation) cancels as before',
    (v->>'success')::boolean AND v->'driver_cancellation'->>'kind' = 'counted', v::text);
  -- Someone who is not the ride's driver is refused before any comparison.
  PERFORM rehearsal.mk_ride('00000000-0000-0000-0000-0000000f001a', '00000000-0000-0000-0000-00000000dd0b', 'accepted', interval '10 minutes');
  v := rehearsal.as_user(C, $q$SELECT public.driver_cancel_ride('00000000-0000-0000-0000-0000000f001a', 'too_far', NULL, 'grace', 0)$q$);
  PERFORM rehearsal._t('S23 the passenger cannot use it, with or without an expectation', v->>'error' = 'unauthorized', v::text);
  PERFORM rehearsal._t('S23 only one driver_cancel_ride exists',
    (SELECT count(*) FROM pg_proc WHERE proname = 'driver_cancel_ride' AND pronamespace = 'public'::regnamespace) = 1);
END $t$;
\endif
