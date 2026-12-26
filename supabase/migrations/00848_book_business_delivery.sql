-- ============================================================
-- 00848 (TG-445, slice S7 of TG-5) — an employee books a shipment of a pilot business
--
-- WHY
--   00840 closed the ordinary booking to the businesses of the pilot, 00846 sets a price and 00847
--   reserves money, and nothing joins them. The ordinary booking takes the fare, the distance and the
--   company from the app, and a lost answer can become a second shipment.
--
-- WHAT
--   1. book_business_delivery(): one transaction that turns a quote into a shipment: who asks and
--      whether they may (00843), the place, the price of the quote, the reserve and the parcel. Any
--      step that fails leaves nothing. It takes no fare, distance, multiplier or company. A price needs
--      the same permission from now on (business_quote_check).
--   2. The caller's own key (p_request_key). The same key gives back the same shipment, also with a new
--      quote, so an answer that got lost is asked again. The same key with other data is refused.
--   3. The commission is 15 % for the whole life of the shipment, whatever the platform or the company
--      have: the booking writes it in the estimate snapshot, which is what completion reads.
--   4. The price does not move after that. A ride with a reserve keeps its company, its vehicle and its
--      fare and takes no stops. The discounts of today do not reach a shipment paid by a company (a
--      partner place, a code, the coupon of an apology), and the booking stops if one ever does.
--   5. business_quotes says which shipment a quote became, with which key and from which place, and the
--      rows of booked shipments go after two years, when 00792 takes the person out of the ride.
--
--   Lock order: the quote, the membership, the place, the ride, its hold, the accounts by id (00847).
--   delivery_details goes last: inserting it dispatches, and every offer locks a driver's profile.
--
-- Charging is slice S8, and no business enters the pilot before it: today's completion would charge the
-- creator's wallet and leave the reserve where it is.
-- Needs 00843, 00846 and 00847. Rehearsal: supabase/tests/00848/run.sh.
-- ============================================================

-- Half of production's deadlock_timeout (1 s): if this migration and the app wait for each other, the
-- migration is the one that gives up, whole. On 55P03 or 40P01, run it again.
SET lock_timeout = '500ms';

-- 1. What a quote became. --------------------------------------------------------------
ALTER TABLE public.business_quotes
  ADD COLUMN IF NOT EXISTS request_key uuid,
  ADD COLUMN IF NOT EXISTS request_hash text,
  ADD COLUMN IF NOT EXISTS pickup_id uuid REFERENCES public.business_pickups(id);
COMMENT ON COLUMN public.business_quotes.request_key IS
  '00848: the key the caller gave the booking. The same person, business and key are one shipment.';
COMMENT ON COLUMN public.business_quotes.request_hash IS
  '00848: a digest of what was asked, to tell a retry from another shipment with the same key.';
DO $constraint$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.business_quotes'::regclass AND conname = 'business_quotes_booked_whole') THEN
    ALTER TABLE public.business_quotes ADD CONSTRAINT business_quotes_booked_whole
      CHECK (num_nonnulls(ride_id, request_key, request_hash, pickup_id) IN (0, 4));
  END IF;
END
$constraint$;
-- Not the anonymous user: the rows of two deleted accounts end up there (00657).
CREATE UNIQUE INDEX IF NOT EXISTS business_quotes_request_key
  ON public.business_quotes (corporate_account_id, requested_by, request_key)
  WHERE requested_by <> '00000000-0000-0000-0000-000000000099';

