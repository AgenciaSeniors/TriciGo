-- ============================================================
-- 00872 (TG-446, slice S9 of TG-5) — what a shop reads of its shipments and does with them
--
-- WHY
--   A shipment of the pilot belongs to rides.customer_id, the employee who asked for it
--   (docs/superpowers/specs/2026-12-23-tg5-plan-review.md, P1-6 and P2-7). Nobody else in the shop can see it.
--   Somebody who leaves the business keeps reading it, the code and the recipient's phone included, cancels it and
--   gets its notices. Nothing calls the functions of the link (00844). And its search is dropped ten minutes after
--   the page is closed, because only the requester's page keeps it alive.
--
-- WHO SEES AND DOES WHAT
--                                       read        link      cancel before pickup   hand over
--   Admin of the business               all         yes       yes (Eduardo, D5)      yes, if who asked left
--   Who asked, while in the business    their own   yes       yes                    no
--   Who follows one handed over         that one    yes       yes                    no
--   Anybody else in the business        nothing
--   Who left the business               nothing, from the moment they leave
--   The recipient                       their page, as before (00844)
--   Nobody reads a balance here. What was charged, and what went over the reserve, only an admin.
--
-- WHAT
--   1. get_business_shipments(): the shipments, newest first, by day of Cuba, person, state and place, in pages.
--      get_business_shipment(): one of them, with the parcel, the driver, the code and the link.
--   2. hand_over_business_shipment(): an admin names who follows a shipment when who asked for it left. Until then, and
--      if that person leaves too, it is an admin: _ride_contact() works it out each time, so nothing has to run when
--      somebody leaves. rides.customer_id never changes (it says who asked, and takes one slot: 00769).
--      That person gets the notices, and the driver's calls: get_ride_contact_info and the pushes ask _ride_contact().
--   3. manage_business_link(): revoke, renew or send again the link, with the functions of 00844.
--   4. cancel_business_shipment(): before pickup, once, tied to the state the screen showed. 00847 gives the reserve
--      back. Who asked cancels with cancel_ride and its policy. For somebody else's shipment there is no star for anyone.
--   5. Who left is refused in one place for the tables (a restrictive policy on rides: the policies of the messages, the
--      parcel, the trail and the rest read rides with the rights of who asks) and in one for what is written on a ride (a
--      trigger, so cancel_ride is not touched). Eight functions that read as their owner ask too.
--   6. expire_business_searches(): a search of a business lasts business_search_minutes (60) from when it began, or from
--      the last time a driver left it, with the page open or closed. cleanup_orphan_searching_rides leaves it alone.
--      At the end it is canceled, the reserve goes back and the shop is told.
--   7. settle_business_request(): what became of a request whose answer got lost. Its shipment, or nothing, and then that
--      key can never book one. The page looked for it in two lists, and a shipment that ended in between was in neither.
--
--   Without drivers the rule of 00855 comes first: when who asked leaves, a shipment nobody took yet is canceled. An admin
--   is told, instead of the person who left.
--
--   Lock order: the ride, and then what its triggers take (00847). Who may do it is read before, without a lock.
--   A request and its settling line up on the membership of who asks (00848).
--   It changes no row, and while no company is in the pilot nobody notices it.
--
-- Needs 00844, 00849 and 00855. Sixteen live bodies are patched, each in one place, md5-guarded: a later redefinition of one
-- has to keep its "00872" lines. Rehearsal: supabase/tests/00872/run.sh.
-- ============================================================

-- Half of production's deadlock_timeout (1 s): if this migration and the app wait for each other, the
-- migration is the one that gives up, whole. On 55P03 or 40P01, run it again.
SET lock_timeout = '500ms';

-- 1. Who is who. --------------------------------------------------------------------------
-- On the hold and not on the quote: every shipment has one, and the return of a parcel (00873) has no quote.
ALTER TABLE public.business_holds ADD COLUMN IF NOT EXISTS followed_by uuid REFERENCES public.users(id);
COMMENT ON COLUMN public.business_holds.followed_by IS
  '00872: who an admin named to follow the shipment after the person who asked for it left. Written only by hand_over_business_shipment(); _ride_contact() says whether it still counts.';
-- The history of a business, newest first.
CREATE INDEX IF NOT EXISTS business_holds_history_idx ON public.business_holds (corporate_account_id, opened_at DESC, ride_id DESC);

