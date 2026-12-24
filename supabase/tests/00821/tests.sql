-- Tests of 00821: what the push of a new offer and the push of a ride support assigned say.
-- Each failure is a row in rehearsal._t_fail; run.sh prints them.
SET client_min_messages = warning;

CREATE FUNCTION pg_temp.check(p_name text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('got %L, want %L', p_got, p_want));
  END IF;
END $$;

-- A ride with the given money columns; returns its id.
CREATE FUNCTION pg_temp.ride(p_addr text, p_fare int, p_disc int, p_shared int, p_partner int, p_promo boolean,
                             p_pay text DEFAULT 'cash', p_split boolean DEFAULT false, p_km int DEFAULT 3200,
                             p_mode text DEFAULT 'passenger')
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.rides (customer_id, pickup_address, estimated_fare_cup, discount_amount_cup, shared_ride_discount_cup,
                            partner_discount_cup, promo_code_id, payment_method, is_split, estimated_distance_m, ride_mode)
  VALUES ('00000000-0000-0000-0000-00000000000a', p_addr, p_fare, p_disc, p_shared, p_partner,
          CASE WHEN p_promo THEN gen_random_uuid() END, p_pay::public.payment_method, p_split, p_km, p_mode)
  RETURNING id $$;

-- The body of the push an offer for that ride sends.
CREATE FUNCTION pg_temp.offer_body(p_ride uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id bigint;
BEGIN
  SELECT COALESCE(max(id), 0) INTO v_id FROM public.test_http_calls;
  DELETE FROM public.ride_offers WHERE driver_profile_id = '00000000-0000-0000-0000-0000000000d1';
  INSERT INTO public.ride_offers (ride_id, driver_profile_id) VALUES (p_ride, '00000000-0000-0000-0000-0000000000d1');
  RETURN (SELECT body->>'body' FROM public.test_http_calls WHERE id > v_id AND label = 'net' ORDER BY id DESC LIMIT 1);
END $$;

-- The body of the push support's assignment sends, assigned by the operator.
CREATE FUNCTION pg_temp.assign_body(p_ride uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id bigint; v_res jsonb;
BEGIN
  UPDATE public.rides SET status = 'canceled', driver_id = NULL WHERE driver_id = '00000000-0000-0000-0000-0000000000d1';
  SELECT COALESCE(max(id), 0) INTO v_id FROM public.test_http_calls;
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
  v_res := public.admin_assign_ride_to_driver(p_ride, '00000000-0000-0000-0000-0000000000d1', 'motivo de prueba');
  PERFORM set_config('request.jwt.claim.sub', '', false);
  IF NOT COALESCE((v_res->>'success')::boolean, false) THEN
    RETURN 'assignment failed: ' || v_res::text;
  END IF;
  RETURN (SELECT body->>'body' FROM public.test_http_calls WHERE id > v_id AND label = 'support-assign-push' ORDER BY id DESC LIMIT 1);
END $$;

-- 0. card-cases.psv, which offerCardCurrency.screen.test.tsx checks against the real card: for the same
-- ride, the two pushes say the card's fare and the amount TriciGo pays back.
SELECT pg_temp.check(format('C%s new offer, %s %s%s, %s less %s', n, ride_mode, payment_method, CASE WHEN is_split THEN ' split' ELSE '' END, estimated, discount),
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L', estimated, discount, shared, partner, promo_code, payment_method, is_split, 3200, ride_mode)),
  'Recogida: Calle 23 y L · Viaje 3.2 km · ' || fare || COALESCE(' · +' || paid_back || ' de promoción, los paga TriciGo', ''))
FROM rehearsal.card_case ORDER BY n;
SELECT pg_temp.check(format('S%s support, %s %s%s, %s less %s', n, ride_mode, payment_method, CASE WHEN is_split THEN ' split' ELSE '' END, estimated, discount),
  pg_temp.assign_body(pg_temp.ride('Calle 23', estimated, discount, shared, partner, promo_code, payment_method, is_split, 3200, ride_mode)),
  'Recogida: Calle 23 · ' || fare || COALESCE(' · +' || paid_back || ' de promoción, los paga TriciGo', '') || '. Abre la app.')
FROM rehearsal.card_case ORDER BY n;
SELECT pg_temp.check('C0 the cases were read', (SELECT (count(*) >= 25)::text FROM rehearsal.card_case), 'true');

-- 1. No discount: the fare as the card writes it.
SELECT pg_temp.check('T01 new offer, no discount, cash',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 0, 0, 0, false)),
  'Recogida: Calle 23 y L, Vedado · Viaje 3.2 km · 2,500 CUP');
