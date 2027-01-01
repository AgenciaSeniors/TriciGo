-- What the checks (tests.sql) and the races (races.sh) of the 00873 rehearsal use.
-- Two shipments of company A, each at 1,185 CUP (1,007 for the driver, 178 of commission): the first of Cora with Fede, the
-- second of Gil with the first driver of the fleet of 00848. now() stands still in each check, so 300 seconds are 300.
INSERT INTO public.business_quotes (id, corporate_account_id, requested_by, service_type, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
  distance_m, duration_s, route_source, surge_multiplier, fare_cup, expires_at)
SELECT ('66666666-0000-4000-8000-00000000000' || n)::uuid, 'aaaaaaaa-0000-4000-8000-00000000000a', who::uuid, 'moto_standard', 23.13, -82.38, 23.14, -82.36, 6400, 700, 'osrm', 1, 1185, now() + interval '1 hour'
FROM (VALUES (1, 'c0000000-0000-4000-8000-000000000003'), (2, '10000000-0000-4000-8000-000000000007')) q(n, who);

CREATE FUNCTION rehearsal.act_as(p_uid text) RETURNS text LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub', p_uid, true) $$;
CREATE FUNCTION rehearsal.driver(n integer) RETURNS text LANGUAGE sql AS $$ SELECT CASE n WHEN 1 THEN 'f1000000-0000-4000-8000-000000000006' ELSE 'f2000000-0000-4000-8000-000000000001' END $$;
CREATE FUNCTION rehearsal.driver_user(n integer) RETURNS text LANGUAGE sql AS $$ SELECT CASE n WHEN 1 THEN 'f0000000-0000-4000-8000-000000000006' ELSE 'f2000000-0000-4000-8000-000000000001' END $$;
CREATE FUNCTION rehearsal.ride(n integer DEFAULT 1) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT ride_id FROM public.business_quotes WHERE id = ('66666666-0000-4000-8000-00000000000' || n)::uuid $$;
CREATE FUNCTION rehearsal.back(n integer DEFAULT 1) RETURNS uuid LANGUAGE plpgsql STABLE AS $$ BEGIN
  RETURN (SELECT return_ride_id FROM public.business_returns WHERE ride_id = rehearsal.ride(n) AND status = 'moved'); END $$;

CREATE FUNCTION rehearsal.book(n integer DEFAULT 1) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  PERFORM rehearsal.act_as(CASE n WHEN 1 THEN 'c0000000-0000-4000-8000-000000000003' ELSE '10000000-0000-4000-8000-000000000007' END);
  RETURN public.book_business_delivery(('77777777-0000-4000-8000-00000000000' || n)::uuid, ('66666666-0000-4000-8000-00000000000' || n)::uuid,
    'a1000000-0000-4000-8000-000000000001', 'Calle 10', 'Rosa', '55550000', 'Caja') ->> 'status'; END $$;
-- Booked, accepted and picked up.
CREATE FUNCTION rehearsal.on_way(n integer DEFAULT 1) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  PERFORM rehearsal.book(n); PERFORM rehearsal.act_as('');
  UPDATE public.rides SET status = 'accepted', accepted_at = now(), driver_id = rehearsal.driver(n)::uuid, vehicle_id = 'c9000000-0000-4000-8000-000000000001',
    share_token = lpad(n::text, 24, '0') WHERE id = rehearsal.ride(n);
  UPDATE public.rides SET status = 'arrived_at_pickup' WHERE id = rehearsal.ride(n);
  UPDATE public.delivery_details SET pickup_photo_url = 'photo' WHERE ride_id = rehearsal.ride(n);
  UPDATE public.rides SET status = 'in_progress', pickup_at = now() WHERE id = rehearsal.ride(n);
  DELETE FROM public.http_calls; DELETE FROM public.freed_drivers;
  RETURN 'on its way'; END $$;