-- admin, booker (may ask for shipments), member, or NULL: does not work there, or the account is blocked.
CREATE OR REPLACE FUNCTION public._business_staff(p_account_id uuid, p_user_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE WHEN e.role = 'admin' THEN 'admin' WHEN e.can_book THEN 'booker' ELSE 'member' END
  FROM public.corporate_employees e
  JOIN public.users u ON u.id = e.user_id AND u.is_active
  WHERE e.corporate_account_id = p_account_id AND e.user_id = p_user_id AND e.is_active
    -- The rows of a deleted account end up there, and still active (00657).
    AND e.user_id <> '00000000-0000-0000-0000-000000000099';
$function$;

-- Who answers for a ride: its customer. For a shipment of a business, somebody who works there today: who asked for it, or
-- who was named to follow it, or an admin (the one who created the company first). NULL if nobody is left.
CREATE OR REPLACE FUNCTION public._ride_contact(p_ride_id uuid, p_customer_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM public.business_holds h WHERE h.ride_id = p_ride_id) THEN p_customer_id ELSE (
    SELECT e.user_id
    FROM public.business_holds h
    JOIN public.corporate_accounts ca ON ca.id = h.corporate_account_id
    JOIN public.corporate_employees e ON e.corporate_account_id = h.corporate_account_id
    CROSS JOIN LATERAL (SELECT public._business_staff(h.corporate_account_id, e.user_id) AS works_as) s
    WHERE h.ride_id = p_ride_id
      AND (s.works_as = 'admin' OR (s.works_as IS NOT NULL AND e.user_id = p_customer_id)
           OR (s.works_as = 'booker' AND e.user_id = h.followed_by))
    ORDER BY e.user_id IS NOT DISTINCT FROM p_customer_id DESC, e.user_id IS NOT DISTINCT FROM h.followed_by DESC,
             e.user_id = ca.created_by DESC, e.user_id
    LIMIT 1) END;
$function$;

-- The signed-in person asked for this shipment and does not work in the business any more. Anybody can call it: it only
-- answers about a ride of their own, and a policy asks it with the rights of who reads.
CREATE OR REPLACE FUNCTION public._business_requester_left(p_ride_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.business_holds h JOIN public.rides r ON r.id = h.ride_id
    WHERE h.ride_id = p_ride_id AND r.customer_id = auth.uid()
      AND public._business_staff(h.corporate_account_id, auth.uid()) IS NULL);
$function$;

-- What the signed-in person is for a shipment: admin, staff (they follow it), or NULL.
CREATE OR REPLACE FUNCTION public._business_access(p_ride_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE WHEN public._business_staff(h.corporate_account_id, auth.uid()) = 'admin' THEN 'admin'
              WHEN public._ride_contact(r.id, r.customer_id) = auth.uid() THEN 'staff' END
  FROM public.business_holds h JOIN public.rides r ON r.id = h.ride_id
  WHERE h.ride_id = p_ride_id;
$function$;

-- The three states of the history.
CREATE OR REPLACE FUNCTION public._business_stage(p_ride public.rides)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT CASE WHEN p_ride.status = 'canceled' THEN 'canceled'
              WHEN p_ride.status = 'completed' OR (p_ride.status = 'disputed' AND p_ride.completed_at IS NOT NULL) THEN 'completed'
              ELSE 'active' END;
$function$;

CREATE OR REPLACE FUNCTION public._business_can_cancel(p_ride public.rides)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT p_ride.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup') AND NOT public._business_ride_picked_up(p_ride);
$function$;

-- 2. The search. --------------------------------------------------------------------------
INSERT INTO public.platform_config (key, value) VALUES ('business_search_minutes', '60'::jsonb) ON CONFLICT (key) DO NOTHING;

-- From ten minutes to a day, whatever somebody types in the panel.
CREATE OR REPLACE FUNCTION public._business_search_ends_at(p_ride public.rides)
 RETURNS timestamptz
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT GREATEST(p_ride.created_at, (SELECT max(t.created_at) FROM public.ride_transitions t
                                       WHERE t.ride_id = p_ride.id AND t.to_status = 'searching'))
         + make_interval(mins => LEAST(GREATEST(public.get_platform_config_numeric('business_search_minutes', 60), 10), 1440)::integer);
$function$;

-- Its time is over, and nothing keeps it going. Not one that support has in hand, as in cleanup_orphan_searching_rides, nor one
-- with an offer on a driver's screen: it ends a minute later.
CREATE OR REPLACE FUNCTION public._business_search_is_over(p_ride public.rides)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT p_ride.status = 'searching'
     AND EXISTS (SELECT 1 FROM public.business_holds h WHERE h.ride_id = p_ride.id AND h.status = 'active')
     AND public._business_search_ends_at(p_ride) <= now()
     AND NOT EXISTS (SELECT 1 FROM public.ride_assist ra WHERE ra.ride_id = p_ride.id
                       AND (ra.help_requested_at > now() - k.keep OR (ra.owner_id IS NOT NULL AND ra.owner_opened_at > now() - k.keep)))
     AND NOT EXISTS (SELECT 1 FROM public.ride_offers o WHERE o.ride_id = p_ride.id AND o.status = 'pending' AND o.expires_at > now())
  FROM (SELECT make_interval(secs => public.get_platform_config_numeric('support_help_keepalive_s', 1800)::double precision) AS keep) k;
$function$;

-- One that somebody has locked is being taken, and is left. Canceling one takes a while, and the rest of the list goes on
-- meanwhile: a driver takes the next one and leaves it, and its time starts again. So each one is asked again once it is locked.
CREATE OR REPLACE FUNCTION public.expire_business_searches()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_id     uuid;
  v_ride   public.rides;
  v_ended  integer := 0;
  v_failed integer := 0;
  v_error  text;
BEGIN
  FOR v_id IN
    SELECT r.id FROM public.business_holds h JOIN public.rides r ON r.id = h.ride_id
     WHERE h.status = 'active' AND r.status = 'searching' AND public._business_search_is_over(r)
     ORDER BY r.id LIMIT 200
  LOOP
    BEGIN
      SELECT * INTO v_ride FROM public.rides r WHERE r.id = v_id AND r.status = 'searching' FOR UPDATE SKIP LOCKED;
      CONTINUE WHEN NOT FOUND;
      -- In a statement of its own: the one that took the lock reads the other tables as they were before it.
      CONTINUE WHEN NOT public._business_search_is_over(v_ride);
      UPDATE public.rides SET status = 'canceled', canceled_at = now(), cancellation_reason = 'business_search_expired' WHERE id = v_id;
      v_ended := v_ended + 1;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      v_error := format('ride %s: %s %s', v_id, SQLSTATE, SQLERRM);
      PERFORM public.log_rpc_attempt('expire_business_searches', NULL, v_id, 'failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', left(SQLERRM, 300)));
    END;
  END LOOP;
  IF v_failed > 0 AND v_ended = 0 THEN  -- for check_cron_sql_failures (00648)
    RAISE EXCEPTION 'expire_business_searches: none of % could be ended; last: %', v_failed, v_error;
  END IF;
  RETURN v_ended;
END;
$function$;

SELECT cron.unschedule('expire-business-searches') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'expire-business-searches');
SELECT cron.schedule('expire-business-searches', '* * * * *', 'SELECT public.expire_business_searches();');

