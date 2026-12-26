-- 00861 (TG-478): a triciclo takes up to 6 people, and a ride is offered only to vehicles with seats
-- for everyone.
--
-- Eduardo, 2026-12-25: a triciclo carries up to 6. The number of seats is each vehicle's own
-- (vehicles.capacity, written by its driver): 161 of the 185 triciclos in use say 6 or more, 24 say
-- 2 to 5. Nothing compared rides.passenger_count with it, so a group of 6 could get a triciclo of 4.
--
--   1. _ride_people(ride): how many travel. An app that does not send passenger_count still says the
--      seats of a shared ride.
--   2. _chosen_vehicle_carries(ride, driver) already answered for deliveries (00781). Now it answers
--      for people too, so support's offer, its assignment, its list of drivers and a ride given back
--      to its driver follow the rule without a change of their own.
--      One person fits in any vehicle, as today. A group needs seats written: 0 is not a yes.
--      In a delivery the number of people does not count.
--   3. dispatch_ride and the "Conéctate" push ask it. dispatch_ride applies its limit (a rider with a
--      low rating, first round) after the filters: before, the 5 nearest could all be too small and
--      nobody got the ride.
--   4. "Compartir viaje" took its seats from service_type_configs.max_passengers (4). With 6 there its
--      discount would go from 21 % to 35 % at most, which nobody decided. It has its own number now,
--      platform_config.shared_ride_seats, that starts at the value max_passengers has today.
--   5. max_passengers of triciclo_basico is 6, so support can move a ride of 5 or 6 people to it. When
--      support changes the vehicle of a shared ride, its people stay in passenger_count: the change
--      clears the seats, and the ride would go on as one person.
--   6. A driver can lower the seats of his vehicle with an offer on his screen (00745). So the vehicle is
--      asked again when it counts, in the two triggers of "Solo mensajería" (00781, section C):
--        * rides_driver_mode_check, at the write that gives a ride to a driver: accepting, support's
--          assignment and a ride given back. It answers for all three, and accept_ride_v2 is not touched:
--          a second accept of the same offer never gets to that write, and says what it says today.
--        * ride_offers_withdraw_check, at the write of an offer.
--      And vehicles_withdraw_offers takes back the offers that no longer fit when the vehicle changes: the
--      driver reads that the offer is gone, and the next round does not wait for its time to run out.
--      Both apply to deliveries too, with the rule of 00781 (category, weight, size).
--      Locks: accepting takes the ride, the offer and then the driver's profile. Saving a vehicle takes
--      the vehicle and then the profile (00745), so whoever has the profile goes first and the other one
--      reads what it left. The offers come after the profile there, the other way round, so an offer
--      somebody holds is skipped, never waited for: whoever holds it asks for the profile next, and
--      rides_driver_mode_check refuses the ride.
--
-- Order: right after the web deploy of the same pull request, and before anything that lets a rider say
-- 4 to 6 people (the web of #2140 and the 2.0.0 apps). The web before that deploy reads the seats of
-- the discount from max_passengers: with 6 there it would show a price below what is charged.
-- 00855 (#2160) goes before this one: it stops at the dispatch_ride that this file leaves.
-- To go back: first max_passengers = 4 (the old trigger reads it), then the old bodies and the trigger
-- vehicles_withdraw_offers, then delete the shared_ride_seats row, or applying this file again would not
-- set the 6.

-- The trigger of vehicles waits for the writes in progress, and new ones wait for it. Under
-- deadlock_timeout (1 s): on a cycle with the apps this file is the one undone. Run it again.
SET LOCAL lock_timeout = '500ms';

-- ── 1. How many people travel ───────────────────────────────

CREATE OR REPLACE FUNCTION public._ride_people(p_ride public.rides)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT GREATEST(1, p_ride.passenger_count,
                  CASE WHEN p_ride.shared_ride THEN p_ride.shared_ride_seats_occupied END)
$function$;
REVOKE ALL ON FUNCTION public._ride_people(public.rides) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._ride_people(public.rides) TO service_role;

-- ── 2. The vehicle the driver works with carries this ride ──

DO $guard$
DECLARE v_md5 text;
BEGIN
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc
   WHERE oid = to_regprocedure('public._chosen_vehicle_carries(public.rides,uuid)');
  IF v_md5 IS NULL OR v_md5 NOT IN ('06e76ec75df42b53d32502d2d8674fd6', '3d2a408396d2ee894281a12a009a6464') THEN
    RAISE EXCEPTION '00861: _chosen_vehicle_carries has an unknown body (md5 %): start from it', v_md5;
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public._chosen_vehicle_carries(p_ride public.rides, p_driver_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN COALESCE(p_ride.ride_mode::text, '') = 'cargo' OR p_ride.service_type = 'mensajeria' THEN
      EXISTS (
        SELECT 1 FROM public.vehicles v
         LEFT JOIN public.delivery_details dd ON dd.ride_id = p_ride.id
         WHERE v.driver_id = p_driver_id AND v.is_active AND v.accepts_cargo IS TRUE
           AND (dd.package_category IS NULL OR (
                 v.accepted_cargo_categories IS NOT NULL
                 AND array_length(v.accepted_cargo_categories, 1) > 0
                 AND dd.package_category = ANY(v.accepted_cargo_categories::text[])))
           AND (dd.estimated_weight_kg IS NULL
                OR (v.max_cargo_weight_kg IS NOT NULL AND v.max_cargo_weight_kg >= dd.estimated_weight_kg))
           AND (dd.package_length_cm IS NULL
                OR (v.max_cargo_length_cm IS NOT NULL AND v.max_cargo_length_cm >= dd.package_length_cm))
           AND (dd.package_width_cm IS NULL
                OR (v.max_cargo_width_cm IS NOT NULL AND v.max_cargo_width_cm >= dd.package_width_cm))
           AND (dd.package_height_cm IS NULL
                OR (v.max_cargo_height_cm IS NOT NULL AND v.max_cargo_height_cm >= dd.package_height_cm)))
    ELSE  -- 00861: seats for everyone. One person fits in any vehicle.
      public._ride_people(p_ride) = 1 OR EXISTS (
        SELECT 1 FROM public.vehicles v
         WHERE v.driver_id = p_driver_id AND v.is_active AND v.capacity >= public._ride_people(p_ride))
    END
$function$;

-- ── 6. The vehicle changes with an offer on the screen ──────

CREATE OR REPLACE FUNCTION public.tg_vehicles_withdraw_offers()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_offers uuid[];
BEGIN
  -- 00861. The guard of vehicles (00745) has it already for almost every writer.
  PERFORM 1 FROM public.driver_profiles WHERE id = NEW.driver_id FOR NO KEY UPDATE;
  SELECT array_agg(x.id) INTO v_offers FROM (
    SELECT o.id FROM public.ride_offers o
      JOIN public.rides r ON r.id = o.ride_id
     WHERE o.driver_profile_id = NEW.driver_id AND o.status = 'pending' AND o.expires_at > clock_timestamp()
       AND NOT public._chosen_vehicle_carries(r, NEW.driver_id)
       FOR UPDATE OF o SKIP LOCKED) x;
  -- As "Solo mensajería" takes one back (00781): it does not count in his acceptance.
  UPDATE public.ride_offers
     SET status = 'expired', withdrawn_at = clock_timestamp(), expires_at = LEAST(expires_at, now())
   WHERE id = ANY (v_offers) AND status = 'pending';
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION public.tg_vehicles_withdraw_offers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tg_vehicles_withdraw_offers() TO service_role;

-- ── 3, 4 and 6. Eight live bodies, each changed in one place ──

-- dispatch_ride has two rows: with and without 00855, which changes another line of it.
DO $patch$
DECLARE
  r     record;
  v_def text;
  v_md5 text;
  i     integer;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.dispatch_ride(uuid,integer)', 'e8e31b6d01bb285d9409b87ab7605f03', '0bbade3ddae02e180c2be1cd23c1d1cd',
     ARRAY[$t$    v_ride.service_type,
    v_limit,
    v_eff_radius,
$t$, $t$                  WHERE x.ride_id=p_ride_id AND x.driver_profile_id=fbd.id) -- 00753
  ON CONFLICT$t$],
     ARRAY[$t$    v_ride.service_type,
    0,  -- 00861: the limit goes last, over the drivers who can take this ride
    v_eff_radius,
$t$, $t$                  WHERE x.ride_id=p_ride_id AND x.driver_profile_id=fbd.id) -- 00753
  AND public._chosen_vehicle_carries(v_ride, fbd.id)  -- 00861: with seats for everyone
  ORDER BY fbd.composite DESC
  LIMIT (CASE WHEN v_limit > 0 THEN v_limit END)
  ON CONFLICT$t$]),
    ('public.dispatch_ride(uuid,integer)', '6295e36fefa021c852f8e7d843406685', 'c3a58bd935fb977fedf2aab13dcc1f42',
     ARRAY[$t$    v_ride.service_type,
    v_limit,
    v_eff_radius,
$t$, $t$                  WHERE x.ride_id=p_ride_id AND x.driver_profile_id=fbd.id) -- 00753
  ON CONFLICT$t$],
     ARRAY[$t$    v_ride.service_type,
    0,  -- 00861: the limit goes last, over the drivers who can take this ride
    v_eff_radius,
$t$, $t$                  WHERE x.ride_id=p_ride_id AND x.driver_profile_id=fbd.id) -- 00753
  AND public._chosen_vehicle_carries(v_ride, fbd.id)  -- 00861: with seats for everyone
  ORDER BY fbd.composite DESC
  LIMIT (CASE WHEN v_limit > 0 THEN v_limit END)
  ON CONFLICT$t$]),
    ('public.notify_offline_drivers_for_searching_rides()', '4cd079f1748e2e78648c2a8b4a64456b', '63ae1dd2e2d6c203204842c1ea909b47',
     ARRAY[$t$          AND public._dispatch_same_test_world(r2.customer_id, dp.user_id)  -- 00685
$t$],
     ARRAY[$t$          AND public._dispatch_same_test_world(r2.customer_id, dp.user_id)  -- 00685
          AND public._chosen_vehicle_carries(r2, dp.id)  -- 00861: with seats for everyone
$t$]),
    ('public._ride_service_change_error(public.rides,text,integer)', '3bbad4cdc70c15000948f8a24fb77c60', 'bafc6bf3b97e9611391aff9f3d64055f',
     ARRAY[$t$  IF COALESCE(p_ride.passenger_count, 1) > v_svc.max_passengers THEN
$t$],
     ARRAY[$t$  IF public._ride_people(p_ride) > v_svc.max_passengers THEN  -- 00861
$t$]),
    ('public._apply_ride_service_change(uuid,text,integer)', '83823b82363e35d39a62718924f12f92', '1f55ede644cc7283d130186e226957bd',
     ARRAY[$t$     SET service_type        = p_service_type,
$t$],
     ARRAY[$t$     SET service_type        = p_service_type,
         passenger_count     = public._ride_people(v_ride),  -- 00861: the seats of a shared ride go away here
$t$]),
    ('public.tg_rides_validate_promo_discount()', 'e626d10bcd7dd003d981c59401eedf76', '8c459d806f7778f67a785d77b0e717ac',
     ARRAY[$t$    v_cap := COALESCE((SELECT max_passengers FROM service_type_configs WHERE slug = NEW.service_type), 4);
$t$],
     ARRAY[$t$    -- 00861: the seats the discount counts are not the people a triciclo carries.
    v_cap := LEAST(GREATEST(ROUND(get_platform_config_numeric('shared_ride_seats', 4)), 2), 8)::integer;
$t$]),
    ('public.tg_rides_driver_mode_check()', 'c752368decf3d7ab556ed1c9de06b0b0', 'cffc2c12fdc3791049db0b39813f43a6',
     ARRAY[$t$  -- Waits for a change of mode in progress; the next statement reads its result.
$t$, $t$      DETAIL = 'driver_cargo_only';
  END IF;
$t$],
     ARRAY[$t$  -- Waits for a change of mode, or of his vehicle, in progress; the next statement reads its result.
$t$, $t$      DETAIL = 'driver_cargo_only';
  END IF;
  -- 00861: he may have changed his vehicle since the offer was made.
  IF NOT public._chosen_vehicle_carries(NEW, NEW.driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'En el vehículo elegido no caben las personas o el paquete de este viaje.',
      DETAIL = 'vehicle_cannot_carry';
  END IF;
$t$]),
    ('public.tg_ride_offers_withdraw_check()', 'd3fe22cdbc0402fcadf53266bd71ff52', '9c6dc117523739d47dfa22756014dfde',
     ARRAY[$t$    IF public._ride_refused_by_mode(v_ride, NEW.driver_profile_id) THEN
$t$],
     ARRAY[$t$    IF public._ride_refused_by_mode(v_ride, NEW.driver_profile_id)
       OR NOT public._chosen_vehicle_carries(v_ride, NEW.driver_profile_id) THEN  -- 00861
$t$]),
    -- The reason support reads when the driver changed something at that same moment.
    ('public.admin_offer_ride_to_driver(uuid,uuid)', 'bb359cab986b094fbc92888df330af6a', 'b4bbf3542f67842243038b95672f381f',
     ARRAY[$t$ AND withdrawn_at IS NOT NULL) THEN
    RETURN jsonb_build_object('error', 'driver_cargo_only');
$t$],
     ARRAY[$t$ AND withdrawn_at IS NOT NULL) THEN
    RETURN jsonb_build_object('error', CASE WHEN public._ride_refused_by_mode(v_ride, v_dp.id)  -- 00861
                                            THEN 'driver_cargo_only' ELSE 'vehicle_cannot_carry' END);
$t$])
  ) AS t(fn, before_md5, after_md5, old_text, new_text)
  LOOP
    IF to_regprocedure(r.fn) IS NULL THEN
      RAISE EXCEPTION '00861: % is missing', r.fn;
    END IF;
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = r.fn::regprocedure;
    CONTINUE WHEN v_md5 <> r.before_md5;
    -- Without the carriage returns a copy pasted from Windows brings.
    v_def := replace(pg_get_functiondef(r.fn::regprocedure), chr(13), '');
    FOR i IN 1 .. array_length(r.old_text, 1) LOOP
      v_def := replace(v_def, replace(r.old_text[i], chr(13), ''), replace(r.new_text[i], chr(13), ''));
    END LOOP;
    EXECUTE v_def;
  END LOOP;

  -- The three written whole, pasted from Windows too.
  FOR r IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
             AND p.proname IN ('_ride_people', '_chosen_vehicle_carries', 'tg_vehicles_withdraw_offers') AND position(chr(13) IN p.prosrc) > 0 LOOP
    EXECUTE replace(pg_get_functiondef(r.oid), chr(13), '');
  END LOOP;