-- Booked, and the driver waits at the shop since p_minutes ago, at 100 CUP a minute: 5 are free and 20 are charged at most.
CREATE FUNCTION rehearsal.at_shop(n integer DEFAULT 1, p_minutes integer DEFAULT 30) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  UPDATE public.service_type_configs SET per_wait_minute_rate_cup = 100;
  PERFORM rehearsal.book(n); PERFORM rehearsal.act_as('');
  UPDATE public.rides SET status = 'accepted', accepted_at = now(), driver_id = rehearsal.driver(n)::uuid WHERE id = rehearsal.ride(n);
  UPDATE public.rides SET status = 'arrived_at_pickup' WHERE id = rehearsal.ride(n);
  UPDATE public.rides SET driver_arrived_at = now() - make_interval(mins => p_minutes), pickup_at = NULL WHERE id = rehearsal.ride(n);
  UPDATE public.delivery_details SET pickup_photo_url = 'photo' WHERE ride_id = rehearsal.ride(n);
  RETURN 'waiting'; END $$;
-- The ride of the shipment n changes as p_set says, without its triggers.
CREATE FUNCTION rehearsal.ride_is(p_set text, n integer DEFAULT 1) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  PERFORM set_config('session_replication_role', 'replica', true);
  EXECUTE format('UPDATE public.rides SET %s WHERE id = rehearsal.ride(%s)', p_set, n);
  PERFORM set_config('session_replication_role', 'origin', true); RETURN 'is'; END $$;
-- The driver is at the door for p_seconds, calls p_calls times and says that nobody is there.
CREATE FUNCTION rehearsal.nobody(n integer DEFAULT 1, p_seconds integer DEFAULT 300, p_calls integer DEFAULT 2) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  PERFORM rehearsal.act_as(rehearsal.driver_user(n));
  PERFORM public.driver_start_absence(rehearsal.ride(n), 23.14, -82.36);
  PERFORM public.driver_log_failed_contact(rehearsal.ride(n), gen_random_uuid()) FROM generate_series(1, p_calls);
  UPDATE public.business_parcels SET at_door_at = now() - make_interval(secs => p_seconds) WHERE ride_id = rehearsal.ride(n);
  RETURN public.driver_report_parcel(rehearsal.ride(n), 'nobody_there', NULL, 23.14, -82.36) ->> 'state'; END $$;
-- From now on the business has p_has CUP.
CREATE FUNCTION rehearsal.has(p_has integer) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  UPDATE public.wallet_accounts SET balance = p_has, anchor_usd_cents = p_has / 10.0, unbacked_cup = 0
   WHERE corporate_account_id = 'aaaaaaaa-0000-4000-8000-00000000000a' AND account_type = 'corporate_cash'; RETURN 'has'; END $$;
CREATE FUNCTION rehearsal.minutes_ago(p_minutes integer, n integer DEFAULT 1) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  UPDATE public.business_parcels SET reported_at = now() - make_interval(mins => p_minutes) WHERE ride_id = rehearsal.ride(n); RETURN 'aged'; END $$;
-- What the business owes already, p_cup, from the shipment k of another day.
CREATE FUNCTION rehearsal.owes(p_cup integer, k integer DEFAULT 1) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_ride uuid := ('88888888-0000-4000-8000-00000000000' || k)::uuid;
BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.rides (id, customer_id, corporate_account_id, payment_method, service_type, ride_mode, status, pickup_location, dropoff_location)
  VALUES (v_ride, 'c0000000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-00000000000a', 'corporate', 'moto_standard', 'cargo', 'completed',
    ST_SetSRID(ST_MakePoint(-82.38, 23.13), 4326), ST_SetSRID(ST_MakePoint(-82.36, 23.14), 4326));
  SET LOCAL session_replication_role = origin;
  INSERT INTO public.business_extras (ride_id, corporate_account_id, amount_cup, created_at) VALUES (v_ride, 'aaaaaaaa-0000-4000-8000-00000000000a', p_cup, now() - make_interval(hours => 10 - k));
  RETURN 'owes'; END $$;