-- Why a shipment was canceled, for who follows it. NULL: not canceled, not a shipment, or nothing to add.
CREATE OR REPLACE FUNCTION public._business_cancel_text(p_ride public.rides)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN p_ride.cancellation_reason = 'business_search_expired' THEN
      'Ningún conductor tomó el envío y dejamos de buscar. Lo reservado volvió al negocio.'
    WHEN p_ride.cancellation_reason = 'company_no_longer_pays' AND public._business_staff(h.corporate_account_id, p_ride.customer_id) IS NULL THEN
      'Se canceló un envío sin conductor: quien lo pidió ya no está en el negocio. Puedes pedirlo de nuevo.'
    WHEN p_ride.cancellation_reason = 'company_no_longer_pays' THEN
      'El negocio no está activo y el envío, que no tenía conductor, se canceló.'
    WHEN public._business_staff(h.corporate_account_id, p_ride.canceled_by) IS NOT NULL THEN
      'El negocio canceló el envío.' END
  FROM public.business_holds h
  WHERE h.ride_id = p_ride.id AND p_ride.status = 'canceled';
$function$;

-- 3. What the shop reads. -----------------------------------------------------------------
-- p_from and p_to are days of Cuba, both included. p_state: active, completed or canceled. The next page starts after the
-- last row of this one: its requested_at and its ride_id.
CREATE OR REPLACE FUNCTION public.get_business_shipments(
  p_account_id uuid, p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_employee_id uuid DEFAULT NULL,
  p_state text DEFAULT NULL, p_pickup_id uuid DEFAULT NULL,
  p_before timestamptz DEFAULT NULL, p_before_ride uuid DEFAULT NULL, p_limit integer DEFAULT 50)
 RETURNS TABLE(ride_id uuid, requested_at timestamptz, state text, status text, requested_by uuid, requested_by_name text,
   requester_left boolean, followed_by uuid, followed_by_name text, pickup_id uuid, pickup_name text, service_type text,
   dropoff_address text, recipient_name text, fare_cup integer, charged_cup integer, extra_cup integer,
   completed_at timestamptz, canceled_at timestamptz, cancellation_reason text, can_cancel boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE
  v_uid   uuid := auth.uid();
  v_staff text := public._business_staff(p_account_id, auth.uid());
BEGIN
  IF v_staff IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No perteneces a este negocio.', DETAIL = 'not_business_member';
  ELSIF p_state NOT IN ('active', 'completed', 'canceled') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese estado no existe.', DETAIL = 'invalid_state';
  END IF;
  RETURN QUERY
  SELECT r.id, h.opened_at, public._business_stage(r), r.status::text, r.customer_id, asked.full_name,
         c.id IS DISTINCT FROM r.customer_id, c.id, follows.full_name, q.pickup_id, p.name, r.service_type,
         r.dropoff_address, d.recipient_name, h.amount_cup,
         CASE WHEN v_staff = 'admin' THEN h.captured_cup END, CASE WHEN v_staff = 'admin' THEN x.amount_cup END,
         r.completed_at, r.canceled_at, r.cancellation_reason, public._business_can_cancel(r)
  FROM public.business_holds h
  JOIN public.rides r ON r.id = h.ride_id
  LEFT JOIN public.business_quotes q ON q.ride_id = r.id
  LEFT JOIN public.business_pickups p ON p.id = q.pickup_id
  LEFT JOIN public.delivery_details d ON d.ride_id = r.id
  LEFT JOIN public.business_extras x ON x.ride_id = r.id
  LEFT JOIN public.users asked ON asked.id = r.customer_id
  CROSS JOIN LATERAL (SELECT public._ride_contact(r.id, r.customer_id) AS id) c
  LEFT JOIN public.users follows ON follows.id = c.id
  WHERE h.corporate_account_id = p_account_id
    AND (v_staff = 'admin' OR c.id = v_uid)
    AND (p_before IS NULL OR (h.opened_at, h.ride_id) < (p_before, COALESCE(p_before_ride, '00000000-0000-0000-0000-000000000000')))
    -- The day of Cuba exactly, and before it a wider one that the index can use (Cuba is behind UTC).
    AND (p_from IS NULL OR (h.opened_at >= p_from::timestamp AT TIME ZONE 'UTC'
                            AND (h.opened_at AT TIME ZONE public.cuba_tz(h.opened_at))::date >= p_from))
    AND (p_to IS NULL OR (h.opened_at < (p_to + 2)::timestamp AT TIME ZONE 'UTC'
                          AND (h.opened_at AT TIME ZONE public.cuba_tz(h.opened_at))::date <= p_to))
    AND (p_employee_id IS NULL OR r.customer_id = p_employee_id)
    AND (p_pickup_id IS NULL OR q.pickup_id = p_pickup_id)
    AND (p_state IS NULL OR public._business_stage(r) = p_state)
  ORDER BY h.opened_at DESC, h.ride_id DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
END;
$function$;

-- The same answer for one that does not exist and for one that is not theirs.
CREATE OR REPLACE FUNCTION public._business_shipment_refused()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese envío no existe o ya no puedes verlo.', DETAIL = 'business_shipment_not_found';
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_business_shipment(p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_access  text := public._business_access(p_ride_id);
  v_ride    public.rides;
  v_contact uuid;
  v_state   text;
BEGIN
  IF v_access IS NULL THEN
    PERFORM public._business_shipment_refused();
  END IF;
  SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id;
  v_contact := public._ride_contact(v_ride.id, v_ride.customer_id);
  v_state := public._business_stage(v_ride);
  RETURN (
    SELECT jsonb_build_object(
      'ride_id', v_ride.id, 'business_id', h.corporate_account_id, 'requested_at', h.opened_at, 'state', v_state, 'status', v_ride.status,
      'requested_by', v_ride.customer_id, 'requested_by_name', (SELECT u.full_name FROM public.users u WHERE u.id = v_ride.customer_id),
      'requester_left', v_contact IS DISTINCT FROM v_ride.customer_id,
      'followed_by', v_contact, 'followed_by_name', (SELECT u.full_name FROM public.users u WHERE u.id = v_contact),
      'pickup_id', q.pickup_id, 'pickup_name', p.name, 'pickup_address', v_ride.pickup_address,
      'service_type', v_ride.service_type, 'dropoff_address', v_ride.dropoff_address, 'dropoff_notes', v_ride.dropoff_notes,
      -- To ask for the same again. The return of a parcel has no quote.
      'dropoff_lat', COALESCE(q.dropoff_lat, v_ride.dropoff_lat), 'dropoff_lng', COALESCE(q.dropoff_lng, v_ride.dropoff_lng),
      'recipient_name', d.recipient_name, 'recipient_phone', d.recipient_phone, 'description', d.package_description,
      'category', d.package_category, 'weight_kg', d.estimated_weight_kg, 'length_cm', d.package_length_cm,
      'width_cm', d.package_width_cm, 'height_cm', d.package_height_cm, 'instructions', d.special_instructions,
      'fare_cup', h.amount_cup, 'charged_cup', CASE WHEN v_access = 'admin' THEN h.captured_cup END,
      'extra_cup', CASE WHEN v_access = 'admin' THEN (SELECT x.amount_cup FROM public.business_extras x WHERE x.ride_id = v_ride.id) END,
      'search_ends_at', CASE WHEN v_ride.status = 'searching' THEN public._business_search_ends_at(v_ride) END,
      'accepted_at', v_ride.accepted_at, 'driver_arrived_at', v_ride.driver_arrived_at, 'picked_up_at', v_ride.pickup_at,
      'completed_at', v_ride.completed_at, 'canceled_at', v_ride.canceled_at, 'cancellation_reason', v_ride.cancellation_reason,
      -- The phone of the driver is for while the parcel is on the way (get_ride_contact_info).
      'driver', (SELECT jsonb_build_object('name', public._third_party_person_name(u.full_name),
                          'phone', CASE WHEN v_state = 'active' THEN u.phone END,
                          'vehicle_make', v.make, 'vehicle_model', v.model, 'vehicle_color', v.color, 'vehicle_plate', v.plate_number)
                 FROM public.driver_profiles dp JOIN public.users u ON u.id = dp.user_id
                 LEFT JOIN public.vehicles v ON v.id = v_ride.vehicle_id WHERE dp.id = v_ride.driver_id),
      -- The shop repeats the code to a recipient who did not get it. Never to the driver, also if they work in the shop,
      -- and no longer after the end.
      'delivery_code', CASE WHEN v_state = 'active' AND NOT EXISTS (SELECT 1 FROM public.driver_profiles dp
        WHERE dp.id = v_ride.driver_id AND dp.user_id = auth.uid()) THEN d.delivery_otp END,
      'pickup_photo_url', d.pickup_photo_url, 'delivery_photo_url', d.delivery_photo_url,
      'share_token', CASE WHEN v_ride.share_token_expires_at IS NULL OR v_ride.share_token_expires_at > now() THEN v_ride.share_token END,
      'can_cancel', public._business_can_cancel(v_ride),
      'can_hand_over', v_access = 'admin' AND v_state = 'active' AND v_contact IS DISTINCT FROM v_ride.customer_id)
    FROM public.business_holds h
    LEFT JOIN public.business_quotes q ON q.ride_id = h.ride_id
    LEFT JOIN public.business_pickups p ON p.id = q.pickup_id
    LEFT JOIN public.delivery_details d ON d.ride_id = h.ride_id
    WHERE h.ride_id = v_ride.id);
END;
$function$;

-- 4. What the shop does. ------------------------------------------------------------------
-- The admin names who follows it: an admin, or somebody who may ask for shipments.
CREATE OR REPLACE FUNCTION public.hand_over_business_shipment(p_ride_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_access  text := public._business_access(p_ride_id);
  v_ride    public.rides;
  v_account uuid;
BEGIN
  IF v_access IS NULL THEN
    PERFORM public._business_shipment_refused();
  ELSIF v_access <> 'admin' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Solo un administrador del negocio puede pasarle el envío a otra persona.', DETAIL = 'business_not_admin';
  END IF;
  SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR NO KEY UPDATE;
  SELECT h.corporate_account_id INTO v_account FROM public.business_holds h WHERE h.ride_id = p_ride_id;
  IF public._business_stage(v_ride) <> 'active' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese envío ya terminó.', DETAIL = 'business_shipment_closed';
  ELSIF public._business_staff(v_account, v_ride.customer_id) IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Quien pidió este envío sigue en el negocio y lo sigue.', DETAIL = 'business_requester_still_here';
  ELSIF COALESCE(public._business_staff(v_account, p_user_id), 'member') = 'member' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Esa persona no tiene permiso para los envíos de este negocio.', DETAIL = 'business_booking_not_allowed';
  END IF;
  UPDATE public.business_holds h SET followed_by = p_user_id WHERE h.ride_id = p_ride_id;
  PERFORM public.log_rpc_attempt('hand_over_business_shipment', auth.uid(), p_ride_id, 'success', jsonb_build_object('followed_by', p_user_id));
  RETURN jsonb_build_object('followed_by', public._ride_contact(p_ride_id, v_ride.customer_id));
END;
$function$;

-- p_action: revoke, renew (a new link after revoking) or send (the SMS with the link, three a day). Answers the link there is
-- now and what happened: revoked, renewed, sent, or why not (no_link, has_link, not_on_the_way, too_many, no_phone, test_sender).
CREATE OR REPLACE FUNCTION public.manage_business_link(p_ride_id uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_result text;
BEGIN
  IF public._business_access(p_ride_id) IS NULL THEN
    PERFORM public._business_shipment_refused();
  END IF;
  IF p_action = 'revoke' THEN
    v_result := public._business_link_revoke(p_ride_id);
  ELSIF p_action = 'renew' THEN
    -- Each new link leaves the last one in retired_share_tokens for good.
    IF (SELECT l.allowed FROM public.check_rate_limit('business-link-renew:' || p_ride_id, 10, 86400) l) THEN
      v_result := public._business_link_renew(p_ride_id);
    ELSE
      v_result := 'too_many';
    END IF;
  ELSIF p_action = 'send' THEN
    v_result := public._business_link_send(p_ride_id);
  ELSE
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Esa acción no existe.', DETAIL = 'invalid_action';
  END IF;
  PERFORM public.log_rpc_attempt('manage_business_link', auth.uid(), p_ride_id, v_result, jsonb_build_object('action', p_action));
  RETURN jsonb_build_object('result', v_result, 'share_token', (SELECT r.share_token FROM public.rides r WHERE r.id = p_ride_id));
END;
$function$;

-- p_expected_status is the one the screen showed: with a driver on the way it is another question, and it is asked again.
CREATE OR REPLACE FUNCTION public.cancel_business_shipment(p_ride_id uuid, p_expected_status text, p_reason text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_sub    text := COALESCE(current_setting('request.jwt.claim.sub', true), '');
  v_claims text := COALESCE(current_setting('request.jwt.claims', true), '');
  v_reason text := COALESCE(NULLIF(btrim(regexp_replace(left(p_reason, 200), '[[:cntrl:]]+', ' ', 'g')), ''), 'business_canceled');
  v_ride   public.rides;
  v_answer jsonb;
BEGIN
  IF public._business_access(p_ride_id) IS NULL THEN
    PERFORM public._business_shipment_refused();
  END IF;
  SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR UPDATE;
  IF v_ride.status = 'canceled' THEN  -- a second tap, or somebody else did
    RETURN jsonb_build_object('status', 'canceled', 'changed', false);
  ELSIF public._business_stage(v_ride) = 'completed' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese envío ya terminó.', DETAIL = 'business_shipment_closed';
  ELSIF NOT public._business_can_cancel(v_ride) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El conductor ya recogió el paquete. Para devolverlo, escríbele a soporte.', DETAIL = 'business_picked_up';
  ELSIF v_ride.status::text IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El envío cambió mientras lo mirabas. Revísalo antes de cancelarlo.', DETAIL = 'business_shipment_changed', HINT = v_ride.status::text;
  END IF;

  IF v_ride.customer_id = v_uid THEN
    v_answer := public.cancel_ride(p_ride_id, v_reason);
    IF v_answer ? 'error' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No pudimos cancelar el envío. Inténtalo de nuevo.', DETAIL = 'business_cancel_failed', HINT = v_answer ->> 'error';
    END IF;
  ELSE
    -- enforce_ride_transition judges a signed-in caller by the role of their account, and one of a driver could not cancel
    -- this: the business does (00855 does the same). canceled_by says who.
    PERFORM set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
    UPDATE public.rides SET status = 'canceled', canceled_at = now(), canceled_by = v_uid, cancellation_reason = v_reason WHERE id = p_ride_id;
    PERFORM set_config('request.jwt.claim.sub', v_sub, true), set_config('request.jwt.claims', v_claims, true);
    UPDATE public.ride_offers SET status = 'superseded', responded_at = now() WHERE ride_id = p_ride_id AND status = 'pending';
    -- The trigger of the notices tells the driver only when the customer cancels.
    IF v_ride.driver_id IS NOT NULL THEN
      PERFORM public._support_ride_push('cancel_business_shipment', p_ride_id,
        (SELECT dp.user_id FROM public.driver_profiles dp WHERE dp.id = v_ride.driver_id),
        'Envío cancelado', 'El negocio canceló el envío.', 'ride', jsonb_build_object('type', 'ride', 'status', 'canceled'));
    END IF;
    PERFORM public.log_rpc_attempt('cancel_business_shipment', v_uid, p_ride_id, 'success', jsonb_build_object('was', v_ride.status));
  END IF;
  RETURN jsonb_build_object('status', 'canceled', 'changed', true);
END;
$function$;

-- A request without an answer. ---------------------------------------------------------------
-- The ones that were given up before they were booked. book_business_delivery() refuses them from then on.
CREATE TABLE IF NOT EXISTS public.business_closed_requests (
  user_id              uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  corporate_account_id uuid NOT NULL REFERENCES public.corporate_accounts(id) ON DELETE CASCADE,
  request_key          uuid NOT NULL,
  closed_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, corporate_account_id, request_key)
);
COMMENT ON TABLE public.business_closed_requests IS
  '00872: requests for a shipment that were closed without one, so that a late copy books nothing. Written only by settle_business_request(). prune_business_closed_requests() deletes a row after 30 days: the price of its request lasted ten minutes.';
CREATE INDEX IF NOT EXISTS business_closed_requests_closed_at_idx ON public.business_closed_requests (closed_at);
ALTER TABLE public.business_closed_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_closed_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_closed_requests TO service_role;

-- What became of a request whose answer got lost, for who made it: its shipment, however it stands now, or nothing, and then
-- its key is closed in the same step. One or the other: booking takes the row of the membership too, so the two go one after
-- the other, and each one reads what the first one left. Asked again it says the same. Of somebody else's key it says what it says of
-- one that does not exist.
CREATE OR REPLACE FUNCTION public.settle_business_request(p_account_id uuid, p_request_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_member boolean;
  v_answer jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Inicia sesión para ver tu pedido.', DETAIL = 'not_authenticated';
  ELSIF p_account_id IS NULL OR p_request_key IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Falta la clave del pedido.', DETAIL = 'request_key_required';
  END IF;
  PERFORM 1 FROM public.corporate_employees e
   WHERE e.corporate_account_id = p_account_id AND e.user_id = v_uid
   FOR NO KEY UPDATE OF e;
  v_member := FOUND;

  -- In a statement of its own: it sees the shipment of the booking that had the lock.
  SELECT jsonb_build_object('result', 'booked', 'ride_id', r.id, 'status', r.status, 'fare_cup', q.fare_cup) INTO v_answer
    FROM public.business_quotes q JOIN public.rides r ON r.id = q.ride_id
   WHERE q.corporate_account_id = p_account_id AND q.requested_by = v_uid AND q.request_key = p_request_key;
  IF v_answer IS NOT NULL THEN
    RETURN v_answer;
  END IF;

  IF v_member THEN  -- nobody else can book for that business
    INSERT INTO public.business_closed_requests (user_id, corporate_account_id, request_key)
    VALUES (v_uid, p_account_id, p_request_key) ON CONFLICT DO NOTHING;
  END IF;
  RETURN jsonb_build_object('result', 'closed');
END;
$function$;

-- Oldest first, and no more than p_batch each time. An error is raised on purpose: check_cron_sql_failures reads it (00640).
CREATE OR REPLACE FUNCTION public.prune_business_closed_requests(p_batch integer DEFAULT 5000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_deleted integer;
BEGIN
  DELETE FROM public.business_closed_requests d
   WHERE (d.user_id, d.corporate_account_id, d.request_key) IN (
     SELECT c.user_id, c.corporate_account_id, c.request_key FROM public.business_closed_requests c
      WHERE c.closed_at < now() - interval '30 days' ORDER BY c.closed_at LIMIT p_batch);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$function$;
SELECT cron.unschedule('prune-business-closed-requests') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prune-business-closed-requests');
SELECT cron.schedule('prune-business-closed-requests', '47 * * * *', 'SELECT public.prune_business_closed_requests();');

-- 5. The live bodies. ---------------------------------------------------------------------
DO $patch$
DECLARE
  r     record;
  v_def text;
  v_md5 text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.get_delivery_details_for_ride(uuid)', '51b8f914f8cffcd9bee3202e268f4173', 'af0da18db104305c4be3192def9bb6c5',
     $x$  v_is_customer := COALESCE(v_customer_id = auth.uid(), false);
$x$,
     $x$  -- 00872: not who asked for a shipment of a business and left it.
  v_is_customer := COALESCE(v_customer_id = auth.uid(), false) AND NOT public._business_requester_left(p_ride_id);
$x$),
    ('public.get_ride_contact_info(uuid)', 'f2f8070e023aa750365ad578c2478e1c', 'd595b0d3c75174411ca5639eab1cb3a7',
     $x$  IF v_caller IS DISTINCT FROM v_rider AND$x$,
     $x$  v_rider := public._ride_contact(p_ride_id, v_rider);  -- 00872: of a shipment of a business, who follows it now

  IF v_caller IS DISTINCT FROM v_rider AND$x$),
    ('public.get_ride_party_profiles(uuid)', 'eafe1e7954b7e829ecec5572895fa6e2', '6c49b51f273b07785fd87606a8bc74f5',
     $x$  -- Authorization: caller must be$x$,
     $x$  v_rider := public._ride_contact(p_ride_id, v_rider);  -- 00872: of a shipment of a business, who follows it now

  -- Authorization: caller must be$x$),
    ('public.is_ride_party(uuid)', 'bd590fb4a11688064745ba625829e3aa', 'e9d5037ddbd9e3cfd8de0bae4a16b09f',
     $x$        r.customer_id = auth.uid()
$x$,
     $x$        (r.customer_id = auth.uid() AND NOT public._business_requester_left(r.id))  -- 00872
$x$),
    ('public._ride_context_for_caller(uuid)', '826331ee1be732c71ef99af7a5c1208e', 'f4e561c926d8a6d32e6296620f0f1a66',
     $x$    AND (r.customer_id = auth.uid() OR dp.user_id = auth.uid());
$x$,
     $x$    AND (r.customer_id = auth.uid() OR dp.user_id = auth.uid())
    AND NOT public._business_requester_left(r.id);  -- 00872
$x$),
    ('public.get_driver_position(uuid)', '1a675e081d0c6f3919ced833c3ee1634', 'cb1bfe76f73ffc14479bda658ac03e73',
     $x$         AND r.customer_id = auth.uid()
$x$,
     $x$         AND r.customer_id = auth.uid()
         AND NOT public._business_requester_left(r.id)  -- 00872
$x$),
    ('public.get_driver_position_v2(uuid)', '47b27730ed380c164b81c80a7a0b24e1', '84d8b9ae2c6cbb6e25b80469f9cb0405',
     $x$         AND r.customer_id = auth.uid()
$x$,
     $x$         AND r.customer_id = auth.uid()
         AND NOT public._business_requester_left(r.id)  -- 00872
$x$),
    ('public.mark_ride_messages_read(uuid)', 'a0d8b3f2954040238723137bc7d4e399', 'cd2181600e12c43e99c5d0c59d9a8ef3',
     $x$    COALESCE(v_customer_id = auth.uid(), false)
$x$,
     $x$    (COALESCE(v_customer_id = auth.uid(), false) AND NOT public._business_requester_left(p_ride_id))  -- 00872
$x$),
    ('public.notify_ride_status_change()', '80550451c12466cc2f26f65c1c4e2280', '934ad92bb7e19e4387441d025ad8dd20',
     $x$  IF v_recipient_id IS NULL THEN
$x$,
     $x$  -- 00872: a shipment of a business. Who follows it is told, with the reason, and not about what they did themselves.
  IF v_recipient_id = NEW.customer_id AND NEW.corporate_account_id IS NOT NULL THEN
    v_recipient_id := NULLIF(public._ride_contact(NEW.id, NEW.customer_id), NEW.canceled_by);
    IF NEW.status = 'canceled' THEN  -- only here: a completed ride was read again into NEW, and is no longer a public.rides
      IF public._business_cancel_text(NEW) IS NOT NULL THEN
        v_title := 'Envío cancelado';
        v_body := public._business_cancel_text(NEW);
      END IF;
    END IF;
  END IF;

  IF v_recipient_id IS NULL THEN
$x$),
    ('public.notify_ride_status_sms()', '025b1e953bdbb327648ad0d4413290b6', '0a88fd2294cb1efe8619d270a91fbd4f',
     $x$  IF v_recipient_id IS NULL THEN RETURN NEW; END IF;
$x$,
     $x$  -- 00872: a shipment of a business: who follows it, and the reason. Two parts at most, as the texts of 00819.
  IF v_recipient_id = NEW.customer_id AND NEW.corporate_account_id IS NOT NULL THEN
    v_recipient_id := NULLIF(public._ride_contact(NEW.id, NEW.customer_id), NEW.canceled_by);
    v_body := COALESCE('TriciGo: ' || public._business_cancel_text(NEW), v_body);
  END IF;
  IF v_recipient_id IS NULL THEN RETURN NEW; END IF;
$x$),
    ('public.notify_new_chat_message()', 'd4eff2a8b151d5445d6984bc5c6569fe', '155fe707d0a6e5076fde917083736bad',
     $x$    v_recipient_id := v_ride.customer_id;
$x$,
     $x$    v_recipient_id := public._ride_contact(NEW.ride_id, v_ride.customer_id);  -- 00872
$x$),
    ('public.check_proximity_notification()', '4c03b6ef957a0e40c63eb20a403ed0d8', '64306b68e75a234c1a1694e9a0fdcbbc',
     $x$jsonb_build_object('user_id',v_ride.customer_id::text,$x$,
     $x$jsonb_build_object(  -- 00872: who follows a shipment of a business
            'user_id',public._ride_contact(v_ride.id, v_ride.customer_id)::text,$x$),
    ('public.notify_rider_gps_override_request()', '919ef4587bcf09fcc9690b63d5a375ea', 'e8eedd3bb589b2b1fe2d80c2d3c3be00',
     $x$  IF NEW.customer_id IS NULL THEN
    RETURN NEW;
  END IF;
$x$,
     $x$  IF NEW.customer_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- 00872: only who asked can answer this, and they left the business.
  IF public._ride_contact(NEW.id, NEW.customer_id) IS DISTINCT FROM NEW.customer_id THEN
    RETURN NEW;
  END IF;
$x$),
    ('public.send_delivery_receipt_email()', '74abee2cf4a87acb3c3f045bb520575b', '16bfdfdb0154b23b2dcff74e3cae7317',
     $x$WHERE u.id = NEW.customer_id LIMIT 1;
$x$,
     $x$WHERE u.id = public._ride_contact(NEW.id, NEW.customer_id) LIMIT 1;  -- 00872
$x$),
    ('public.cleanup_orphan_searching_rides()', 'bed6fb24039abad4880f0ca9826caaba', 'bacbc3d885ea9ab844d21362bdc30c98',
     $x$  WHERE status = 'searching'
$x$,
     $x$  WHERE status = 'searching'
    -- 00872: expire_business_searches() ends the ones of a business.
    AND NOT EXISTS (SELECT 1 FROM public.business_holds h WHERE h.ride_id = rides.id)
$x$),
    ('public.book_business_delivery(uuid,uuid,uuid,text,text,text,text,text,numeric,integer,integer,integer,text,text)', '8942b1c308aa5aee199e056277e0f664', '1b711c8e3e7294390a180aa64f5e9232',
     $x$  PERFORM public.business_quote_check(v_uid, v_quote.corporate_account_id);  -- who may, and whether the business can
$x$,
     $x$  -- 00872: settle_business_request() already answered that this one was not booked. It never is.
  IF EXISTS (SELECT 1 FROM public.business_closed_requests c
              WHERE c.user_id = v_uid AND c.corporate_account_id = v_quote.corporate_account_id AND c.request_key = p_request_key) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este pedido se cerró sin hacerse. Confírmalo otra vez para pedirlo.', DETAIL = 'business_request_closed';
  END IF;

  PERFORM public.business_quote_check(v_uid, v_quote.corporate_account_id);  -- who may, and whether the business can
$x$)
  ) AS t(fn, before_md5, after_md5, old_text, new_text)
  LOOP
    IF to_regprocedure(r.fn) IS NULL THEN
      RAISE EXCEPTION '00872: % is missing', r.fn;
    END IF;
    -- Without the carriage returns a copy pasted from Windows brings.
    v_def := replace(pg_get_functiondef(r.fn::regprocedure), chr(13), '');
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = r.fn::regprocedure;
    IF v_md5 = r.before_md5 THEN
      v_def := replace(v_def, replace(r.old_text, chr(13), ''), replace(r.new_text, chr(13), ''));
    ELSIF v_md5 <> r.after_md5 THEN
      RAISE EXCEPTION '00872: % has an unknown body (md5 %): start from it', r.fn, v_md5;
    END IF;
    EXECUTE v_def;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = r.fn::regprocedure;
    IF v_md5 <> r.after_md5 THEN
      RAISE EXCEPTION '00872: % was not changed as expected (md5 %)', r.fn, v_md5;
    END IF;
  END LOOP;
END
$patch$;

-- Who may call what. ----------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public._business_staff(uuid, uuid), public._ride_contact(uuid, uuid), public._business_access(uuid), public._business_stage(public.rides),
  public._business_can_cancel(public.rides), public._business_search_ends_at(public.rides), public._business_search_is_over(public.rides),
  public.expire_business_searches(), public.prune_business_closed_requests(integer),
  public._business_cancel_text(public.rides), public._business_shipment_refused()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public._business_staff(uuid, uuid), public._ride_contact(uuid, uuid), public._business_access(uuid), public._business_stage(public.rides),
  public._business_can_cancel(public.rides), public._business_search_ends_at(public.rides), public._business_search_is_over(public.rides),
  public.expire_business_searches(), public.prune_business_closed_requests(integer),
  public._business_cancel_text(public.rides), public._business_shipment_refused()
  TO service_role;
REVOKE ALL ON FUNCTION public._business_requester_left(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._business_requester_left(uuid) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION
  public.get_business_shipments(uuid, date, date, uuid, text, uuid, timestamptz, uuid, integer), public.get_business_shipment(uuid),
  public.hand_over_business_shipment(uuid, uuid), public.manage_business_link(uuid, text), public.cancel_business_shipment(uuid, text, text),
  public.settle_business_request(uuid, uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION
  public.get_business_shipments(uuid, date, date, uuid, text, uuid, timestamptz, uuid, integer), public.get_business_shipment(uuid),
  public.hand_over_business_shipment(uuid, uuid), public.manage_business_link(uuid, text), public.cancel_business_shipment(uuid, text, text),
  public.settle_business_request(uuid, uuid)
  TO authenticated;

-- 6. Who left. Last, because both lock rides until the end. ---------------------------------
-- A ride that no company pays never gets to the function.
CREATE OR REPLACE FUNCTION public.tg_rides_business_requester_left()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public._business_requester_left(OLD.id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ya no trabajas en este negocio. El envío lo sigue su administrador.', DETAIL = 'business_requester_left';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_rides_business_requester_left() FROM PUBLIC, anon, authenticated;
-- After rides_client_write_guard, which has to be the first (00634).
CREATE OR REPLACE TRIGGER trg_rides_business_requester_left
  BEFORE UPDATE ON public.rides FOR EACH ROW WHEN (OLD.corporate_account_id IS NOT NULL)
  EXECUTE FUNCTION public.tg_rides_business_requester_left();

DO $policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'rides' AND policyname = 'r_business_requester_left') THEN
    CREATE POLICY r_business_requester_left ON public.rides AS RESTRICTIVE FOR SELECT
      USING (corporate_account_id IS NULL OR NOT public._business_requester_left(id));
  END IF;
END
$policy$;

-- Pasted from Windows (CRLF), a body carries carriage returns: rewrite it without them.
DO $crlf$
DECLARE
  v_fn oid;
BEGIN
  FOR v_fn IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND position(chr(13) IN p.prosrc) > 0
    AND p.proname IN ('_business_staff', '_ride_contact', '_business_requester_left', '_business_access', '_business_stage', '_business_can_cancel',
      '_business_search_ends_at', '_business_search_is_over', 'expire_business_searches', '_business_cancel_text', 'get_business_shipments', '_business_shipment_refused',
      'get_business_shipment', 'hand_over_business_shipment', 'manage_business_link', 'cancel_business_shipment', 'settle_business_request', 'prune_business_closed_requests', 'tg_rides_business_requester_left')
  LOOP
    EXECUTE replace(pg_get_functiondef(v_fn), chr(13), '');
  END LOOP;
END
$crlf$;

-- Assert the end state. ---------------------------------------------------------------------
DO $check$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS fn, p.proname, p.prosecdef,
           p.proname IN ('get_business_shipments', 'get_business_shipment', 'hand_over_business_shipment', 'manage_business_link', 'cancel_business_shipment', 'settle_business_request') AS for_app,
           p.proname = '_business_requester_left' AS for_policy,
           has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('_business_staff', '_ride_contact', '_business_requester_left', '_business_access', '_business_stage', '_business_can_cancel',
        '_business_search_ends_at', '_business_search_is_over', 'expire_business_searches', '_business_cancel_text', 'get_business_shipments', '_business_shipment_refused',
        'get_business_shipment', 'hand_over_business_shipment', 'manage_business_link', 'cancel_business_shipment', 'settle_business_request', 'prune_business_closed_requests', 'tg_rides_business_requester_left')
  LOOP
    IF r.anon_x <> r.for_policy OR r.auth_x <> (r.for_app OR r.for_policy)
       OR (NOT r.prosecdef AND r.proname NOT IN ('_business_stage', '_business_shipment_refused')) THEN
      RAISE EXCEPTION '00872: wrong permissions on %', r.fn;
    END IF;
  END LOOP;
  IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'public.business_closed_requests'::regclass)
     OR has_table_privilege('anon', 'public.business_closed_requests', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     OR has_table_privilege('authenticated', 'public.business_closed_requests', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
    RAISE EXCEPTION '00872: business_closed_requests is open';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'get_business_shipments') <> 1 THEN
    RAISE EXCEPTION '00872: get_business_shipments has to exist once, or PostgREST cannot choose';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'rides' AND policyname = 'r_business_requester_left'
                   AND permissive = 'RESTRICTIVE' AND cmd = 'SELECT' AND roles = '{public}') THEN
    RAISE EXCEPTION '00872: who left a business still reads its rides';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass AND tgname = 'trg_rides_business_requester_left' AND tgenabled = 'O')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass AND NOT tgisinternal AND tgname COLLATE "C" < 'rides_client_write_guard' COLLATE "C"
                  AND tgname = 'trg_rides_business_requester_left') THEN
    RAISE EXCEPTION '00872: the trigger that refuses who left is missing, off or too early';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'prune-business-closed-requests' AND active) <> 1 THEN
    RAISE EXCEPTION '00872: the job prune-business-closed-requests is not scheduled once';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'expire-business-searches' AND active) <> 1 THEN
    RAISE EXCEPTION '00872: the job expire-business-searches is not scheduled once';
  END IF;
END
$check$;

RESET lock_timeout;
