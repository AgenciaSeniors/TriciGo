-- Included by tests.sql. Codex on #2136 (R1): a triciclo of six gets an offer for six, its driver lowers it to
-- four (00745 lets him) and accepts. First with one session, then with two at once, through dblink.
DELETE FROM public.ride_offers; DELETE FROM public.dead_driver_releases; DELETE FROM public.rides;
UPDATE public.driver_profiles SET is_online = false;

CREATE TABLE rehearsal.g AS SELECT rehearsal.driver('triciclo', 6, 100) AS dp, NULL::uuid AS ride_id;
CREATE FUNCTION rehearsal.dp() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT dp FROM rehearsal.g $$;
CREATE FUNCTION rehearsal.r() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT ride_id FROM rehearsal.g $$;
CREATE FUNCTION rehearsal.be_driver() RETURNS text LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', (SELECT user_id::text FROM public.driver_profiles WHERE id = rehearsal.dp()), false) $$;
CREATE FUNCTION rehearsal.be_support() RETURNS text LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000009', false) $$;
-- What the app of the driver does.
CREATE FUNCTION rehearsal.seats(p integer) RETURNS text LANGUAGE sql AS $$
  UPDATE public.vehicles SET capacity = p WHERE driver_id = rehearsal.dp() AND is_active RETURNING 'saved' $$;