-- Cora, who asked for the first shipment, leaves the business, and Gil follows it (00872). He may ask for shipments and is no admin.
CREATE FUNCTION rehearsal.handed() RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  UPDATE public.corporate_employees SET is_active = false WHERE user_id = 'c0000000-0000-4000-8000-000000000003';
  UPDATE public.business_holds SET followed_by = '10000000-0000-4000-8000-000000000007' WHERE ride_id = rehearsal.ride(); RETURN 'handed'; END $$;
-- The parcel was going to Matanzas, where the weather is p_there, and in Havana, with the shop, it is p_here (00870).
CREATE FUNCTION rehearsal.to_matanzas(p_there numeric, p_here numeric) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  UPDATE public.rides SET dropoff_location = ST_SetSRID(ST_MakePoint(-81.58, 23.05), 4326) WHERE id = rehearsal.ride();
  UPDATE public.service_area_weather SET multiplier = p_there WHERE area = 'matanzas';
  INSERT INTO public.platform_config (key, value) VALUES ('weather_surge_multiplier', to_jsonb(p_here)); RETURN 'far'; END $$;
CREATE FUNCTION rehearsal.run() RETURNS text LANGUAGE plpgsql AS $$ BEGIN PERFORM rehearsal.act_as(''); RETURN public.run_business_parcels(); END $$;
-- The driver hands it over, with the code, the photo and the function the app calls.
CREATE FUNCTION rehearsal.deliver(p_ride uuid, n integer DEFAULT 1) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  PERFORM rehearsal.act_as(rehearsal.driver_user(n));
  IF NOT (public.validate_delivery_otp(p_ride, (SELECT delivery_otp FROM public.delivery_details WHERE ride_id = p_ride)) ->> 'success')::boolean THEN RETURN 'wrong code'; END IF;
  UPDATE public.delivery_details SET delivery_photo_url = 'photo' WHERE ride_id = p_ride;
  UPDATE public.rides SET status = 'arrived_at_destination' WHERE id = p_ride;
  PERFORM public.complete_ride_and_pay(p_ride, rehearsal.driver(n)::uuid, 6400, 700);
  RETURN 'handed over'; END $$;
-- The business's CUP / the cents behind them / reserved, both drivers' CUP / cents, TriciGo's commission, and what is not paid.
CREATE FUNCTION rehearsal.money() RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  RETURN (SELECT format('%s/%s/%s %s/%s %s', a.balance, round(a.anchor_usd_cents, 2), COALESCE(h.balance, 0),
      (SELECT COALESCE(sum(d.balance), 0) FROM public.wallet_accounts d WHERE d.account_type = 'tricicoin'),
      (SELECT round(COALESCE(sum(d.anchor_usd_cents), 0), 2) FROM public.wallet_accounts d WHERE d.account_type = 'tricicoin'),
      (SELECT COALESCE(sum(p.balance), 0) FROM public.wallet_accounts p WHERE p.account_type = 'platform_revenue'))
    || COALESCE((SELECT ' owes ' || sum(x.amount_cup - x.paid_cup) FROM public.business_extras x WHERE x.corporate_account_id = a.corporate_account_id), '')
    FROM public.wallet_accounts a LEFT JOIN public.wallet_accounts h ON h.corporate_account_id = a.corporate_account_id AND h.account_type = 'business_hold'
    WHERE a.corporate_account_id = 'aaaaaaaa-0000-4000-8000-00000000000a' AND a.account_type = 'corporate_cash'); END $$;
-- The pushes, the SMS and the emails that say how a ride ended, once the transaction would commit.
CREATE FUNCTION rehearsal.told(p_ride uuid) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  SET CONSTRAINTS public.trg_push_ride_completed IMMEDIATE;
  RETURN (SELECT string_agg(c.label || ': ' || COALESCE(c.body ->> 'title', c.body ->> 'body', c.body ->> 'template'), ' | ' ORDER BY c.label COLLATE "C", c.n) FROM public.http_calls c
    WHERE c.label IN ('send-push', 'send-sms', 'send-email') AND (c.label = 'send-email' OR p_ride::text IN (c.body ->> 'ride_id', c.body #>> '{data,ride_id}'))); END $$;