SELECT pg_temp.check('T02 new offer, no discount, TriciCoin',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 0, 0, 0, false, 'tricicoin')),
  'Recogida: Calle 23 y L, Vedado · Viaje 3.2 km · 2,500 TriciCoin');
SELECT pg_temp.check('T03 new offer, promo code but no discount',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 0, 0, 0, true)),
  'Recogida: Calle 23 y L, Vedado · Viaje 3.2 km · 2,500 CUP');
SELECT pg_temp.check('T04 new offer, no discount, long address keeps the 50-character cut',
  pg_temp.offer_body(pg_temp.ride(repeat('Calle Obispo ', 6), 2500, 0, 0, 0, false)),
  'Recogida: ' || left(repeat('Calle Obispo ', 6), 50) || '… · Viaje 3.2 km · 2,500 CUP');

-- 2. A promo TriciGo pays back: the fare after the discount, and the amount the card says.
SELECT pg_temp.check('T05 new offer, promo 500, cash',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 500, 0, 0, true)),
  'Recogida: Calle 23 y L, Vedado · Viaje 3.2 km · 2,000 CUP · +500 CUP de promoción, los paga TriciGo');
SELECT pg_temp.check('T06 new offer, promo 500, TriciCoin',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L', 2500, 500, 0, 0, true, 'tricicoin')),
  'Recogida: Calle 23 y L · Viaje 3.2 km · 2,000 TriciCoin · +500 TriciCoin de promoción, los paga TriciGo');
SELECT pg_temp.check('T07 new offer, promo, TriciCoin and split: TriciCoin, as at the end of the trip',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L', 2500, 500, 0, 0, true, 'tricicoin', true)),
  'Recogida: Calle 23 y L · Viaje 3.2 km · 2,000 TriciCoin · +500 TriciCoin de promoción, los paga TriciGo');
SELECT pg_temp.check('T08 new offer, promo, mixed: CUP',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 500, 0, 0, true, 'mixed')),
  'Recogida: Calle 23 y L, Vedado · Viaje 3.2 km · 2,000 CUP · +500 CUP de promoción, los paga TriciGo');
SELECT pg_temp.check('T09 new offer, partner place discount, no code',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 250, 0, 250, false)),
  'Recogida: Calle 23 y L, Vedado · Viaje 3.2 km · 2,250 CUP · +250 CUP de promoción, los paga TriciGo');
SELECT pg_temp.check('T10 new offer, shared ride and promo: only the promo is paid back',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 800, 300, 0, true)),
  'Recogida: Calle 23 y L, Vedado · Viaje 3.2 km · 1,700 CUP · +500 CUP de promoción, los paga TriciGo');
SELECT pg_temp.check('T11 new offer, a free ride',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 2500, 0, 0, true)),
  'Recogida: Calle 23 y L, Vedado · Viaje 3.2 km · 0 CUP · +2,500 CUP de promoción, los paga TriciGo');
SELECT pg_temp.check('T12 new offer, promo, no trip distance',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 500, 0, 0, true, 'cash', false, 0)),
  'Recogida: Calle 23 y L, Vedado · 2,000 CUP · +500 CUP de promoción, los paga TriciGo');

-- 2b. A re-armed offer (00524) rings once more, with the same text; raised by the rider (00708), with its
-- title; withdrawn or taken, never.
CREATE FUNCTION pg_temp.rearm(p_raise boolean, p_set text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id bigint; v_ride uuid := pg_temp.ride('Calle 23 y L', 2500, 500, 0, 0, true, 'tricicoin');
BEGIN
  PERFORM pg_temp.offer_body(v_ride);
  UPDATE public.ride_offers SET status = 'expired' WHERE ride_id = v_ride;
  UPDATE public.rides SET estimated_fare_cup = 2750 WHERE id = v_ride;
  SELECT max(id) INTO v_id FROM public.test_http_calls;
  PERFORM set_config('app.ride_fare_raise', CASE WHEN p_raise THEN '1' ELSE '' END, false);
  EXECUTE format('UPDATE public.ride_offers SET %s WHERE ride_id = %L', p_set, v_ride);
  PERFORM set_config('app.ride_fare_raise', '', false);
  RETURN (SELECT count(*) || ' ' || COALESCE(string_agg((body->>'title') || ' / ' || (body->>'body'), ' | '), '')
          FROM public.test_http_calls WHERE id > v_id);
END $$;
SELECT pg_temp.check('T34 a re-armed offer', pg_temp.rearm(false, $q$status = 'pending'$q$),
  '1 Viaje disponible cerca / Recogida: Calle 23 y L · Viaje 3.2 km · 2,250 TriciCoin · +500 TriciCoin de promoción, los paga TriciGo');
SELECT pg_temp.check('T35 a re-armed offer the rider raised', pg_temp.rearm(true, $q$status = 'pending'$q$),
  '1 El pasajero subió la oferta / Recogida: Calle 23 y L · Viaje 3.2 km · 2,250 TriciCoin · +500 TriciCoin de promoción, los paga TriciGo');
SELECT pg_temp.check('T36 a withdrawn offer', pg_temp.rearm(false, $q$status = 'pending', withdrawn_at = now()$q$), '0 ');
SELECT pg_temp.check('T37 an offer that was taken', pg_temp.rearm(false, $q$status = 'superseded'$q$), '0 ');

-- 3. A discount nobody pays back: the fare after it, and no promise.
SELECT pg_temp.check('T13 new offer, shared ride only',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 300, 300, 0, false)),
  'Recogida: Calle 23 y L, Vedado · Viaje 3.2 km · 2,200 CUP');
