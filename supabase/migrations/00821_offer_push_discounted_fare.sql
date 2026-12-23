-- 00821_offer_push_discounted_fare.sql
--
-- The push of an offer says the fare the rider pays, and what TriciGo adds (TG-102).
--
-- Eduardo, 2026-12-23: "sí en los dos lados. La oferta dice '+500 CUP de promoción, los paga TriciGo'
-- y el aviso al teléfono muestra el mismo monto". A ride of 2,500 CUP with a promo of 500: the card
-- shows 2,000 (riderExpectedFareCup: the estimate minus the discount) and the push said 2,500. Now
-- the push says the card's number, and adds the card's words when the platform pays the promo back
-- to the driver:
--   "Recogida: <dirección> · Viaje 3.2 km · 2,000 CUP · +500 CUP de promoción, los paga TriciGo"
--
-- Which discounts the driver gets back (complete_ride_and_pay, the block 00481 added and 00560
-- opened): promo_disc = discount_amount_cup - shared_ride_discount_cup, paid when promo_disc > 0 AND
-- (promo_code_id IS NOT NULL OR partner_discount_cup > 0): a promo code (typed, the signup code's
-- promotion of 00665, the apology coupon of 00674) or a partner place's discount (00559/00560). The
-- shared-ride discount (00347) is never paid back: the driver's side of it is the street cash of the
-- extra riders. There is no level, referral or corporate fare discount: the referral pays a wallet
-- bonus, the level is a badge, a company pays a lower commission, not a lower fare. All of these
-- columns are written by the BEFORE INSERT triggers of rides, before dispatch inserts the offer, so
-- the ride already says it when the push goes out.
--
-- A ride with no discount keeps today's text byte for byte (its fare plain, "2500 CUP", in CUP even on
-- a TriciCoin ride). A ride with a discount writes its amounts as the card does (formatRideAmount):
-- "2,000 CUP", or "2,000 TriciCoin" on a ride paid in full with TriciCoin and not split. To keep the
-- added words on the phone's screen the body of a discounted offer aims at 100 characters: the pickup
-- address gives way (never under 15 characters), with "…" where it is cut.
--
-- Two functions, patched in place from the live body, each behind its md5:
--   notify_driver_new_offer()                       568cb4184bc590ad7be287fcf4372b69 (00781)
--     -> a7167d8fc0881f89605972347edadc9d
--   admin_assign_ride_to_driver(uuid,uuid,text)     71499ed45801a9d1fa7f3140ef9b4691 (00739 over 00781)
--     -> d0500d92ee66103a9d20c412f2141063
--   the same one after 00816                        76058720386155402c9f2786ad449202
--     => 8660dd468f58fc4cc1d07f988a17cebf
-- 00816 (a service turned off keeps the rides already requested) goes in before this one, or is not in
-- at all: if this one went first, 00816 would find a body it does not know and stop.
-- The two bodies of today were read in production on 2026-12-23 (read only). They are what 00356 + 00708 + 00781
-- leave for the push, and 00628 + 00671 + 00677 + 00683 + 00753 + 00781 + 00739 for the assignment.
-- With any other body this migration stops with nothing applied. To read them again:
--   SELECT p.oid::regprocedure, md5(replace(p.prosrc, chr(13), '')), p.proconfig
--   FROM pg_proc p WHERE p.oid IN ('public.notify_driver_new_offer()'::regprocedure,
--                                  'public.admin_assign_ride_to_driver(uuid,uuid,text)'::regprocedure);
--
-- A failing text never stops the offer nor the assignment: the new text is built by
-- _offer_push_discounted_body / _assign_push_discounted_body, which return NULL on any error, and the
-- push then keeps today's text. The patched functions keep their owner, grants, SECURITY DEFINER,
-- search_path and their own exception handling.
-- A second run finds the new bodies and changes nothing. A later migration that redefines one of the
-- two functions starts from the body this one leaves and keeps its "-- 00821" line.
-- Rehearsal: supabase/tests/00821/run.sh, and mutants.sh.

SET LOCAL lock_timeout = '5s';

-- 1. The texts ----------------------------------------------------------------------------------

-- What TriciGo adds to the driver's pay for this ride's discount, in CUP; 0 when nothing.
CREATE OR REPLACE FUNCTION public._offer_paid_back_discount_cup(p_ride public.rides)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = public, pg_catalog
AS $fn$
  SELECT CASE
    WHEN GREATEST(COALESCE(p_ride.discount_amount_cup, 0) - COALESCE(p_ride.shared_ride_discount_cup, 0), 0) > 0
     AND (p_ride.promo_code_id IS NOT NULL OR COALESCE(p_ride.partner_discount_cup, 0) > 0)
    THEN GREATEST(COALESCE(p_ride.discount_amount_cup, 0) - COALESCE(p_ride.shared_ride_discount_cup, 0), 0)
    ELSE 0
  END