END
$patch$;

-- ── 5. The two numbers of the triciclo ──────────────────────

DO $data$
BEGIN
  INSERT INTO public.platform_config (key, value)
  SELECT 'shared_ride_seats',
         to_jsonb(COALESCE((SELECT max_passengers FROM public.service_type_configs WHERE slug = 'triciclo_basico'), 4))
  ON CONFLICT (key) DO NOTHING;
  -- Only the first time: a number support writes later stays.
  IF FOUND THEN
    UPDATE public.service_type_configs SET max_passengers = 6, updated_at = now()
     WHERE slug = 'triciclo_basico' AND max_passengers < 6;
  ELSIF EXISTS (SELECT 1 FROM public.service_type_configs WHERE slug = 'triciclo_basico' AND max_passengers < 6) THEN
    RAISE WARNING '00861: shared_ride_seats was already there, so max_passengers of the triciclo stays under 6';
  END IF;
END
$data$;

-- Last, so vehicles is held for as little as possible. No column list: a BEFORE trigger changes some of them.
CREATE OR REPLACE TRIGGER vehicles_withdraw_offers
  AFTER UPDATE ON public.vehicles
  FOR EACH ROW WHEN (NEW.is_active AND
    (OLD.is_active, OLD.capacity, OLD.accepts_cargo, OLD.accepted_cargo_categories, OLD.max_cargo_weight_kg,
     OLD.max_cargo_length_cm, OLD.max_cargo_width_cm, OLD.max_cargo_height_cm) IS DISTINCT FROM
    (NEW.is_active, NEW.capacity, NEW.accepts_cargo, NEW.accepted_cargo_categories, NEW.max_cargo_weight_kg,
     NEW.max_cargo_length_cm, NEW.max_cargo_width_cm, NEW.max_cargo_height_cm))
  EXECUTE FUNCTION public.tg_vehicles_withdraw_offers();