-- 2. A shipment of the pilot: it has a reserve, or it is the one being booked in this transaction. No
-- client can write the setting, and it names one ride.
CREATE OR REPLACE FUNCTION public._business_ride(p_ride_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT COALESCE(current_setting('app.business_booking', true), '') = p_ride_id::text
      OR EXISTS (SELECT 1 FROM public.business_holds h WHERE h.ride_id = p_ride_id);
$function$;

-- 3. The booking. ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.book_business_delivery(
  p_request_key uuid, p_quote_id uuid, p_pickup_id uuid,
  p_dropoff_address text, p_recipient_name text, p_recipient_phone text, p_description text,
  p_category text DEFAULT NULL, p_weight_kg numeric DEFAULT NULL,
  p_length_cm integer DEFAULT NULL, p_width_cm integer DEFAULT NULL, p_height_cm integer DEFAULT NULL,
  p_dropoff_notes text DEFAULT NULL, p_instructions text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 -- What PostgREST gives a request, for the triggers that rely on it (00733), and nobody's temporary
 -- tables before ours.
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  c_commission CONSTANT numeric := 0.15;  -- Eduardo, 14 December: one 15 % for the pilot
  v_uid      uuid := auth.uid();
  v_ride     uuid := gen_random_uuid();
  v_quote    public.business_quotes;
  v_booked   public.business_quotes;
  v_place    public.business_pickups;
  v_address  text := btrim(p_dropoff_address);
  v_name     text := btrim(p_recipient_name);
  v_phone    text := public._normalize_recipient_phone(p_recipient_phone);
  v_what     text := btrim(replace(p_description, chr(13) || chr(10), chr(10)));
  v_category text := NULLIF(btrim(p_category), '');
  v_notes    text := NULLIF(btrim(replace(p_dropoff_notes, chr(13) || chr(10), chr(10))), '');
  v_care     text := NULLIF(btrim(replace(p_instructions, chr(13) || chr(10), chr(10))), '');
  v_wrong    text;
  v_hash     text;
  v_fare     integer;
  v_discount integer;
  v_cap      integer;
  v_budget   integer;
  v_busy     text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Inicia sesión para pedir un envío.', DETAIL = 'not_authenticated';
  END IF;
  IF p_request_key IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Falta la clave del pedido.', DETAIL = 'request_key_required';
  END IF;

  -- Somebody else's quote does not exist for this person.
  SELECT * INTO v_quote FROM public.business_quotes q WHERE q.id = p_quote_id AND q.requested_by = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese precio ya no vale. Vuelve a calcularlo.', DETAIL = 'business_quote_not_found';
  END IF;

  -- Two requests of one person to one business line up here. Taking them out of the business waits for
  -- this booking, or is seen by it.
  PERFORM 1 FROM public.corporate_employees e
  WHERE e.corporate_account_id = v_quote.corporate_account_id AND e.user_id = v_uid
  FOR NO KEY UPDATE OF e;

  -- A retry: its shipment, however things stand now, also for who left the business meanwhile.
  v_hash := md5(jsonb_build_array(p_pickup_id, v_quote.service_type, v_quote.dropoff_lat, v_quote.dropoff_lng, v_address,
    v_name, v_phone, v_what, v_category, p_weight_kg, p_length_cm, p_width_cm, p_height_cm, v_notes, v_care)::text);
  SELECT * INTO v_booked FROM public.business_quotes q
   WHERE q.corporate_account_id = v_quote.corporate_account_id AND q.requested_by = v_uid AND q.request_key = p_request_key;
  IF FOUND THEN
    IF v_booked.request_hash <> v_hash THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Este envío ya se pidió con otros datos. Míralo en tus envíos, o empieza uno nuevo.', DETAIL = 'business_request_changed';
    END IF;
    RETURN (SELECT jsonb_build_object('ride_id', r.id, 'status', r.status, 'fare_cup', v_booked.fare_cup, 'repeated', true)
            FROM public.rides r WHERE r.id = v_booked.ride_id);
  END IF;

  PERFORM public.business_quote_check(v_uid, v_quote.corporate_account_id);  -- who may, and whether the business can
  IF v_quote.ride_id IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Con ese precio ya se pidió un envío. Vuelve a calcularlo para pedir otro.', DETAIL = 'business_quote_used';
  ELSIF v_quote.expires_at <= clock_timestamp()  -- now() is when this began to wait
     -- The dollar moved the minimum of the vehicle over this price: no ride is taken under it (00813).
     OR EXISTS (SELECT 1 FROM public.service_type_configs c WHERE c.slug = v_quote.service_type AND c.min_fare_cup > v_quote.fare_cup) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El precio venció. Vuelve a calcularlo.', DETAIL = 'business_quote_expired';
  END IF;

  SELECT * INTO v_place FROM public.business_pickups p
   WHERE p.id = p_pickup_id AND p.corporate_account_id = v_quote.corporate_account_id AND p.is_active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese local ya no está en uso. Elige otro.', DETAIL = 'business_pickup_not_available';
  ELSIF abs(v_place.lat - v_quote.pickup_lat) > 1e-6 OR abs(v_place.lng - v_quote.pickup_lng) > 1e-6 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El precio es de otro punto de recogida. Vuelve a calcularlo.', DETAIL = 'business_quote_other_pickup';
  END IF;

  -- The limits of the ordinary form (deliveryForm.ts). The phone gets the delivery code and the driver
  -- calls it: a Cuban mobile. The driver reads the rest: one line, or several where it is a text.
  v_wrong := CASE
    WHEN v_address IS NULL OR v_address !~ '[[:alnum:]]' OR length(v_address) > 500 OR v_address ~ '[[:cntrl:]]' THEN 'dropoff_address'
    WHEN v_name IS NULL OR v_name !~ '[[:alpha:]]' OR length(v_name) > 200 OR v_name ~ '[[:cntrl:]]' THEN 'recipient_name'
    WHEN v_phone IS NULL OR v_phone !~ '^\+53[56][0-9]{7}$' THEN 'recipient_phone'
    WHEN v_what IS NULL OR v_what !~ '[[:alnum:]]' OR length(v_what) > 1000 OR replace(v_what, chr(10), '') ~ '[[:cntrl:]]' THEN 'package_description'
    WHEN p_weight_kg < 0.01 OR p_weight_kg > 1000 THEN 'weight'
    WHEN LEAST(p_length_cm, p_width_cm, p_height_cm) < 1 THEN 'measures'
    WHEN length(v_notes) > 200 OR replace(v_notes, chr(10), '') ~ '[[:cntrl:]]' THEN 'dropoff_notes'
    WHEN length(v_care) > 1000 OR replace(v_care, chr(10), '') ~ '[[:cntrl:]]' THEN 'special_instructions'
  END;
  IF v_wrong IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Revisa los datos del paquete y de quien lo recibe.', DETAIL = 'delivery_details_invalid', HINT = v_wrong;
  END IF;
  -- One vehicle has to take all of it, or the money would wait for nobody. The picker (00719, 00781) shows the
  -- largest of each measure among the same vehicles: it can say yes to a parcel that none of them takes.
  IF NOT EXISTS (
    SELECT 1 FROM public.vehicles v
    JOIN public.driver_profiles dp ON dp.id = v.driver_id
    JOIN public.users u ON u.id = dp.user_id
    WHERE v.type::text = ANY (public._vehicle_types_for_service(v_quote.service_type)::text[])
      AND v.is_active AND v.accepts_cargo AND dp.status = 'approved'
      AND dp.last_heartbeat_at > now() - interval '30 days'
      AND u.is_test = COALESCE((SELECT me.is_test FROM public.users me WHERE me.id = v_uid), false)
      AND (p_weight_kg IS NULL OR v.max_cargo_weight_kg >= p_weight_kg)
      AND (p_length_cm IS NULL OR v.max_cargo_length_cm >= p_length_cm)
      AND (p_width_cm IS NULL OR v.max_cargo_width_cm >= p_width_cm)
      AND (p_height_cm IS NULL OR v.max_cargo_height_cm >= p_height_cm)
      AND (v_category IS NULL OR v_category = ANY (v.accepted_cargo_categories::text[]))) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ningún conductor con ese vehículo puede llevar este paquete. Elige otro vehículo.', DETAIL = 'business_parcel_does_not_fit';
  END IF;

  BEGIN
    PERFORM set_config('app.business_booking', v_ride::text, true);
    INSERT INTO public.rides (id, customer_id, corporate_account_id, payment_method, service_type, ride_mode,
      pickup_location, pickup_address, pickup_notes, dropoff_location, dropoff_address, dropoff_notes,
      estimated_fare_cup, estimated_fare_trc, estimated_distance_m, estimated_duration_s, surge_multiplier)
    VALUES (v_ride, v_uid, v_quote.corporate_account_id, 'corporate', v_quote.service_type, 'cargo',
      ST_SetSRID(ST_MakePoint(v_place.lng, v_place.lat), 4326), v_place.address, v_place.instructions,
      ST_SetSRID(ST_MakePoint(v_quote.dropoff_lng, v_quote.dropoff_lat), 4326), v_address, v_notes,
      v_quote.fare_cup, v_quote.fare_cup, v_quote.distance_m, v_quote.duration_s, v_quote.surge_multiplier)
    RETURNING estimated_fare_cup, discount_amount_cup INTO v_fare, v_discount;
  EXCEPTION WHEN unique_violation OR raise_exception THEN
    GET STACKED DIAGNOSTICS v_busy = CONSTRAINT_NAME;
    IF v_busy <> 'rides_one_active_per_customer_slot' AND SQLERRM <> 'customer_has_active_ride' THEN
      RAISE;
    END IF;
    -- One ride at a time per person, a personal one or a shipment (D6, 00769). Which one is in the way?
    SELECT CASE WHEN public._business_ride(r.id) THEN 'shipment' ELSE 'personal' END INTO v_busy
    FROM public.rides r
    WHERE r.customer_id = v_uid AND r.requester_rides_along AND r.status NOT IN ('completed', 'canceled', 'disputed')
      AND NOT (COALESCE(r.is_scheduled, false) AND NOT COALESCE(r.scheduled_notified, false))
    LIMIT 1;
    v_busy := COALESCE(v_busy, 'personal');  -- it ended in this instant
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'business_requester_busy', HINT = v_busy,
      MESSAGE = CASE v_busy WHEN 'personal' THEN 'Tienes un viaje tuyo en curso. Cuando termine puedes pedir este envío.'
                            ELSE 'Ya tienes un envío en curso. Cuando termine puedes pedir otro.' END;
  END;

  -- The commission of the pilot, in place of the one the insert worked out.
  UPDATE public.ride_pricing_snapshots s
     SET commission_rate = c_commission, commission_amount = round(v_quote.fare_cup * c_commission)::integer,
         corporate_commission_rate = c_commission, default_commission_rate_snapshot = c_commission
   WHERE s.ride_id = v_ride AND s.snapshot_type = 'estimate' AND s.total = v_quote.fare_cup;
  IF NOT FOUND OR v_fare IS DISTINCT FROM v_quote.fare_cup OR v_discount <> 0 THEN
    -- Completion would charge something else than the quote: better no shipment.
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No pudimos guardar el precio del envío. Inténtalo de nuevo.', DETAIL = 'business_price_not_saved';
  END IF;

  BEGIN
    PERFORM public._business_hold_open(v_ride, v_quote.fare_cup);
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Hay otro movimiento de este negocio en curso. Inténtalo de nuevo.', DETAIL = 'business_busy';
  END;

  -- The limits the business gave itself, with its account locked: two bookings cannot pass them together.
  -- No figures: whoever asks may not see them.
  SELECT ca.per_ride_cap_trc, ca.monthly_budget_trc INTO v_cap, v_budget
  FROM public.corporate_accounts ca WHERE ca.id = v_quote.corporate_account_id;
  IF v_cap > 0 AND v_quote.fare_cup > v_cap THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este envío cuesta más de lo que el negocio paga por envío. Avísale a su administrador.', DETAIL = 'corporate_over_ride_cap';
  ELSIF v_budget > 0 AND v_budget <
      (SELECT COALESCE(sum(cr.fare_trc), 0) FROM public.corporate_rides cr
        WHERE cr.corporate_account_id = v_quote.corporate_account_id
          AND cr.created_at >= (date_trunc('month', now() AT TIME ZONE public.cuba_tz()) AT TIME ZONE public.cuba_tz()))
      + (SELECT COALESCE(sum(h.amount_cup), 0) FROM public.business_holds h
          WHERE h.corporate_account_id = v_quote.corporate_account_id AND h.status = 'active') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Con este envío el negocio pasa su presupuesto del mes. Avísale a su administrador.', DETAIL = 'corporate_over_monthly_budget';
  END IF;

  UPDATE public.business_quotes
     SET ride_id = v_ride, request_key = p_request_key, request_hash = v_hash, pickup_id = p_pickup_id
   WHERE id = v_quote.id;
  PERFORM set_config('app.business_booking', '', true);  -- from here its reserve says what it is

  -- This dispatches, and every offer takes its driver's row, now with the accounts of the business in hand.
  -- Behind a driver who is ending another ride it does not wait: the shipment stands, and the job of the
  -- searches without offers sends it out (00711 does the same).
  PERFORM set_config('lock_timeout', '500ms', true);
  INSERT INTO public.delivery_details (ride_id, package_description, recipient_name, recipient_phone, package_category,
    estimated_weight_kg, package_length_cm, package_width_cm, package_height_cm, special_instructions, client_accompanies)
  VALUES (v_ride, v_what, v_name, v_phone, v_category, p_weight_kg, p_length_cm, p_width_cm, p_height_cm, v_care, false);

  RETURN jsonb_build_object('ride_id', v_ride, 'status', 'searching', 'fare_cup', v_quote.fare_cup, 'repeated', false);
END;
$function$;

-- A credit or another booking of the same business takes its accounts for a moment. Without a limit the
-- person would wait until their request is cut, with no reason given.
ALTER FUNCTION public._business_hold_open(uuid, integer) SET lock_timeout TO '3s';

-- 4. The reserve is worth one price: nobody changes it, nor the vehicle it is for, nor who pays it. ------
CREATE OR REPLACE FUNCTION public.tg_rides_business_price_fixed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public._business_ride(OLD.id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El precio y el vehículo de un envío de un negocio no cambian después de pedirlo. Hay que cancelarlo y pedir otro.',
      DETAIL = 'business_price_fixed';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE TRIGGER trg_rides_business_price_fixed
  -- The columns of rides_validate_promo_discount too, which works the discount out before this one runs.
  BEFORE UPDATE OF corporate_account_id, payment_method, service_type, estimated_fare_cup, estimated_fare_trc,
    promo_code_id, discount_amount_cup, shared_ride, shared_ride_seats_occupied, dropoff_location ON public.rides
  FOR EACH ROW WHEN (OLD.corporate_account_id IS NOT NULL
    AND (NEW.corporate_account_id, NEW.payment_method, NEW.service_type, NEW.estimated_fare_cup, NEW.estimated_fare_trc, NEW.discount_amount_cup)
        IS DISTINCT FROM (OLD.corporate_account_id, OLD.payment_method, OLD.service_type, OLD.estimated_fare_cup, OLD.estimated_fare_trc, OLD.discount_amount_cup))
  EXECUTE FUNCTION public.tg_rides_business_price_fixed();

-- No stops: each one changes the price of the ride (00386).
CREATE OR REPLACE FUNCTION public.tg_ride_waypoints_price_fixed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public._business_ride(NEW.ride_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'A un envío de un negocio no se le agregan paradas.', DETAIL = 'business_price_fixed';
  END IF;
  RETURN NEW;
END;
$function$;
-- Its name comes after trg_ride_waypoints_client_guard (00655), which says first whose ride it is.
CREATE OR REPLACE TRIGGER trg_ride_waypoints_price_fixed
  BEFORE INSERT OR UPDATE OF ride_id ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_waypoints_price_fixed();

-- 5. The two functions of 00846 and 00847 that say who and what comes in. ----------------------------
DO $patch$
DECLARE
  v_fn   regprocedure;
  v_old  text;
  v_new  text;
  v_at   text;
  v_put  text;
  v_md5  text;
  v_def  text;
BEGIN
  FOR v_fn, v_old, v_new, v_at, v_put IN VALUES
    -- The ride gate lets the shipment being booked in.
    ('public.tg_rides_validate_corporate()'::regprocedure, '97fdd6c3a11b9d985a8635b812895eac', '2cd1ceecc85c90d8fefa2ec39599e8a0',
$a$BEGIN
  IF NEW.corporate_account_id IS NULL THEN
    IF NEW.payment_method = 'corporate' THEN
$a$, $b$BEGIN
  -- 00848: a shipment of the pilot. The booking checked all that follows, against its reserve.
  IF public._business_ride(NEW.id) THEN
    RETURN NEW;
  END IF;
  IF NEW.corporate_account_id IS NULL THEN
    IF NEW.payment_method = 'corporate' THEN
$b$),
    -- A price, and a booking, are for who has the permission of 00843.
    ('public.business_quote_check(uuid,uuid)'::regprocedure, 'a2e4bc5d11079fb12399f2c47582fddd', 'ca194e1f87e1c75b0d142a30aa570ab5',
$a$  IF v_status <> 'approved' THEN
$a$, $b$  -- 00848: the price says whether the business has the money. Only for who may spend it.
  IF NOT EXISTS (SELECT 1 FROM public.corporate_employees e WHERE e.corporate_account_id = p_account_id
                   AND e.user_id = p_user_id AND e.is_active AND e.can_book) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No tienes permiso para pedir envíos de este negocio. Pídeselo a su administrador.', DETAIL = 'business_booking_not_allowed';
  END IF;
  IF v_status <> 'approved' THEN
$b$)
  LOOP
    v_at := replace(v_at, chr(13), '');
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_fn;
    IF v_md5 = v_old THEN
      v_def := pg_get_functiondef(v_fn);
      IF (length(v_def) - length(replace(v_def, v_at, ''))) / length(v_at) <> 1 THEN
        RAISE EXCEPTION '00848: the patched segment is not exactly once in %', v_fn;
      END IF;
      EXECUTE replace(v_def, v_at, replace(v_put, chr(13), ''));
    ELSIF v_md5 <> v_new THEN
      RAISE EXCEPTION '00848: % has an unknown body (md5 %): re-read it from prod and redo the patch', v_fn, v_md5;
    END IF;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_fn;
    IF v_md5 <> v_new THEN
      RAISE EXCEPTION '00848: the patched body of % has md5 %, expected %', v_fn, v_md5, v_new;
    END IF;
  END LOOP;
END
$patch$;

-- 6. The person of a quote stays as long as the one of its ride (00792). ------------------
SELECT cron.unschedule('prune-business-quotes') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prune-business-quotes');
SELECT cron.schedule('prune-business-quotes', '41 * * * *',
  $$DELETE FROM public.business_quotes WHERE (ride_id IS NULL AND expires_at < now() - interval '1 day') OR created_at < now() - interval '730 days'$$);
COMMENT ON TABLE public.business_quotes IS
  '00846: prices the server gave for shipments of a pilot business. ride_id is the shipment booked with it (00848), one at most. Written only by issue_business_quote() and book_business_delivery(). The cron job prune-business-quotes deletes the unused ones a day after they expire and the rest after two years.';

-- Who may call what. -------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._business_ride(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_rides_business_price_fixed() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_ride_waypoints_price_fixed() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.book_business_delivery(uuid, uuid, uuid, text, text, text, text, text, numeric, integer, integer, integer, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public._business_ride(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.book_business_delivery(uuid, uuid, uuid, text, text, text, text, text, numeric, integer, integer, integer, text, text) TO authenticated;

-- Pasted from Windows (CRLF), a body carries carriage returns: rewrite it without them.
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public._business_ride(uuid)', 'public.tg_rides_business_price_fixed()', 'public.tg_ride_waypoints_price_fixed()',
    'public.book_business_delivery(uuid,uuid,uuid,text,text,text,text,text,numeric,integer,integer,integer,text,text)']::regprocedure[] LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

-- Assert the end state. ------------------------------------------------------------------------
DO $check$
DECLARE
  v_role text;
  v_book regprocedure := 'public.book_business_delivery(uuid,uuid,uuid,text,text,text,text,text,numeric,integer,integer,integer,text,text)';
BEGIN
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'book_business_delivery') <> 1 THEN
    RAISE EXCEPTION '00848: book_business_delivery has to exist once, or PostgREST cannot choose';
  END IF;
  IF has_function_privilege('anon', v_book, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_book, 'EXECUTE') THEN
    RAISE EXCEPTION '00848: only a signed-in person calls book_business_delivery';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_function_privilege(v_role, 'public._business_ride(uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION '00848: % can call _business_ride', v_role;
    END IF;
    IF has_any_column_privilege(v_role, 'public.business_quotes', 'SELECT, INSERT, UPDATE') THEN
      RAISE EXCEPTION '00848: % can use business_quotes', v_role;
    END IF;
  END LOOP;
  IF NOT (SELECT proconfig @> ARRAY['lock_timeout=3s'] FROM pg_proc WHERE oid = 'public._business_hold_open(uuid,integer)'::regprocedure) THEN
    RAISE EXCEPTION '00848: _business_hold_open waits without a limit';
  END IF;
  -- What the booking leans on.
  IF (SELECT count(*) FROM pg_trigger t WHERE t.tgenabled = 'O' AND (t.tgrelid, t.tgname) IN (
        ('public.rides'::regclass, 'trg_rides_validate_corporate'), ('public.rides'::regclass, 'rides_create_estimate_snapshot'),
        ('public.rides'::regclass, 'trg_rides_business_price_fixed'), ('public.ride_waypoints'::regclass, 'trg_ride_waypoints_price_fixed'),
        ('public.delivery_details'::regclass, 'trg_dispatch_on_delivery_details'))) <> 5 THEN
    RAISE EXCEPTION '00848: a trigger the booking needs is missing or off';
  END IF;
  IF to_regclass('public.rides_one_active_per_customer_slot') IS NULL THEN
    RAISE EXCEPTION '00848: the index that allows one ride at a time (00769) is missing';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'prune-business-quotes' AND active AND command LIKE '%730 days%') <> 1 THEN
    RAISE EXCEPTION '00848: the job prune-business-quotes does not delete the old bookings';
  END IF;
END
$check$;

RESET lock_timeout;