$fn$;

-- An amount of the ride in its unit, as formatRideAmount writes it: "2,000 CUP", "2,000 TriciCoin".
CREATE OR REPLACE FUNCTION public._ride_amount_text(p_ride public.rides, p_cup integer)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_catalog
AS $fn$
  SELECT to_char(round(COALESCE(p_cup, 0)), 'FM999,999,999,990')
      || CASE WHEN p_ride.payment_method::text = 'tricicoin' AND p_ride.is_split IS DISTINCT FROM true
              THEN ' TriciCoin' ELSE ' CUP' END
$fn$;

-- The fare the rider pays and, when TriciGo pays the discount back, the card's words. NULL for a ride
-- with no discount: its push keeps today's text.
CREATE OR REPLACE FUNCTION public._offer_push_fare(p_ride public.rides)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_catalog
AS $fn$
  SELECT CASE WHEN COALESCE(p_ride.discount_amount_cup, 0) > 0 THEN
    public._ride_amount_text(p_ride, GREATEST(COALESCE(p_ride.estimated_fare_cup, 0) - p_ride.discount_amount_cup, 0))
    || CASE WHEN public._offer_paid_back_discount_cup(p_ride) > 0
            THEN ' · +' || public._ride_amount_text(p_ride, public._offer_paid_back_discount_cup(p_ride))
                 || ' de promoción, los paga TriciGo'
            ELSE '' END
  END
$fn$;

-- head || place || tail in p_max characters: the place gives way, never under 15 nor over p_place_max.
CREATE OR REPLACE FUNCTION public._push_fit(p_head text, p_place text, p_tail text, p_max integer, p_place_max integer)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_catalog
AS $fn$
  SELECT p_head
      || CASE WHEN length(COALESCE(p_place, '')) <= w.room THEN COALESCE(p_place, '')
              ELSE left(p_place, w.room - 1) || '…' END
      || p_tail
  FROM (SELECT LEAST(p_place_max, GREATEST(p_max - length(p_head) - length(p_tail), 15)) AS room) w
$fn$;

-- The body of a new or re-armed offer with a discount; NULL without one, or when anything fails.
CREATE OR REPLACE FUNCTION public._offer_push_discounted_body(p_ride public.rides, p_trip_km numeric)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_catalog
AS $fn$
DECLARE
  v_fare text;
BEGIN
  -- Here and not in DECLARE: the EXCEPTION of a block does not cover its declarations.
  v_fare := public._offer_push_fare(p_ride);
  IF v_fare IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN public._push_fit('Recogida: ', p_ride.pickup_address,
    CASE WHEN p_trip_km > 0 THEN ' · Viaje ' || p_trip_km || ' km' ELSE '' END || ' · ' || v_fare, 100, 50);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[_offer_push_discounted_body] ride %: % %', p_ride.id, SQLSTATE, SQLERRM;
  RETURN NULL;
END;
$fn$;

-- The body of the push of a ride support assigned, with a discount; NULL without one, or on failure.
CREATE OR REPLACE FUNCTION public._assign_push_discounted_body(p_ride public.rides)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_catalog
AS $fn$
DECLARE
  v_fare text;
BEGIN
  -- Here and not in DECLARE: the EXCEPTION of a block does not cover its declarations.
  v_fare := public._offer_push_fare(p_ride);
  IF v_fare IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN public._push_fit('Recogida: ', COALESCE(p_ride.pickup_address, '—'), ' · ' || v_fare || '. Abre la app.', 100, 60);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[_assign_push_discounted_body] ride %: % %', p_ride.id, SQLSTATE, SQLERRM;
  RETURN NULL;
END;
$fn$;

-- A copy of this file saved with Windows line ends leaves carriage returns in the helpers' bodies:
-- recreate them from the catalog without them (CREATE OR REPLACE keeps the grants).
DO $crlf$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('_offer_paid_back_discount_cup', '_ride_amount_text', '_offer_push_fare', '_push_fit',
                        '_offer_push_discounted_body', '_assign_push_discounted_body')
      AND position(chr(13) IN p.prosrc) > 0
  LOOP
    EXECUTE replace(pg_get_functiondef(r.oid), chr(13), '');
  END LOOP;
END
$crlf$;