-- ── 7. Checks ───────────────────────────────────────────────

DO $check$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.fn || ' ' || COALESCE(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('public.dispatch_ride(uuid,integer)', ARRAY['0bbade3ddae02e180c2be1cd23c1d1cd', 'c3a58bd935fb977fedf2aab13dcc1f42']),
    ('public.notify_offline_drivers_for_searching_rides()', ARRAY['63ae1dd2e2d6c203204842c1ea909b47']),
    ('public._ride_service_change_error(public.rides,text,integer)', ARRAY['bafc6bf3b97e9611391aff9f3d64055f']),
    ('public._apply_ride_service_change(uuid,text,integer)', ARRAY['1f55ede644cc7283d130186e226957bd']),
    ('public.tg_rides_validate_promo_discount()', ARRAY['8c459d806f7778f67a785d77b0e717ac']),
    ('public._chosen_vehicle_carries(public.rides,uuid)', ARRAY['3d2a408396d2ee894281a12a009a6464']),
    ('public._ride_people(public.rides)', ARRAY['8fa8ed54ef2bb0bdd1e8ac1c5b172fd1']),
    ('public.tg_rides_driver_mode_check()', ARRAY['cffc2c12fdc3791049db0b39813f43a6']),
    ('public.tg_ride_offers_withdraw_check()', ARRAY['9c6dc117523739d47dfa22756014dfde']),
    ('public.admin_offer_ride_to_driver(uuid,uuid)', ARRAY['b4bbf3542f67842243038b95672f381f']),
    ('public.tg_vehicles_withdraw_offers()', ARRAY['1b51007fcf10dd7f60bf7071fc9de425'])
  ) AS e(fn, wants)
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.fn)
  WHERE p.oid IS NULL OR NOT md5(p.prosrc) = ANY (e.wants);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00861: unexpected body: %. Re-read it from production and redo the patch', v_bad;
  END IF;
  SELECT string_agg(p.proname, ', ') INTO v_bad FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.proname IN ('_ride_people', '_chosen_vehicle_carries', 'dispatch_ride', 'tg_rides_validate_promo_discount',
                       '_ride_service_change_error', '_apply_ride_service_change', 'notify_offline_drivers_for_searching_rides',
                       'tg_rides_driver_mode_check', 'tg_ride_offers_withdraw_check', 'tg_vehicles_withdraw_offers')
     AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
          OR p.proowner <> 'postgres'::regrole);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00861: wrong grants or owner: %', v_bad;
  END IF;
  -- What section 6 stands on: the two triggers of 00781 are there and on.
  SELECT string_agg(e.name, ', ') INTO v_bad
  FROM (VALUES ('public.rides', 'rides_driver_mode_check'), ('public.ride_offers', 'ride_offers_withdraw_check')) AS e(tab, name)
  WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = e.tab::regclass AND t.tgname = e.name AND t.tgenabled = 'O');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00861: missing or disabled trigger: %', v_bad;
  END IF;
END
$check$;
