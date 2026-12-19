-- 00792 (TG-128): after 2 years a ride is no longer linked to anybody's account.
--
-- The privacy policy (00788) says: "A los 2 años, tus viajes salen de tu historial y les quitamos las
-- direcciones y las notas; los registros de pagos y de la billetera los guardamos en nuestra contabilidad."
-- (Cross-review of PR #1640, round 2: payment_intent_id and the wallet ledger keep a ride traceable to
-- the payer on purpose, so the policy no longer says the ride stops being linked to the account.)
-- anonymize_old_rides() (cron, latest body from 00427, live md5 fbb4851ce609f02b4f137da49a57dc0f, the
-- 00427 text without its one inline comment) already re-points customer_id to the anonymous user
-- ...0099 and clears driver_id, the two addresses, cancellation_reason and share_token. The
-- cross-review of PR #1640 found what it left: canceled_by (REFERENCES users(id)), so a canceled ride
-- stayed linked to whoever canceled it.
--
-- Audit of the rides columns (00001 and every later ADD COLUMN on rides) for a link to a person:
--   customer_id          users              already re-pointed to ...0099
--   driver_id            driver_profiles    already NULL
--   canceled_by          users              NEW: set to NULL (nullable since 00001)
--   vehicle_id           vehicles (driver)  NEW: set to NULL. rides_set_vehicle (00713) already
--                                           clears it when driver_id is NULL; written explicitly so
--                                           the function says it and does not depend on that trigger.
--   pickup_notes,        free text the      NEW: set to NULL. A passenger writes them for the driver
--   dropoff_notes        passenger writes   ("call Juan at 5..."), so they can hold a name or phone.
--   passenger_name,      guest contact      cleared by rides_guest_contact_guard (00769) in this same
--   passenger_phone      (00769)            UPDATE; not written here, that guard rejects other writes.
--   excess_distance_reason  mixed (round 5): kept only when it is one of the driver app's codes;
--                           the app sends 'other: <what the driver typed>', which is cleared.
-- Kept: coordinates, fares, times, status, service, cancellation_reason_code (CHECK), city,
-- promotion, partner place, corporate_account_id (a company) and payment_intent_id (money audit
-- trail). See the PR for the open questions.
--
-- Cross-review of PR #1640, round 3 (B1): the policy also promises the addresses and the notes are
-- gone, and two tables of the ride kept them. For the same rides (older than 730 days, closed):
--   ride_waypoints.address   NEW: 'ANONYMIZED' (NOT NULL, 00029). Kept: latitude, longitude,
--                            sort_order, arrived_at, departed_at (no person in them).
--   delivery_details         NEW: NULL in pickup_description, dropoff_description, notes,
--                            special_instructions, package_description (free text the sender
--                            writes), recipient_name, recipient_phone (a third person) and
--                            delivery_otp. Kept: package_type, package_category, estimated_weight,
--                            estimated_weight_kg, the package size, client_accompanies,
--                            delivery_vehicle_type and delivery_otp_validated_at (no person).
--   Every column cleared is nullable and no trigger rejects the NULL: the 00438 OTP guard lets an
--   admin, a caller without JWT or app.trusted_delivery_update through (the function sets the flag
--   around its UPDATE and restores it), 00717 normalizes NULL to NULL, and the 00655 client guards
--   and the 00780 weight guard do not fire for this owner-run UPDATE of these columns. On
--   ride_waypoints, trg_recalc_fare_on_waypoint_change fires but returns early for a closed ride.
-- OPEN QUESTION: delivery_photo_url and pickup_photo_url are left as they are. Clearing the URL
-- would orphan the object in Storage, and deleting the photos is out of scope; a photo of a
-- package can show the recipient or the door. To decide with the owner.
-- The result adds waypoints_cleared and deliveries_cleared (the cron only runs SELECT on it).
--
-- Cross-review of PR #1640, round 4 (B1 at the root): a sweep of every table that points at
-- rides(id) (docs/qa/tg128-retention-sweep.md, with the decision per column). For the same rides,
-- and only once the case itself is closed (an open one is skipped and the next run picks it up):
--   ride_disputes            resolved_rider/resolved_driver/closed: description 'ANONYMIZED',
--                            respondent_message, resolution_notes, admin_notes NULL
--   lost_items               returned/closed: description 'ANONYMIZED', driver_response,
--                            return_location, return_notes, admin_notes NULL
--   incident_reports         resolved/dismissed: description 'ANONYMIZED', resolution_notes NULL
--   ride_messages            body 'ANONYMIZED' (the chat closes with the ride, 00653)
--   support_tickets          resolved/closed: subject 'ANONYMIZED', description NULL, and the
--                            message of their ticket_messages 'ANONYMIZED'
--   sms_log                  phone and message_body 'ANONYMIZED'
--   guest_ride_sms_claims    body NULL (the driver's name, the plate, the share link)
--   driver_cancellations     reviewed or not under review: note, review_note NULL
--   reviews                  comment NULL (trg_update_rating_avg recomputes from the same ratings)
--   cancellation_rating_events  reason NULL (its trigger recomputes from the same values)
--   poi_import_queue         done/failed: name 'ANONYMIZED' (a pending venue is still curated)
-- Round 5 (cross-review B1, B2): the sweep is redone from the producers, not the column names.
-- Two columns mix catalog codes with free text and keep only an exact code:
--   rides.excess_distance_reason       in the rides UPDATE above (and its recovery predicate);
--                                      codes of ExcessDistanceSheet. Counter excess_reasons_cleared.
--   driver_cancellations.reason_code   _driver_cancellation_record (00726) stores p_reason with no
--                                      check; codes of rides_cancellation_reason_code_chk. Only
--                                      out of review, like note. Counter driver_cancel_reasons_cleared.
-- No UPDATE sets a status, so the status triggers (00673 escalations, 00457 lost item push) do
-- not fire, and the client guards (00653, 00663) let this owner-run UPDATE through; the 00400
-- dispute lockdown lets a caller without JWT through (the cron has none). The result keeps every
-- key and adds one counter per table.
--
-- The WHERE now also picks up rides anonymized by the 00427 body that still have one of these set,
-- so the next run fixes them. The 00427 result keys, SECURITY DEFINER, search_path, owner and grants are the
-- same (asserted below). Repeatable. Rehearsal: supabase/tests/00792/run.sh.
SET LOCAL lock_timeout = '3s';

DO $guard$
DECLARE
  c_old CONSTANT text := 'fbb4851ce609f02b4f137da49a57dc0f';  -- 00427, as live in production
  c_new CONSTANT text := 'aff120be6d5ad951077577052e985ac4';  -- this migration
  v_md5 text;
BEGIN
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5
  FROM pg_proc WHERE oid = to_regprocedure('public.anonymize_old_rides()');
  IF v_md5 IS NULL THEN
    RAISE EXCEPTION '00792: public.anonymize_old_rides() does not exist';
  END IF;
  IF v_md5 NOT IN (c_old, c_new) THEN
    RAISE EXCEPTION '00792: anonymize_old_rides has an unknown body (md5 %); expected % or %. Start again from the live body.',
      v_md5, c_old, c_new;
  END IF;
END
$guard$;

CREATE TEMP TABLE m00792_before ON COMMIT DROP AS
SELECT p.proacl::text AS acl, p.proowner, p.prosecdef, p.proconfig, pg_get_function_result(p.oid) AS result
FROM pg_proc p WHERE p.oid = 'public.anonymize_old_rides()'::regprocedure;

CREATE OR REPLACE FUNCTION public.anonymize_old_rides()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_updated bigint;
  v_waypoints bigint;
  v_deliveries bigint;
  v_trusted text;
  v_old uuid[];
  v_disputes bigint;
  v_lost bigint;
  v_incidents bigint;
  v_messages bigint;
  v_tickets bigint;
  v_ticket_msgs bigint;
  v_sms bigint;
  v_guest_sms bigint;
  v_drv_cancels bigint;
  v_reviews bigint;
  v_cancel_events bigint;
  v_poi bigint;
  v_excess bigint;
  v_drv_reasons bigint;
  -- The four options of the driver app's ExcessDistanceSheet; 'other' is sent as 'other: <text>'.
  c_excess_codes CONSTANT text[] := ARRAY['extra_stop', 'street_blocked', 'destination_changed',
                                          'traffic_long_detour', 'other'];
  -- The reason codes of the rides_cancellation_reason_code_chk CHECK (00726).
  c_cancel_codes CONSTANT text[] := ARRAY['changed_plans', 'driver_delay', 'wrong_price', 'other',
                                          'no_show', 'passenger_gone', 'breakdown', 'safety', 'emergency',
                                          'too_far', 'accepted_by_mistake', 'rider_asked', 'cant_find_rider'];
  v_anon_id CONSTANT uuid := '00000000-0000-0000-0000-000000000099';
  v_threshold timestamptz := now() - interval '730 days';
BEGIN
  -- 00792: nothing left that links the ride to an account (canceled_by, vehicle_id, the notes).
  -- excess_distance_reason keeps only a code of c_excess_codes: the driver can type the rest.
  -- o is the row before this UPDATE, so the count of cleared reasons is exact.
  WITH upd AS (
    UPDATE public.rides r SET
      customer_id            = v_anon_id,
      driver_id              = NULL,
      vehicle_id             = NULL,
      canceled_by            = NULL,
      pickup_address         = 'ANONYMIZED',
      dropoff_address        = 'ANONYMIZED',
      pickup_notes           = NULL,
      dropoff_notes          = NULL,
      cancellation_reason    = NULL,
      share_token            = NULL,
      excess_distance_reason = CASE WHEN r.excess_distance_reason = ANY (c_excess_codes)
                                    THEN r.excess_distance_reason END
    FROM public.rides o
    WHERE o.id = r.id
      AND r.created_at < v_threshold
      AND r.status IN ('completed', 'canceled', 'disputed')
      AND (r.customer_id <> v_anon_id
           OR r.driver_id IS NOT NULL
           OR r.vehicle_id IS NOT NULL
           OR r.canceled_by IS NOT NULL
           OR r.pickup_address <> 'ANONYMIZED'
           OR r.dropoff_address <> 'ANONYMIZED'
           OR r.pickup_notes IS NOT NULL
           OR r.dropoff_notes IS NOT NULL
           OR r.cancellation_reason IS NOT NULL
           OR r.share_token IS NOT NULL
           OR (r.excess_distance_reason IS NOT NULL
               AND r.excess_distance_reason <> ALL (c_excess_codes)))
    RETURNING r.id, (o.excess_distance_reason IS DISTINCT FROM r.excess_distance_reason) AS excess_cleared
  )
  SELECT COUNT(*), COUNT(*) FILTER (WHERE excess_cleared) INTO v_updated, v_excess FROM upd;

  -- 00792: the stops of those rides lose their address (NOT NULL since 00029); coordinates,
  -- order and times stay.
  WITH wp AS (
    UPDATE public.ride_waypoints w SET address = 'ANONYMIZED'
    WHERE w.address <> 'ANONYMIZED'
      AND w.ride_id IN (SELECT r.id FROM public.rides r
                         WHERE r.created_at < v_threshold
                           AND r.status IN ('completed', 'canceled', 'disputed'))
    RETURNING w.id
  )
  SELECT COUNT(*) INTO v_waypoints FROM wp;

  -- 00792: the package details lose the free text and the recipient; the package type, category,
  -- weight, vehicle and the two photo URLs stay. The trusted flag lets the 00438 OTP guard keep
  -- the NULL OTP if this is ever run with a non-admin JWT; restored right after.
  v_trusted := current_setting('app.trusted_delivery_update', true);
  PERFORM set_config('app.trusted_delivery_update', '1', true);
  WITH dd AS (
    UPDATE public.delivery_details d SET
      pickup_description   = NULL,
      dropoff_description  = NULL,
      notes                = NULL,
      special_instructions = NULL,
      package_description  = NULL,
      recipient_name       = NULL,
      recipient_phone      = NULL,
      delivery_otp         = NULL
    WHERE (d.pickup_description IS NOT NULL
           OR d.dropoff_description IS NOT NULL
           OR d.notes IS NOT NULL
           OR d.special_instructions IS NOT NULL
           OR d.package_description IS NOT NULL
           OR d.recipient_name IS NOT NULL
           OR d.recipient_phone IS NOT NULL
           OR d.delivery_otp IS NOT NULL)
      AND d.ride_id IN (SELECT r.id FROM public.rides r
                         WHERE r.created_at < v_threshold
                           AND r.status IN ('completed', 'canceled', 'disputed'))
    RETURNING d.id
  )
  SELECT COUNT(*) INTO v_deliveries FROM dd;
  PERFORM set_config('app.trusted_delivery_update', coalesce(v_trusted, ''), true);

  -- 00792 (sweep, docs/qa/tg128-retention-sweep.md): every other record of those rides loses the
  -- free text that can hold an address, a place, a name or a phone. Cases still open are skipped
  -- and the next run picks them up. Ids, people, statuses, codes, money and times stay.
  v_old := ARRAY(SELECT r.id FROM public.rides r
                  WHERE r.created_at < v_threshold
                    AND r.status IN ('completed', 'canceled', 'disputed'));

  WITH x AS (
    UPDATE public.ride_disputes d SET description = 'ANONYMIZED', respondent_message = NULL,
      resolution_notes = NULL, admin_notes = NULL
    WHERE d.ride_id = ANY (v_old) AND d.status IN ('resolved_rider', 'resolved_driver', 'closed')
      AND (d.description <> 'ANONYMIZED' OR d.respondent_message IS NOT NULL
           OR d.resolution_notes IS NOT NULL OR d.admin_notes IS NOT NULL)
    RETURNING d.id
  ) SELECT COUNT(*) INTO v_disputes FROM x;

  WITH x AS (
    UPDATE public.lost_items l SET description = 'ANONYMIZED', driver_response = NULL,
      return_location = NULL, return_notes = NULL, admin_notes = NULL
    WHERE l.ride_id = ANY (v_old) AND l.status IN ('returned', 'closed')
      AND (l.description <> 'ANONYMIZED' OR l.driver_response IS NOT NULL OR l.return_location IS NOT NULL
           OR l.return_notes IS NOT NULL OR l.admin_notes IS NOT NULL)
    RETURNING l.id
  ) SELECT COUNT(*) INTO v_lost FROM x;

  WITH x AS (
    UPDATE public.incident_reports i SET description = 'ANONYMIZED', resolution_notes = NULL
    WHERE i.ride_id = ANY (v_old) AND i.status IN ('resolved', 'dismissed')
      AND (i.description <> 'ANONYMIZED' OR i.resolution_notes IS NOT NULL)
    RETURNING i.id
  ) SELECT COUNT(*) INTO v_incidents FROM x;

  WITH x AS (
    UPDATE public.ride_messages m SET body = 'ANONYMIZED'
    WHERE m.ride_id = ANY (v_old) AND m.body <> 'ANONYMIZED'
    RETURNING m.id
  ) SELECT COUNT(*) INTO v_messages FROM x;

  WITH x AS (
    UPDATE public.ticket_messages tm SET message = 'ANONYMIZED'
    WHERE tm.message <> 'ANONYMIZED'
      AND tm.ticket_id IN (SELECT t.id FROM public.support_tickets t
                            WHERE t.ride_id = ANY (v_old) AND t.status IN ('resolved', 'closed'))
    RETURNING tm.id
  ) SELECT COUNT(*) INTO v_ticket_msgs FROM x;

  WITH x AS (
    UPDATE public.support_tickets t SET subject = 'ANONYMIZED', description = NULL
    WHERE t.ride_id = ANY (v_old) AND t.status IN ('resolved', 'closed')
      AND (t.subject <> 'ANONYMIZED' OR t.description IS NOT NULL)
    RETURNING t.id
  ) SELECT COUNT(*) INTO v_tickets FROM x;

  WITH x AS (
    UPDATE public.sms_log s SET phone = 'ANONYMIZED', message_body = 'ANONYMIZED'
    WHERE s.ride_id = ANY (v_old) AND (s.phone <> 'ANONYMIZED' OR s.message_body <> 'ANONYMIZED')
    RETURNING s.id
  ) SELECT COUNT(*) INTO v_sms FROM x;

  WITH x AS (
    UPDATE public.guest_ride_sms_claims g SET body = NULL
    WHERE g.ride_id = ANY (v_old) AND g.body IS NOT NULL
    RETURNING g.ride_id
  ) SELECT COUNT(*) INTO v_guest_sms FROM x;

  WITH x AS (
    UPDATE public.driver_cancellations c SET note = NULL, review_note = NULL
    WHERE c.ride_id = ANY (v_old) AND (NOT c.needs_review OR c.reviewed_at IS NOT NULL)
      AND (c.note IS NOT NULL OR c.review_note IS NOT NULL)
    RETURNING c.id
  ) SELECT COUNT(*) INTO v_drv_cancels FROM x;

  -- 00792 (round 5): _driver_cancellation_record (00726) writes p_reason as it comes, and the
  -- compatible cancel_ride path accepts free text, so reason_code keeps only a catalog code.
  WITH x AS (
    UPDATE public.driver_cancellations c SET reason_code = NULL
    WHERE c.ride_id = ANY (v_old) AND (NOT c.needs_review OR c.reviewed_at IS NOT NULL)
      AND c.reason_code IS NOT NULL AND c.reason_code <> ALL (c_cancel_codes)
    RETURNING c.id
  ) SELECT COUNT(*) INTO v_drv_reasons FROM x;

  -- The AFTER triggers of these two tables recompute the rating from the same ratings.
  WITH x AS (
    UPDATE public.reviews rv SET comment = NULL
    WHERE rv.ride_id = ANY (v_old) AND rv.comment IS NOT NULL
    RETURNING rv.id
  ) SELECT COUNT(*) INTO v_reviews FROM x;

  WITH x AS (
    UPDATE public.cancellation_rating_events e SET reason = NULL
    WHERE e.ride_id = ANY (v_old) AND e.reason IS NOT NULL
    RETURNING e.id
  ) SELECT COUNT(*) INTO v_cancel_events FROM x;

  WITH x AS (
    UPDATE public.poi_import_queue q SET name = 'ANONYMIZED'
    WHERE q.ride_id = ANY (v_old) AND q.status IN ('done', 'failed') AND q.name <> 'ANONYMIZED'
    RETURNING q.id
  ) SELECT COUNT(*) INTO v_poi FROM x;

  RETURN jsonb_build_object(
    'anonymized_rows', v_updated,
    'waypoints_cleared', v_waypoints,
    'deliveries_cleared', v_deliveries,
    'disputes_cleared', v_disputes,
    'lost_items_cleared', v_lost,
    'incidents_cleared', v_incidents,
    'messages_cleared', v_messages,
    'tickets_cleared', v_tickets,
    'ticket_messages_cleared', v_ticket_msgs,
    'sms_cleared', v_sms,
    'guest_sms_cleared', v_guest_sms,
    'driver_cancellations_cleared', v_drv_cancels,
    'reviews_cleared', v_reviews,
    'cancellation_events_cleared', v_cancel_events,
    'poi_queue_cleared', v_poi,
    'excess_reasons_cleared', v_excess,
    'driver_cancel_reasons_cleared', v_drv_reasons,
    'threshold_date', v_threshold,
    'ran_at', now()
  );
END;
$function$;

DO $check$
DECLARE
  v_before record;
  v_after  record;
BEGIN
  SELECT * INTO v_before FROM m00792_before;
  SELECT p.proacl::text AS acl, p.proowner, p.prosecdef, p.proconfig, pg_get_function_result(p.oid) AS result,
         md5(replace(p.prosrc, chr(13), '')) AS md5
    INTO v_after
  FROM pg_proc p WHERE p.oid = 'public.anonymize_old_rides()'::regprocedure;
  IF v_after.md5 <> 'aff120be6d5ad951077577052e985ac4' THEN
    RAISE EXCEPTION '00792 check: anonymize_old_rides ended with md5 %', v_after.md5;
  END IF;
  IF v_after.acl IS DISTINCT FROM v_before.acl OR v_after.proowner <> v_before.proowner
     OR NOT v_after.prosecdef OR v_after.proconfig IS DISTINCT FROM v_before.proconfig
     OR v_after.result <> 'jsonb' THEN
    RAISE EXCEPTION '00792 check: anonymize_old_rides changed grants, owner, SECURITY DEFINER, search_path or result';
  END IF;
  IF v_after.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_catalog'] THEN
    RAISE EXCEPTION '00792 check: anonymize_old_rides search_path is %', v_after.proconfig;
  END IF;
END
$check$;