-- Only the two pushes call them, as their owner.
REVOKE ALL ON FUNCTION public._offer_paid_back_discount_cup(public.rides) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ride_amount_text(public.rides, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._offer_push_fare(public.rides) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._push_fit(text, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._offer_push_discounted_body(public.rides, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._assign_push_discounted_body(public.rides) FROM PUBLIC, anon, authenticated;

-- 2. The two pushes -----------------------------------------------------------------------------

-- p_old_md5 and p_new_md5: each body it knows, and the one it becomes, in the same order.
CREATE OR REPLACE FUNCTION pg_temp.m00821_patch(p_fn text, p_old_md5 text[], p_new_md5 text[], p_from text, p_to text)
RETURNS void
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_oid oid := to_regprocedure(p_fn);
  v_md5 text;
  v_want text;
  v_def text;
  v_from text := replace(p_from, chr(13), '');
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION '00821: % is missing', p_fn;
  END IF;
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = ANY (p_new_md5) THEN
    RAISE NOTICE '00821: % already patched', p_fn;
    RETURN;
  END IF;
  v_want := p_new_md5[array_position(p_old_md5, v_md5)];
  IF v_want IS NULL THEN
    RAISE EXCEPTION '00821: % has a body this migration does not know (md5 %, expected %): read the live body and redo the patch',
      p_fn, v_md5, array_to_string(p_old_md5, ' or ');
  END IF;
  v_def := replace(pg_get_functiondef(v_oid), chr(13), '');
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION '00821: % does not have exactly once: %', p_fn, v_from;
  END IF;
  EXECUTE replace(v_def, v_from, replace(p_to, chr(13), ''));
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 IS DISTINCT FROM v_want THEN
    RAISE EXCEPTION '00821: % ended with md5 %, expected %', p_fn, v_md5, v_want;
  END IF;
END
$fn$;

SELECT pg_temp.m00821_patch('public.notify_driver_new_offer()',
  ARRAY['568cb4184bc590ad7be287fcf4372b69'], ARRAY['a7167d8fc0881f89605972347edadc9d'],
$p$    || ' · ' || v_fare_label;
$p$,
$p$    || ' · ' || v_fare_label;
  -- 00821: with a discount, the fare the rider pays and what TriciGo adds, as the offer card says.
  v_body := COALESCE(public._offer_push_discounted_body(v_ride, v_trip_km), v_body);
$p$);

SELECT pg_temp.m00821_patch('public.admin_assign_ride_to_driver(uuid,uuid,text)',
  ARRAY['71499ed45801a9d1fa7f3140ef9b4691', '76058720386155402c9f2786ad449202'],
  ARRAY['d0500d92ee66103a9d20c412f2141063', '8660dd468f58fc4cc1d07f988a17cebf'],
$p$                  || 'Recogida: ' || left(COALESCE(v_ride.pickup_address, '—'), 60)
                  || ' · ' || COALESCE(v_ride.estimated_fare_cup, 0) || ' CUP. Abre la app.',
$p$,
$p$                  || COALESCE(public._assign_push_discounted_body(v_ride),  -- 00821: the fare after the discount
                  'Recogida: ' || left(COALESCE(v_ride.pickup_address, '—'), 60)
                  || ' · ' || COALESCE(v_ride.estimated_fare_cup, 0) || ' CUP. Abre la app.'),
$p$);

-- 3. Checks, on every run ----------------------------------------------------------------------
DO $check$
DECLARE
  v_fn record;
BEGIN
  FOR v_fn IN
    SELECT p.oid, p.proname, p.proowner, p.prosecdef, p.proconfig, p.prosrc FROM pg_proc p
    WHERE p.oid IN ('public.notify_driver_new_offer()'::regprocedure,
                    'public.admin_assign_ride_to_driver(uuid,uuid,text)'::regprocedure)
  LOOP
    IF pg_get_userbyid(v_fn.proowner) <> 'postgres' OR NOT v_fn.prosecdef
       OR NOT ('search_path=public, pg_catalog' = ANY (COALESCE(v_fn.proconfig, '{}')))
       OR (SELECT count(*) FROM unnest(v_fn.proconfig) c WHERE c LIKE 'search_path=%') <> 1 THEN
      RAISE EXCEPTION '00821: % must be owned by postgres and SECURITY DEFINER with search_path public, pg_catalog (owner %, definer %, settings %)',
        v_fn.proname, pg_get_userbyid(v_fn.proowner), v_fn.prosecdef, v_fn.proconfig;
    END IF;
    IF position('-- 00821' IN v_fn.prosrc) = 0 OR position('EXCEPTION WHEN OTHERS' IN v_fn.prosrc) = 0 THEN
      RAISE EXCEPTION '00821: % lost its patch or its exception handling', v_fn.proname;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.notify_driver_new_offer()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.notify_driver_new_offer()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_assign_ride_to_driver(uuid,uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_assign_ride_to_driver(uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00821: the grants of the two pushes changed';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
             WHERE p.pronamespace = 'public'::regnamespace
               AND p.proname IN ('_offer_paid_back_discount_cup', '_ride_amount_text', '_offer_push_fare', '_push_fit',
                                 '_offer_push_discounted_body', '_assign_push_discounted_body')
               AND (has_function_privilege('anon', p.oid, 'EXECUTE')
                    OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))) THEN
    RAISE EXCEPTION '00821: a client can execute a text helper';
  END IF;
END
$check$;

RESET lock_timeout;