-- A call that answers {"error": …} or {"success": true}, or raises: both as one word.
CREATE FUNCTION rehearsal.say(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v jsonb; v_detail text;
BEGIN
  EXECUTE p_sql INTO v;
  RETURN COALESCE(v->>'error', CASE WHEN v->>'idempotent' = 'true' THEN 'the same' WHEN v->>'success' = 'true' THEN 'taken' ELSE 'nothing' END);
EXCEPTION WHEN raise_exception THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  RETURN 'raised ' || v_detail;
END $$;
CREATE FUNCTION rehearsal.accept() RETURNS text LANGUAGE sql AS $$
  SELECT rehearsal.say('SELECT public.accept_ride_v2(rehearsal.r(), rehearsal.dp())') $$;
CREATE FUNCTION rehearsal.assign() RETURNS text LANGUAGE sql AS $$
  SELECT rehearsal.say($q$SELECT public.admin_assign_ride_to_driver(rehearsal.r(), rehearsal.dp(), 'a reason')$q$) $$;
CREATE FUNCTION rehearsal.give_back() RETURNS text LANGUAGE sql AS $$
  SELECT rehearsal.say($q$SELECT jsonb_build_object('success', public._reclaim_released_ride(rehearsal.dp()) IS NOT NULL)$q$) $$;
-- The ride, whose it is, and his offer.
CREATE FUNCTION rehearsal.ended() RETURNS text LANGUAGE sql AS $$
  SELECT concat(r.status, CASE WHEN r.driver_id = rehearsal.dp() THEN ' his' WHEN r.driver_id IS NOT NULL THEN ' of another' END, ', ',
                COALESCE((SELECT o.status || CASE WHEN o.withdrawn_at IS NOT NULL THEN ' withdrawn' ELSE '' END FROM public.ride_offers o
                           WHERE o.ride_id = r.id AND o.driver_profile_id = rehearsal.dp()), 'no offer'))
    FROM public.rides r WHERE r.id = rehearsal.r() $$;
-- Online with six seats and one ride for p_people; p_offer: it is offered to him.
CREATE FUNCTION rehearsal.start(p_people integer DEFAULT 6, p_offer boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '', false);
  DELETE FROM public.ride_offers; DELETE FROM public.dead_driver_releases; DELETE FROM public.rides;
  UPDATE public.vehicles SET capacity = 6 WHERE driver_id = rehearsal.dp();
  UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now(), total_rides_offered = 0 WHERE id = rehearsal.dp();
  UPDATE rehearsal.g SET ride_id = rehearsal.ride(p_people);
  IF p_offer THEN PERFORM public.dispatch_ride(rehearsal.r()); END IF;
  PERFORM rehearsal.be_driver();
END $$;

-- ── One session ─────────────────────────────────────────────
DO $$
DECLARE v_offers integer;
BEGIN
  PERFORM rehearsal.start();
  PERFORM rehearsal.eq('V0 it is offered to a triciclo of six', rehearsal.ended(), 'searching, pending');
  PERFORM rehearsal.seats(4);
  PERFORM rehearsal.eq('V1 with four seats the offer goes away', rehearsal.ended(), 'searching, expired withdrawn');
  PERFORM rehearsal.eq('V1 and does not count as offered', (SELECT total_rides_offered::text FROM public.driver_profiles WHERE id = rehearsal.dp()), '0');
  PERFORM rehearsal.eq('V2 accepting it (the case of Codex)', rehearsal.accept(), 'offer_not_found_or_expired');
  PERFORM rehearsal.eq('V2 the rider keeps searching', rehearsal.ended(), 'searching, expired withdrawn');
  PERFORM rehearsal.seats(6);
  UPDATE public.ride_offers SET status = 'pending', expires_at = now() + interval '1 minute';
  PERFORM rehearsal.eq('V3 with six again and offered again, he takes it', rehearsal.accept(), 'taken');

  -- An offer the trigger of vehicles did not see: whatever wrote it, the ride is not given.
  PERFORM rehearsal.start();
  ALTER TABLE public.vehicles DISABLE TRIGGER USER;
  PERFORM rehearsal.seats(4);
  ALTER TABLE public.vehicles ENABLE TRIGGER USER;
  PERFORM rehearsal.eq('V4 an offer that stayed', rehearsal.ended(), 'searching, pending');
  PERFORM rehearsal.eq('V4 is refused when he accepts', rehearsal.accept(), 'raised vehicle_cannot_carry');
  PERFORM rehearsal.eq('V4 and the rider keeps searching', rehearsal.ended(), 'searching, pending');
  UPDATE public.ride_offers SET status = 'expired';
  UPDATE public.ride_offers SET status = 'pending', expires_at = now() + interval '1 minute';
  PERFORM rehearsal.eq('V5 nor is it offered again', rehearsal.ended(), 'searching, expired withdrawn');

  PERFORM rehearsal.start();
  PERFORM rehearsal.eq('V6 accepting', rehearsal.accept(), 'taken');
  PERFORM rehearsal.eq('V6 accepting twice', rehearsal.accept(), 'the same');
  PERFORM rehearsal.seats(4);
  PERFORM rehearsal.eq('V6 and once more, with four seats now', rehearsal.accept(), 'the same');
  PERFORM rehearsal.eq('V6 the ride is still his', rehearsal.ended(), 'accepted his, accepted');

  PERFORM rehearsal.start(1);
  PERFORM rehearsal.seats(4);
  PERFORM rehearsal.eq('V7 one person fits with any number of seats', rehearsal.ended() || ', ' || rehearsal.accept(), 'searching, pending, taken');
  PERFORM rehearsal.start(4);
  PERFORM rehearsal.seats(4);
  PERFORM rehearsal.eq('V8 four fit in four', rehearsal.ended() || ', ' || rehearsal.accept(), 'searching, pending, taken');
END $$;

-- A delivery, with the rule it has since 00781.
DO $$
BEGIN
  PERFORM rehearsal.start(1, false);
  UPDATE public.rides SET ride_mode = 'cargo';
  INSERT INTO public.delivery_details (ride_id, estimated_weight_kg) VALUES (rehearsal.r(), 50);
  UPDATE public.vehicles SET max_cargo_weight_kg = 100 WHERE driver_id = rehearsal.dp();
  PERFORM public.dispatch_ride(rehearsal.r());
  PERFORM rehearsal.eq('V9 a parcel of 50 kg is offered', rehearsal.ended(), 'searching, pending');
  UPDATE public.vehicles SET max_cargo_weight_kg = 20 WHERE driver_id = rehearsal.dp();
  PERFORM rehearsal.eq('V9 he takes 20 kg now', rehearsal.ended() || ', ' || rehearsal.accept(), 'searching, expired withdrawn, offer_not_found_or_expired');
END $$;

-- What support reads when the offer is taken back in the same call: the vehicle, not "Solo mensajería".
DO $$
BEGIN
  PERFORM rehearsal.start(6, false);
  PERFORM rehearsal.be_support();
  CREATE FUNCTION rehearsal.shrink() RETURNS trigger LANGUAGE plpgsql AS $f$
  BEGIN UPDATE public.vehicles SET capacity = 4 WHERE driver_id = NEW.driver_profile_id; RETURN NEW; END $f$;
  ALTER TABLE public.vehicles DISABLE TRIGGER trg_vehicles_client_guard;
  CREATE TRIGGER aa_shrink BEFORE INSERT ON public.ride_offers FOR EACH ROW EXECUTE FUNCTION rehearsal.shrink();
  PERFORM rehearsal.eq('V10 support offers it and he lowers the seats', rehearsal.say('SELECT public.admin_offer_ride_to_driver(rehearsal.r(), rehearsal.dp())'), 'vehicle_cannot_carry');
  DROP TRIGGER aa_shrink ON public.ride_offers;
  ALTER TABLE public.vehicles ENABLE TRIGGER trg_vehicles_client_guard;
END $$;

-- ── Two sessions ────────────────────────────────────────────
CREATE EXTENSION dblink;
SELECT dblink_connect(c, format('host=127.0.0.1 port=%s dbname=%s user=%s', inet_server_port(), current_database(), session_user))
FROM (VALUES ('one'), ('two')) AS t(c);
-- A session left waiting fails its check; it does not stop the rehearsal.
SELECT dblink_exec(c, 'SET statement_timeout = ''10s''') FROM (VALUES ('one'), ('two')) AS t(c);

CREATE FUNCTION rehearsal.ask(p_conn text, p_sql text) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE((SELECT r FROM dblink(p_conn, p_sql, false) AS t(r text)), dblink_error_message(p_conn)) $$;
-- Sends p_sql to `two` and answers whether it is waiting for a lock. Never depends on how fast the machine is.
CREATE FUNCTION rehearsal.waits(p_sql text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE v_pid integer := rehearsal.ask('two', 'SELECT pg_backend_pid()::text')::integer;
BEGIN
  PERFORM dblink_send_query('two', p_sql);
  FOR i IN 1..400 LOOP
    IF EXISTS (SELECT 1 FROM pg_locks WHERE pid = v_pid AND NOT granted) THEN RETURN true; END IF;
    IF dblink_is_busy('two') = 0 THEN RETURN false; END IF;
    PERFORM pg_sleep(0.02);
  END LOOP;
  RETURN NULL;
END $$;
CREATE FUNCTION rehearsal.answer() RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  SELECT r INTO v FROM dblink_get_result('two', false) AS t(r text);
  IF v IS NULL THEN v := dblink_error_message('two'); END IF;
  PERFORM * FROM dblink_get_result('two', false) AS t(r text);
  RETURN v;
END $$;
-- `one` does p_first and stays open; `two` asks p_second; `one` commits. Answers what `two` was told.
CREATE FUNCTION rehearsal.race(p_first text, p_second text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_waited boolean; v text;
BEGIN
  PERFORM dblink_exec('one', 'BEGIN'), dblink_exec('two', 'BEGIN');
  v := rehearsal.ask('one', p_first);
  v_waited := rehearsal.waits(p_second);
  PERFORM dblink_exec('one', 'COMMIT', false);
  v := v || ', then ' || CASE WHEN v_waited THEN 'waited: ' ELSE '' END || rehearsal.answer();
  PERFORM dblink_exec('two', 'COMMIT', false);
  RETURN v;
END $$;
CREATE PROCEDURE rehearsal.start_race(p_one text, p_two text, p_offer boolean DEFAULT true) LANGUAGE plpgsql AS $$
BEGIN
  PERFORM rehearsal.start(6, p_offer);
  PERFORM rehearsal.ask('one', 'SELECT rehearsal.be_' || p_one || '()'), rehearsal.ask('two', 'SELECT rehearsal.be_' || p_two || '()');
  COMMIT;
END $$;

DO $$
DECLARE v text;
BEGIN
  -- He is saving four seats and the ride arrives at that moment, by the three ways.
  CALL rehearsal.start_race('driver', 'driver');
  v := rehearsal.race('SELECT rehearsal.seats(4)', 'SELECT rehearsal.accept()');
  PERFORM rehearsal.eq('W1 accepting while the seats are being saved', v, 'saved, then waited: offer_not_found_or_expired');
  PERFORM rehearsal.eq('W1 ends', rehearsal.ended(), 'searching, expired withdrawn');

  CALL rehearsal.start_race('driver', 'support', false);
  v := rehearsal.race('SELECT rehearsal.seats(4)', 'SELECT rehearsal.assign()');
  PERFORM rehearsal.eq('W2 support assigning at that moment', v, 'saved, then waited: raised vehicle_cannot_carry');
  PERFORM rehearsal.eq('W2 ends', rehearsal.ended(), 'searching, no offer');

  CALL rehearsal.start_race('driver', 'driver', false);
  INSERT INTO public.dead_driver_releases (ride_id, driver_profile_id) VALUES (rehearsal.r(), rehearsal.dp());
  COMMIT;
  v := rehearsal.race('SELECT rehearsal.seats(4)', 'SELECT rehearsal.give_back()');
  PERFORM rehearsal.eq('W3 a ride given back at that moment', v, 'saved, then waited: raised vehicle_cannot_carry');
  PERFORM rehearsal.eq('W3 ends', rehearsal.ended(), 'searching, no offer');

  CALL rehearsal.start_race('driver', 'driver', false);
  v := rehearsal.race('SELECT rehearsal.seats(4)', $q$SELECT public.dispatch_ride(rehearsal.r())::text IS NOT NULL$q$);
  PERFORM rehearsal.eq('W4 an offer that arrives at that moment ends', rehearsal.ended(), 'searching, expired withdrawn');

  -- The other way round: the ride is his, and then the seats are saved.
  CALL rehearsal.start_race('driver', 'driver');
  v := rehearsal.race('SELECT rehearsal.accept()', 'SELECT rehearsal.seats(4)');
  PERFORM rehearsal.eq('W5 the seats are saved while he accepts', v, 'taken, then waited: saved');
  PERFORM rehearsal.eq('W5 ends', rehearsal.ended(), 'accepted his, accepted');

  CALL rehearsal.start_race('driver', 'driver', false);
  v := rehearsal.race($q$SELECT (public.dispatch_ride(rehearsal.r()) IS NOT NULL)::text$q$, 'SELECT rehearsal.seats(4)');
  PERFORM rehearsal.eq('W6 the seats are saved while the offer is made', v || ', ' || rehearsal.ended(), 'true, then waited: saved, searching, expired withdrawn');

  -- He has the offer (what accept_ride_v2 locks first) and has not got to his profile when the seats are
  -- saved: the vehicle does not wait for the offer, so nobody is thrown out by a deadlock.
  CALL rehearsal.start_race('driver', 'driver');
  PERFORM dblink_exec('one', 'BEGIN'), dblink_exec('two', 'BEGIN');
  PERFORM rehearsal.ask('one', 'SELECT id::text FROM public.rides WHERE id = rehearsal.r() FOR UPDATE');
  PERFORM rehearsal.ask('one', 'SELECT id::text FROM public.ride_offers WHERE ride_id = rehearsal.r() FOR UPDATE');
  PERFORM rehearsal.eq('W7 saving the seats does not wait for the offer', rehearsal.waits('SELECT rehearsal.seats(4)')::text || ' ' || rehearsal.answer(), 'false saved');
  PERFORM dblink_exec('two', 'COMMIT', false);
  PERFORM rehearsal.eq('W7 and the ride is refused', rehearsal.ask('one', 'SELECT rehearsal.accept()'), 'raised vehicle_cannot_carry');
  PERFORM dblink_exec('one', 'COMMIT', false);
  PERFORM rehearsal.eq('W7 ends', rehearsal.ended(), 'searching, pending');
END $$;
SELECT dblink_disconnect('one'), dblink_disconnect('two');
SELECT set_config('request.jwt.claim.sub', '', false);