SELECT pg_temp.check('T14 new offer, a discount with no code and no partner',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 400, 0, 0, false)),
  'Recogida: Calle 23 y L, Vedado · Viaje 3.2 km · 2,100 CUP');

-- 4. Length: the address gives way so the words stay on the screen.
SELECT pg_temp.check('T15 new offer, promo, long address: 100 characters',
  length(pg_temp.offer_body(pg_temp.ride(repeat('Calle Obispo ', 6), 2500, 500, 0, 0, true)))::text, '100');
SELECT pg_temp.check('T16 new offer, promo, long address: cut with an ellipsis',
  pg_temp.offer_body(pg_temp.ride(repeat('Calle Obispo ', 6), 2500, 500, 0, 0, true)),
  'Recogida: Calle Obispo Calle O… · Viaje 3.2 km · 2,000 CUP · +500 CUP de promoción, los paga TriciGo');
SELECT pg_temp.check('T17 new offer, longest: the address keeps 15 characters',
  pg_temp.offer_body(pg_temp.ride(repeat('Calle Obispo ', 6), 99999, 49999, 0, 0, true, 'tricicoin', false, 99999)),
  'Recogida: Calle Obispo C… · Viaje 100.0 km · 50,000 TriciCoin · +49,999 TriciCoin de promoción, los paga TriciGo');

-- 5. Support's assignment.
SELECT pg_temp.check('T18 support, no discount',
  pg_temp.assign_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 0, 0, 0, false)),
  'Recogida: Calle 23 y L, Vedado · 2,500 CUP. Abre la app.');
SELECT pg_temp.check('T19 support, promo 500',
  pg_temp.assign_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 500, 0, 0, true)),
  'Recogida: Calle 23 y L, Vedado · 2,000 CUP · +500 CUP de promoción, los paga TriciGo. Abre la app.');
SELECT pg_temp.check('T20 support, shared ride only',
  pg_temp.assign_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 300, 300, 0, false)),
  'Recogida: Calle 23 y L, Vedado · 2,200 CUP. Abre la app.');
SELECT pg_temp.check('T21 support, promo, TriciCoin',
  pg_temp.assign_body(pg_temp.ride('Calle 23', 2500, 500, 0, 0, true, 'tricicoin')),
  'Recogida: Calle 23 · 2,000 TriciCoin · +500 TriciCoin de promoción, los paga TriciGo. Abre la app.');
SELECT pg_temp.check('T22 support, no discount, no address',
  pg_temp.assign_body(pg_temp.ride(NULL, 2500, 0, 0, 0, false)),
  'Recogida: — · 2,500 CUP. Abre la app.');
SELECT pg_temp.check('T22a support, no discount, long address: 60 characters with an ellipsis',
  pg_temp.assign_body(pg_temp.ride(repeat('Calle Obispo ', 6), 2500, 0, 0, 0, false)),
  'Recogida: ' || left(repeat('Calle Obispo ', 6), 59) || '… · 2,500 CUP. Abre la app.');

SELECT pg_temp.check('T22b support, promo, long address: 100 characters with an ellipsis',
  pg_temp.assign_body(pg_temp.ride(repeat('Calle Obispo ', 6), 2500, 500, 0, 0, true)),
  'Recogida: Calle Obispo Calle Ob… · 2,000 CUP · +500 CUP de promoción, los paga TriciGo. Abre la app.');

-- A ride for later assigned before its hour: 00739's hour goes first, and stays.
CREATE FUNCTION pg_temp.later(p_disc int, p_promo boolean) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid := pg_temp.ride('Calle 23 y L, Vedado', 2500, p_disc, 0, 0, p_promo); v_at timestamptz := now() + interval '1 hour';
BEGIN
  UPDATE public.rides SET is_scheduled = true, scheduled_at = v_at WHERE id = v_id;
  RETURN replace(pg_temp.assign_body(v_id), to_char(v_at AT TIME ZONE 'America/Santo_Domingo', 'FMHH12:MI'), 'HH:MM');
END $$;
SELECT pg_temp.check('T29 support, a ride for later with a promo',
  regexp_replace(pg_temp.later(500, true), ' [ap]\. m\. ', ' x. m. '),
  'Para las HH:MM x. m. (hora de Cuba). Recogida: Calle 23 y L, Vedado · 2,000 CUP · +500 CUP de promoción, los paga TriciGo. Abre la app.');
SELECT pg_temp.check('T30 support, a ride for later with no discount',
  regexp_replace(pg_temp.later(0, false), ' [ap]\. m\. ', ' x. m. '),
  'Para las HH:MM x. m. (hora de Cuba). Recogida: Calle 23 y L, Vedado · 2,500 CUP. Abre la app.');

-- Over the body of 00816 (after-00816.sql): the service was turned off after the request, and the
-- ride is still assigned with its discount in the push.
UPDATE public.service_type_configs SET is_active = false;
SELECT pg_temp.check('T33 support, promo, a service turned off after the request',
  pg_temp.assign_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 500, 0, 0, true)),
  'Recogida: Calle 23 y L, Vedado · 2,000 CUP · +500 CUP de promoción, los paga TriciGo. Abre la app.')
WHERE EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.admin_assign_ride_to_driver(uuid,uuid,text)'::regprocedure
                AND position('-- 00816' IN prosrc) > 0);
UPDATE public.service_type_configs SET is_active = true;

-- 7. Owner, grants, settings.
SELECT pg_temp.check('T26 the push functions keep their search_path',
  (SELECT string_agg(array_to_string(proconfig, ','), '|' ORDER BY proname) FROM pg_proc
    WHERE oid IN ('public.notify_driver_new_offer()'::regprocedure, 'public.admin_assign_ride_to_driver(uuid,uuid,text)'::regprocedure)),
  'search_path=public, pg_catalog|search_path=public, pg_catalog');
SELECT pg_temp.check('T27 no client executes a text helper',
  (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
     AND p.proname IN ('_offer_paid_back_discount_cup', '_ride_amount_text', '_offer_push_fare', '_push_fit',
                       '_offer_push_body', '_assign_push_body')
     AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE')))::text,
  '0');
SELECT pg_temp.check('T28 the six helpers exist',
  (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
     AND p.proname IN ('_offer_paid_back_discount_cup', '_ride_amount_text', '_offer_push_fare', '_push_fit',
                       '_offer_push_body', '_assign_push_body'))::text,
  '6');

-- 6. A text that fails keeps the text it had, and never stops the offer or the assignment.
DO $broken$
BEGIN
  -- Only to prove the fallback: a helper that raises.
  CREATE OR REPLACE FUNCTION public._push_fit(p_head text, p_place text, p_tail text, p_max integer, p_place_max integer)
    RETURNS text LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''broken''; END';
EXCEPTION WHEN undefined_function OR invalid_function_definition THEN NULL;
END
$broken$;
SELECT pg_temp.check('T23 new offer, broken text: the text it had',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 500, 0, 0, true)),
  'Recogida: Calle 23 y L, Vedado · Viaje 3.2 km · 2500 CUP');
SELECT pg_temp.check('T24 support, broken text: the text it had',
  pg_temp.assign_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 500, 0, 0, true)),
  'Recogida: Calle 23 y L, Vedado · 2500 CUP. Abre la app.');
SELECT pg_temp.check('T25 offers made with the broken text',
  (SELECT count(*) FROM public.ride_offers)::text, '1');

-- The fare itself fails, before the text is put together: the same.
DO $broken$
BEGIN
  CREATE OR REPLACE FUNCTION public._offer_push_fare(p_ride public.rides) RETURNS text LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''broken''; END';
END
$broken$;
SELECT pg_temp.check('T31 new offer, broken fare: the text it had',
  pg_temp.offer_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 500, 0, 0, true)),
  'Recogida: Calle 23 y L, Vedado · Viaje 3.2 km · 2500 CUP');
SELECT pg_temp.check('T32 support, broken fare: the text it had',
  pg_temp.assign_body(pg_temp.ride('Calle 23 y L, Vedado', 2500, 500, 0, 0, true)),
  'Recogida: Calle 23 y L, Vedado · 2500 CUP. Abre la app.');
