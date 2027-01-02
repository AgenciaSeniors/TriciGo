-- 00801: the driver assistant (TG-38): what it stores, what it can read and its limits.
--
-- It is born switched off (driver_assistant_mode = off). The model runs in the Edge Function
-- driver-assistant; this file is everything that function and the app can do in the database.
--
--   assistant_conversations, assistant_turns   what was said, 90 days
--   assistant_spend                            one row per month; the cap everybody shares
--   assistant_review_requests                  "please review my application", once in 24 hours
--   assistant_provider                         one row: whether a question would be answered
-- The five are closed: RLS without policies and no grant to the API roles.
--   assistant_sent_cards                       which ticket or report each card ended up in, 90 days;
--                                              each driver reads and adds their own, nothing else
--
--   The driver (auth.uid(), never a user as a parameter): get_my_assistant, assistant_my_approval,
--   assistant_my_balance, assistant_my_trips, assistant_my_reputation, send_assistant_ticket,
--   send_assistant_report, request_driver_review, rate_assistant_turn. None returns a passenger's name, phone, address or location.
--   The Edge Function (service_role): assistant_begin_turn, assistant_finish_turn, assistant_set_provider.
--   The panel (admin, operator, marketing): admin_assistant_conversations, _turns, _stats.
--
-- A turn is one row with its question and its answer, so it cannot be half written. It opens with
-- begin and closes once: answered, failed or abandoned. An abandoned one (the function died) has a
-- lease of 60 seconds and is closed by the next question; a late finish changes nothing.
--
-- It reads what 00726, 00745, 00778, 00781, 00800, 00822 and 00861 left: without one of them it is not applied.

SET LOCAL lock_timeout = '2s';   -- the foreign keys lock users and driver_profiles for an instant

-- The bodies are not read until somebody asks something: what they lean on is looked at here.
DO $needs$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(n.migration, ', ' ORDER BY n.migration) INTO v_missing FROM (VALUES
    ('00726', to_regprocedure('public._driver_offers_paused(uuid)') IS NOT NULL),
    ('00745', to_regclass('public.vehicle_review_notes') IS NOT NULL),
    ('00778', to_regprocedure('public._wallet_movement_kind(text,text,text)') IS NOT NULL),
    ('00781', EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = 'public.ride_offers'::regclass AND a.attname = 'withdrawn_at' AND NOT a.attisdropped)),
    ('00800', to_regclass('public.support_faqs') IS NOT NULL),
    ('00822', to_regprocedure('public.get_my_driver_rejection_reason()') IS NOT NULL),
    ('00861', to_regprocedure('public._ride_people(public.rides)') IS NOT NULL)) AS n(migration, there) WHERE NOT n.there;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION '00801 needs %', v_missing;
  END IF;
END
$needs$;

-- Tables --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.assistant_conversations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  character    text NOT NULL,
  locale       text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_turn_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assistant_conversations_character_chk CHECK (character IN ('pancho', 'yani', 'rafa', 'mariela')),
  CONSTRAINT assistant_conversations_locale_chk CHECK (locale IN ('es', 'en', 'pt'))
);
CREATE INDEX IF NOT EXISTS assistant_conversations_user_idx ON public.assistant_conversations (user_id, last_turn_at DESC);
CREATE INDEX IF NOT EXISTS assistant_conversations_last_idx ON public.assistant_conversations (last_turn_at DESC);

CREATE TABLE IF NOT EXISTS public.assistant_turns (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id    uuid NOT NULL REFERENCES public.assistant_conversations(id) ON DELETE CASCADE,
  user_id            uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  client_message_id  uuid NOT NULL,
  question           text NOT NULL,
  state              text NOT NULL DEFAULT 'open',
  started_at         timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  -- As the driver saw it: {text, mood, facts: [{id, label, value}], source, action}
  answer             jsonb,
  outcome            text,              -- answered: ok or fallback (it said that it does not know); failed: why
  used_tools         text[] NOT NULL DEFAULT '{}',
  proposal_outcome   text,
  helped             boolean,
  model              text,
  input_tokens       integer,
  output_tokens      integer,
  reserved_micro_usd bigint NOT NULL,
  cost_micro_usd     bigint,
  CONSTRAINT assistant_turns_question_chk CHECK (char_length(question) BETWEEN 1 AND 500),
  CONSTRAINT assistant_turns_state_chk CHECK (state IN ('open', 'answered', 'failed', 'abandoned')),
  CONSTRAINT assistant_turns_closed_chk CHECK ((state = 'open') = (closed_at IS NULL)),
  CONSTRAINT assistant_turns_answer_chk CHECK ((state = 'answered') = (answer IS NOT NULL) AND octet_length(answer::text) <= 16000),
  CONSTRAINT assistant_turns_proposal_chk CHECK (proposal_outcome IN ('confirmed', 'cancelled')),
  CONSTRAINT assistant_turns_message_key UNIQUE (user_id, client_message_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS assistant_turns_one_open ON public.assistant_turns (user_id) WHERE state = 'open';
CREATE INDEX IF NOT EXISTS assistant_turns_user_idx ON public.assistant_turns (user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS assistant_turns_conversation_idx ON public.assistant_turns (conversation_id, started_at);
CREATE INDEX IF NOT EXISTS assistant_turns_started_idx ON public.assistant_turns (started_at);

-- Not a sum of the turns: deleting an account or 90 days of retention would lower it.
CREATE TABLE IF NOT EXISTS public.assistant_spend (
  month         date PRIMARY KEY,
  micro_usd     bigint NOT NULL DEFAULT 0 CHECK (micro_usd >= 0),
  cap_mailed_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.assistant_review_requests (
  driver_profile_id uuid PRIMARY KEY REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  requested_at      timestamptz NOT NULL,
  ticket_id         uuid
);

-- Only the Edge Function sees its key. It says here whether it works; until it does, or half an hour
-- after it stopped saying so, no screen offers the assistant.
CREATE TABLE IF NOT EXISTS public.assistant_provider (
  only_row          boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  ready_at          timestamptz,   -- the last time it was ready; NULL when it is not
  problem           text,          -- no_key, bad_key, no_model, or refused: the list answers and a question does not
  refusals          bigint NOT NULL DEFAULT 0,   -- refused questions so far: a check that began before the last one is old
  reserve_micro_usd bigint         -- what the deployed function sets aside for a question
);

ALTER TABLE public.assistant_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_spend ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_review_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_provider ENABLE ROW LEVEL SECURITY;
-- A card that was sent again finds the one that is there by its words, and keeps it: the answer that said
-- so can be lost too. send_assistant_ticket and send_assistant_report run as the driver, so it is theirs.
CREATE TABLE IF NOT EXISTS public.assistant_sent_cards (
  user_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  card_id    uuid NOT NULL,
  row_id     uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, card_id)
);
ALTER TABLE public.assistant_sent_cards ENABLE ROW LEVEL SECURITY;
DO $policies$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.assistant_sent_cards'::regclass AND polname = 'assistant_sent_cards_read') THEN
    CREATE POLICY assistant_sent_cards_read ON public.assistant_sent_cards FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.assistant_sent_cards'::regclass AND polname = 'assistant_sent_cards_add') THEN
    CREATE POLICY assistant_sent_cards_add ON public.assistant_sent_cards FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
  END IF;
END
$policies$;
REVOKE ALL ON public.assistant_sent_cards FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.assistant_sent_cards TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assistant_sent_cards TO service_role;

REVOKE ALL ON public.assistant_conversations, public.assistant_turns, public.assistant_spend, public.assistant_review_requests,
  public.assistant_provider FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assistant_conversations TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assistant_turns TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assistant_spend TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assistant_review_requests TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assistant_provider TO service_role;

INSERT INTO public.platform_config (key, value) VALUES
  ('driver_assistant_mode', '"off"'),
  ('driver_assistant_daily_limit', '20'),
  ('driver_assistant_monthly_usd', '30'),
  ('driver_assistant_model', '"mistral-small-3.2-24b-instruct-2506"')
ON CONFLICT (key) DO NOTHING;

-- Internal pieces ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._assistant_day_start(p_at timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT date_trunc('day', p_at AT TIME ZONE public.cuba_tz(p_at)) AT TIME ZONE public.cuba_tz(p_at)
$function$;

CREATE OR REPLACE FUNCTION public._assistant_month(p_at timestamptz)
RETURNS date LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT date_trunc('month', p_at AT TIME ZONE public.cuba_tz(p_at))::date
$function$;

CREATE OR REPLACE FUNCTION public._assistant_cap_micro_usd()
RETURNS bigint LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT (LEAST(GREATEST(public.get_platform_config_numeric('driver_assistant_monthly_usd', 30), 0), 1000) * 1000000)::bigint
$function$;

CREATE OR REPLACE FUNCTION public._assistant_daily_limit()
RETURNS integer LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT LEAST(GREATEST(round(public.get_platform_config_numeric('driver_assistant_daily_limit', 20)), 0), 200)::integer
$function$;

CREATE OR REPLACE FUNCTION public._assistant_mode()
RETURNS text LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT lower(btrim(COALESCE(public.get_platform_config_text('driver_assistant_mode'), 'off')))
$function$;

CREATE OR REPLACE FUNCTION public._assistant_provider_ready()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.assistant_provider WHERE ready_at > now() - interval '30 minutes')
$function$;

-- Whether something that can cost this much still fits in the month.
CREATE OR REPLACE FUNCTION public._assistant_fits(p_micro_usd bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE((SELECT s.micro_usd FROM public.assistant_spend s WHERE s.month = public._assistant_month(now())), 0)
         + p_micro_usd <= public._assistant_cap_micro_usd()
$function$;

-- Whether the next question would be taken: somebody answers it, and there is money for it.
CREATE OR REPLACE FUNCTION public._assistant_open()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT public._assistant_provider_ready() AND public._assistant_fits((SELECT p.reserve_micro_usd FROM public.assistant_provider p))
$function$;

-- After this long an open question is one whose function died.
CREATE OR REPLACE FUNCTION public._assistant_lease()
RETURNS interval LANGUAGE sql IMMUTABLE SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT interval '60 seconds' $function$;

-- The questions a driver has left today: what the app shows is what assistant_begin_turn admits. Three
-- times the limit counting the failed ones, and then none.
CREATE OR REPLACE FUNCTION public._assistant_left(p_user uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN count(*) >= 3 * public._assistant_daily_limit() THEN 0
              ELSE GREATEST(public._assistant_daily_limit() - count(*) FILTER (WHERE t.state = 'answered'
                     OR (t.state = 'open' AND t.started_at >= now() - public._assistant_lease())), 0) END::integer
    FROM public.assistant_turns t WHERE t.user_id = p_user AND t.started_at >= public._assistant_day_start(now())
$function$;

-- ok, off or not_driver. A blocked account is not_driver; a suspended driver can ask.
CREATE OR REPLACE FUNCTION public._assistant_access(p_user uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_mode text := public._assistant_mode();
  v_test boolean;
BEGIN
  SELECT COALESCE(u.is_test, false) INTO v_test
    FROM public.users u JOIN public.driver_profiles dp ON dp.user_id = u.id
   WHERE u.id = p_user AND u.is_active;
  IF NOT FOUND THEN
    RETURN 'not_driver';
  END IF;
  IF v_mode = 'on' OR (v_mode = 'test' AND v_test) THEN
    RETURN 'ok';
  END IF;
  RETURN 'off';
END
$function$;

-- The vehicle the driver works with, or the last one they registered.
CREATE OR REPLACE FUNCTION public._assistant_vehicle(p_driver uuid)
RETURNS public.vehicles LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT v FROM public.vehicles v
   WHERE v.driver_id = p_driver AND v.removed_at IS NULL
   ORDER BY v.is_active DESC, v.created_at DESC, v.id LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public._assistant_approval(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_dp       public.driver_profiles%ROWTYPE;
  v_vehicle  public.vehicles%ROWTYPE;
  v_required public.document_type[];
  v_missing  jsonb;
  v_review   jsonb;
  v_rejected jsonb;
  v_reason   text;
  v_note     text;
  v_asked    timestamptz;
BEGIN
  SELECT * INTO v_dp FROM public.driver_profiles WHERE user_id = p_user;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_vehicle FROM public._assistant_vehicle(v_dp.id);
  -- Copy of requiredDocumentTypes in packages/utils/src/vehicleRequirements.ts; a test compares them.
  v_required := CASE WHEN COALESCE(v_vehicle.type, v_dp.signup_vehicle_type) = 'bicicleta'
    THEN '{national_id,vehicle_photo,selfie}'
    ELSE '{national_id,drivers_license,vehicle_registration,vehicle_photo,selfie}' END::public.document_type[];
  -- Only the newest file of each type counts, as in the panel.
  WITH newest AS (
    SELECT DISTINCT ON (d.document_type) d.document_type AS t, d.is_verified, NULLIF(btrim(d.rejection_reason), '') AS reason
      FROM public.driver_documents d
     WHERE d.driver_id = v_dp.id AND (d.vehicle_id IS NULL OR d.vehicle_id = v_vehicle.id)
     ORDER BY d.document_type, d.uploaded_at DESC, d.id)
  SELECT COALESCE(jsonb_agg(r.t ORDER BY r.n) FILTER (WHERE r.t IS NOT NULL AND n.t IS NULL), '[]'),
         COALESCE(jsonb_agg(r.t ORDER BY r.n) FILTER (WHERE r.t IS NOT NULL AND NOT n.is_verified AND n.reason IS NULL), '[]'),
         COALESCE(jsonb_object_agg(n.t, left(n.reason, 300)) FILTER (WHERE NOT n.is_verified AND n.reason IS NOT NULL), '{}')
    INTO v_missing, v_review, v_rejected
    FROM unnest(v_required) WITH ORDINALITY AS r(t, n) FULL JOIN newest n ON n.t = r.t;
  IF v_dp.status IN ('approved', 'suspended') THEN
    v_missing := '[]';      -- the team already decided with what there was
  END IF;
  IF v_dp.status = 'rejected' THEN
    -- The one of the waiting screen (00822). It answers for the session, and p_user is always its own.
    v_reason := public.get_my_driver_rejection_reason();
  ELSIF v_dp.status = 'suspended' THEN
    v_reason := v_dp.suspended_reason;
  END IF;
  IF v_vehicle.review_status = 'rejected' THEN
    SELECT n.review_reason INTO v_note FROM public.vehicle_review_notes n WHERE n.vehicle_id = v_vehicle.id;
  END IF;
  SELECT q.requested_at INTO v_asked FROM public.assistant_review_requests q WHERE q.driver_profile_id = v_dp.id;
  RETURN jsonb_build_object(
    'status', v_dp.status,
    'reason', left(NULLIF(btrim(v_reason), ''), 300),
    'submittedAt', v_dp.terms_accepted_at,
    'vehicle', CASE WHEN v_vehicle.id IS NULL THEN NULL ELSE jsonb_build_object(
      'type', v_vehicle.type, 'review', v_vehicle.review_status, 'reason', left(NULLIF(btrim(v_note), ''), 300)) END,
    'missing', v_missing, 'inReview', v_review, 'rejected', v_rejected,
    'lastRequestHoursAgo', floor(extract(epoch FROM now() - v_asked) / 3600)::integer,
    'canRequestReview', v_dp.status = 'under_review' AND v_missing = '[]' AND v_rejected = '{}'
      AND (v_asked IS NULL OR v_asked <= now() - interval '24 hours'));
END
$function$;

CREATE OR REPLACE FUNCTION public._assistant_balance(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_driver     uuid;
  v_type       public.vehicle_type;
  v_wallet     public.wallet_accounts%ROWTYPE;
  v_rate       numeric := LEAST(GREATEST(public.get_platform_config_numeric('commission_rate', 0.15), 0), 1);
  v_commission integer;
  v_movements  jsonb;
BEGIN
  SELECT dp.id INTO v_driver FROM public.driver_profiles dp WHERE dp.user_id = p_user;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT v.type INTO v_type FROM public._assistant_vehicle(v_driver) v;
  SELECT * INTO v_wallet FROM public.wallet_accounts w WHERE w.user_id = p_user AND w.account_type = 'tricicoin';
  -- The cheapest trip this vehicle can get: with less than its commission no offer can be accepted.
  -- Rounded up, as accept_ride_v2 asks for it (driver_can_afford_commission).
  SELECT ceil(min(s.min_fare_cup) * v_rate)::integer INTO v_commission FROM public.service_type_configs s
   WHERE s.is_active AND s.slug <> 'moto_deportiva' AND v_type = ANY (public._vehicle_types_for_service(s.slug));
  -- What each one is and its net, as in the history of the wallet (get_my_wallet_movements, 00778): in
  -- the ledger a gift that arrives is a transfer_out, and a tip or a penalty is an adjustment.
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', m.kind, 'amountTriciCoin', m.net, 'at', m.created_at)
                            ORDER BY m.created_at DESC, m.id DESC), '[]') INTO v_movements
    FROM (SELECT t.id, t.created_at, x.net, public._wallet_movement_kind(t.type::text, t.reference_type, t.metadata ->> 'kind') AS kind
            FROM (SELECT e.transaction_id, sum(e.amount) AS net FROM public.ledger_entries e
                   WHERE e.account_id = v_wallet.id GROUP BY e.transaction_id HAVING sum(e.amount) <> 0) x
            JOIN public.ledger_transactions t ON t.id = x.transaction_id
           ORDER BY t.created_at DESC, t.id DESC LIMIT 10) m;
  RETURN jsonb_build_object(
    'balanceTriciCoin', COALESCE(v_wallet.balance, 0),
    'commissionPercent', round(v_rate * 100, 1)::float8,
    'commissionTriciCoin', v_commission,
    'sufficient', COALESCE(v_wallet.balance, 0) >= v_commission,
    'frozen', COALESCE(v_wallet.is_frozen, false),
    'movements', v_movements);
END
$function$;

-- Minutes with signal: a gap of more than 3 minutes between two beats counts as 3. Zero is never online.
CREATE OR REPLACE FUNCTION public._assistant_online_minutes(p_driver uuid, p_from timestamptz, p_to timestamptz)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE(ceil(sum(LEAST(extract(epoch FROM b.next_at - b.beat_at), 180)) / 60), 0)::integer
    FROM (SELECT h.beat_at, h.is_online, lead(h.beat_at, 1, LEAST(p_to, now())) OVER (ORDER BY h.beat_at) AS next_at
            FROM public.driver_heartbeat_log h
           WHERE h.driver_profile_id = p_driver AND h.beat_at >= p_from AND h.beat_at < LEAST(p_to, now())) b
   WHERE b.is_online
$function$;

CREATE OR REPLACE FUNCTION public._assistant_trips(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_dp        public.driver_profiles%ROWTYPE;
  v_vehicle   public.vehicles%ROWTYPE;
  v_today     timestamptz := public._assistant_day_start(now());
  v_yesterday timestamptz := public._assistant_day_start(public._assistant_day_start(now()) - interval '12 hours');
  v_radius    numeric := public.get_platform_config_numeric('dispatch_max_radius_m', 50000);
  v_silence   numeric := public.get_platform_config_numeric('dispatch_heartbeat_window_s', 0);
  v_type      public.vehicle_type;
  v_carries   boolean;
  v_blockers  text[] := '{}';
  v_warnings  text[] := '{}';
  v_offers    record;
  v_requests  integer;
  v_last      record;
  v_last_km   integer;
  v_rides     jsonb;
  v_recent    jsonb;
BEGIN
  SELECT * INTO v_dp FROM public.driver_profiles WHERE user_id = p_user;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_vehicle FROM public._assistant_vehicle(v_dp.id);
  -- The vehicle is written in the last step of the registration: until then, the type they said.
  v_type := COALESCE(v_vehicle.type, v_dp.signup_vehicle_type);
  v_carries := COALESCE(v_vehicle.accepts_cargo, v_type = 'bicicleta');

  SELECT count(*) FILTER (WHERE o.offered_at >= v_today) AS today,
         count(*) FILTER (WHERE o.offered_at >= v_yesterday AND o.offered_at < v_today) AS yesterday,
         count(*) AS week INTO v_offers
    FROM public.ride_offers o WHERE o.driver_profile_id = v_dp.id AND o.offered_at >= now() - interval '7 days'
     AND o.withdrawn_at IS NULL;      -- one that was taken back does not count, as in the acceptance rate (00781)

  -- What people asked for that the dispatch would offer to this driver, in 24 hours and in the driver's
  -- own world: test accounts and real ones never see each other. A delivery is only for who carries,
  -- and a passenger is not for who chose "Solo mensajería" (00781). The vehicle they work with has to
  -- take it: seats for everyone, or the parcel (00861). Only how many, and how far the last one was.
  WITH asked AS (
    SELECT r.created_at, r.pickup_location FROM public.rides r JOIN public.users c ON c.id = r.customer_id
     WHERE r.created_at >= now() - interval '24 hours' AND r.service_type <> 'moto_deportiva'
       AND c.is_test = (SELECT u.is_test FROM public.users u WHERE u.id = p_user)
       AND CASE WHEN r.service_type = 'mensajeria' THEN v_type <> 'bicicleta' ELSE v_type = ANY (public._vehicle_types_for_service(r.service_type)) END
       AND CASE WHEN r.ride_mode = 'cargo' OR r.service_type = 'mensajeria' THEN v_carries ELSE NOT v_dp.cargo_only END
       AND (v_vehicle.is_active IS NOT TRUE OR public._chosen_vehicle_carries(r, v_dp.id)))
  SELECT n.total, l.created_at, l.pickup_location INTO v_last
    FROM (SELECT count(*) AS total FROM asked) n LEFT JOIN LATERAL (SELECT * FROM asked a ORDER BY a.created_at DESC LIMIT 1) l ON true;
  -- Nobody knows yet for which vehicle: that is not zero.
  v_requests := CASE WHEN v_type IS NOT NULL THEN v_last.total END;
  -- To a corner of a 0.05 degree grid (some 5 km), never to the pickup: a driver can move their
  -- own position, and with three exact distances anybody finds the point (the lesson of 00645).
  IF v_last.pickup_location IS NOT NULL AND v_dp.current_location IS NOT NULL THEN
    v_last_km := round(ST_Distance(v_dp.current_location, ST_SnapToGrid(v_last.pickup_location::geometry, 0.05)::geography) / 1000);
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', x.id, 'status', x.status, 'at', x.at, 'payment', x.payment_method,
           'fareTriciCoin', x.final_fare_cup, 'commissionTriciCoin', x.commission,
           -- What Ganancias shows (tripNetEarnings). Without the commission nobody knows it, and it is NULL.
           'netTriciCoin', x.final_fare_cup - x.commission + x.tip + x.subsidy, 'canceledBy', x.canceled_who) ORDER BY x.at DESC, x.id), '[]')
    INTO v_rides
    FROM (SELECT r.id, r.status, COALESCE(r.completed_at, r.canceled_at, r.accepted_at, r.created_at) AS at, r.payment_method, r.final_fare_cup,
                 (SELECT s.commission_amount FROM public.ride_pricing_snapshots s
                   WHERE s.ride_id = r.id AND s.snapshot_type = 'final' ORDER BY s.created_at DESC LIMIT 1) AS commission,
                 COALESCE(r.tip_amount, 0) AS tip,
                 -- What TriciGo paid the driver for the passenger's discount (00481): the credit of the pair.
                 COALESCE((SELECT sum(e.amount) FROM public.ledger_transactions t JOIN public.ledger_entries e ON e.transaction_id = t.id
                   WHERE t.idempotency_key = 'promo_subsidy:' || r.id AND t.status = 'posted' AND e.amount > 0), 0) AS subsidy,
                 CASE WHEN r.status <> 'canceled' OR r.canceled_by IS NULL THEN NULL WHEN r.canceled_by = p_user THEN 'driver'
                      WHEN r.canceled_by = r.customer_id THEN 'passenger' ELSE 'team' END AS canceled_who
            FROM public.rides r WHERE r.driver_id = v_dp.id
           ORDER BY COALESCE(r.completed_at, r.canceled_at, r.accepted_at, r.created_at) DESC, r.id LIMIT 5) x;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('status', x.status, 'at', x.offered_at,
           'pickupKm', round((x.distance_m / 1000)::numeric, 1)) ORDER BY x.offered_at DESC), '[]') INTO v_recent
    -- Its time is over before the cron writes it down (00120).
    FROM (SELECT CASE WHEN o.status = 'pending' AND o.expires_at <= now() THEN 'expired' ELSE o.status END AS status, o.offered_at, o.distance_m
            FROM public.ride_offers o WHERE o.driver_profile_id = v_dp.id AND o.withdrawn_at IS NULL ORDER BY o.offered_at DESC LIMIT 5) x;

  -- What stops an offer right now, in the order the driver has to fix it: the filters of
  -- find_best_drivers that are about the driver. When that function gains one, it goes here too, or the
  -- driver reads that nothing is in the way.
  IF v_dp.status <> 'approved' THEN v_blockers := v_blockers || 'not_approved'::text; END IF;
  IF v_vehicle.id IS NULL OR NOT v_vehicle.is_active OR v_vehicle.review_status <> 'approved' THEN v_blockers := v_blockers || 'vehicle'::text; END IF;
  IF NOT v_dp.is_online THEN v_blockers := v_blockers || 'offline'::text;
  ELSIF v_silence > 0 AND v_dp.last_heartbeat_at <= now() - make_interval(secs => v_silence) THEN v_blockers := v_blockers || 'no_signal'::text;
  ELSIF v_dp.last_heartbeat_at IS NULL OR v_dp.last_heartbeat_at < now() - interval '3 minutes' THEN v_warnings := v_warnings || 'no_signal'::text;
  END IF;
  IF v_dp.is_on_break THEN v_blockers := v_blockers || 'break'::text; END IF;
  IF v_dp.current_location IS NULL THEN v_blockers := v_blockers || 'location'::text;
  ELSIF NOT (ST_Y(v_dp.current_location::geometry) BETWEEN 19.3 AND 23.7 AND ST_X(v_dp.current_location::geometry) BETWEEN -85.2 AND -73.8) THEN
    v_blockers := v_blockers || 'abroad'::text;      -- the same box as the dispatch (00526)
  END IF;
  IF public._driver_offers_paused(v_dp.id) THEN v_blockers := v_blockers || 'paused'::text; END IF;
  IF EXISTS (SELECT 1 FROM public.rides r WHERE r.driver_id = v_dp.id AND r.status IN
      ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')) THEN v_blockers := v_blockers || 'on_trip'::text; END IF;
  IF v_dp.status = 'approved' AND (NOT v_dp.is_financially_eligible OR COALESCE(v_dp.match_score, 0) <= 10
      OR EXISTS (SELECT 1 FROM public.cities c WHERE c.id = v_dp.city_id AND NOT c.is_active)) THEN v_blockers := v_blockers || 'team'::text; END IF;

  -- The offers come, and this gets in the way. The dispatch does not look at the balance: accept_ride_v2
  -- does, except in the rides that a company pays (00677).
  IF (public._assistant_balance(p_user) ->> 'sufficient')::boolean IS FALSE THEN v_warnings := v_warnings || 'balance'::text; END IF;
  IF EXISTS (SELECT 1 FROM public.push_registration_status p WHERE p.user_id = p_user AND p.app = 'driver'
      AND p.outcome IN ('denied', 'blocked', 'never_asked')) THEN v_warnings := v_warnings || 'alerts'::text; END IF;

  RETURN jsonb_build_object(
    'online', v_dp.is_online,
    'lastSignalMinutesAgo', floor(extract(epoch FROM now() - v_dp.last_heartbeat_at) / 60)::integer,
    'today', jsonb_build_object('onlineMinutes', public._assistant_online_minutes(v_dp.id, v_today, now()), 'offers', v_offers.today),
    'yesterday', jsonb_build_object('onlineMinutes', public._assistant_online_minutes(v_dp.id, v_yesterday, v_today), 'offers', v_offers.yesterday),
    'offersLastSevenDays', v_offers.week,
    'requestsLast24h', v_requests,
    'lastRequest', CASE WHEN v_last_km IS NULL THEN NULL ELSE jsonb_build_object('distanceKm', v_last_km,
      -- The corner is up to 4 km from the pickup, and the distance is rounded: "too far" only when it is, whatever they hide.
      'outsideRadius', v_radius > 0 AND v_last_km - 5 > v_radius / 1000, 'minutesAgo', floor(extract(epoch FROM now() - v_last.created_at) / 60)::integer) END,
    'lastRide', CASE WHEN v_rides = '[]' THEN NULL ELSE jsonb_build_object('own', true, 'status', v_rides -> 0 ->> 'status') END,
    'rides', v_rides, 'offers', v_recent, 'blockers', to_jsonb(v_blockers), 'warnings', to_jsonb(v_warnings),
    -- What the driver chose not to get. A bicycle only carries: that is not a choice.
    'limits', jsonb_build_object('cargoOnly', v_dp.cargo_only AND v_type IS DISTINCT FROM 'bicicleta',
      'maxDistanceKm', substring(v_dp.preferences ->> 'max_distance_km' FROM '^[0-9]{1,4}$')::integer,
      'noLongTrips', COALESCE(v_dp.preferences ->> 'accepts_long_trips', '') = 'false'));
END
$function$;

CREATE OR REPLACE FUNCTION public._assistant_reputation(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_dp      public.driver_profiles%ROWTYPE;
  v_reviews integer;
  v_window  integer := LEAST(GREATEST(round(public.get_platform_config_numeric('driver_cancel_window_days', 7)), 1), 365)::integer;
  v_counted integer;
  v_until   timestamptz;
BEGIN
  SELECT * INTO v_dp FROM public.driver_profiles WHERE user_id = p_user;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT count(*) INTO v_reviews FROM public.reviews r WHERE r.reviewee_id = p_user AND r.is_visible;
  SELECT count(*) FILTER (WHERE c.counted AND c.created_at >= now() - make_interval(days => v_window)),
         max(c.pause_until) FILTER (WHERE c.pause_until > now()) INTO v_counted, v_until
    FROM public.driver_cancellations c WHERE c.driver_profile_id = v_dp.id;
  IF NOT public._driver_offers_paused(v_dp.id) THEN
    v_until := NULL;
  END IF;
  RETURN jsonb_build_object(
    'stars', CASE WHEN v_reviews > 0 THEN round(v_dp.rating_avg, 1)::float8 END, 'reviews', v_reviews,
    'acceptancePercent', CASE WHEN v_dp.total_rides_offered > 0 THEN round(v_dp.acceptance_rate)::integer END,
    'countedCancellations', v_counted, 'windowDays', v_window,
    'pauseMinutesLeft', COALESCE(ceil(extract(epoch FROM v_until - now()) / 60)::integer, 0),
    'reason', CASE WHEN v_until IS NOT NULL THEN 'cancellations' END);
END
$function$;

-- Tells the team once a month. It never makes the driver's question fail.
CREATE OR REPLACE FUNCTION public._assistant_cap_mail(p_month date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_key  text;
  v_to   text;
  v_rcpt text;
  v_html text;
BEGIN
  UPDATE public.assistant_spend SET cap_mailed_at = now() WHERE month = p_month AND cap_mailed_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_key := public.get_service_role_key();
  v_to := public.get_platform_config_text('business_notification_email');
  IF v_key IS NULL OR v_to IS NULL OR position('@' IN v_to) = 0 THEN
    RAISE EXCEPTION 'no service role key or no recipients';
  END IF;
  v_html := '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:620px;margin:0 auto;padding:24px;color:#111">'
    || '<h2>El asistente de choferes llegó al tope del mes</h2><p>El asistente deja de contestar hasta el mes que viene. '
    || 'La app sigue con la Ayuda y los tickets.</p><p>Para subir el tope: panel, Ajustes, Configuración de la plataforma, '
    || '<code>driver_assistant_monthly_usd</code>.</p></body></html>';
  FOREACH v_rcpt IN ARRAY string_to_array(v_to, ',') LOOP
    CONTINUE WHEN position('@' IN v_rcpt) = 0;
    PERFORM public.cron_http_post('assistant-cap-alert',
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
      body    := jsonb_build_object('recipient_email', btrim(v_rcpt), 'subject', '[TriciGo] El asistente de choferes llegó al tope del mes',
                                    'template', v_html, 'data', '{}'::jsonb));
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  -- cap_mailed_at goes back to NULL with this block: the next refused question tries again.
  PERFORM public.log_rpc_attempt('assistant_begin_turn', NULL, NULL, 'cap_mail_failed', jsonb_build_object('error', SQLERRM));
END
$function$;

-- The driver -----------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assistant_my_approval()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT public._assistant_approval(auth.uid()) $function$;
CREATE OR REPLACE FUNCTION public.assistant_my_balance()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT public._assistant_balance(auth.uid()) $function$;
CREATE OR REPLACE FUNCTION public.assistant_my_trips()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT public._assistant_trips(auth.uid()) $function$;
CREATE OR REPLACE FUNCTION public.assistant_my_reputation()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT public._assistant_reputation(auth.uid()) $function$;

-- Whether to show it and what is left today; with p_with_facts, what La Piquera opens with.
CREATE OR REPLACE FUNCTION public.get_my_assistant(p_with_facts boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_access text := public._assistant_access(auth.uid());
  v_out    jsonb;
  v_conv   public.assistant_conversations%ROWTYPE;
BEGIN
  IF v_access = 'ok' AND NOT public._assistant_provider_ready() THEN
    v_access := 'provider';
  END IF;
  IF v_access = 'ok' AND NOT public._assistant_fits((SELECT p.reserve_micro_usd FROM public.assistant_provider p)) THEN
    v_access := 'month_cap';
  END IF;
  IF v_access <> 'ok' THEN
    RETURN jsonb_build_object('available', false, 'reason', v_access);
  END IF;
  v_out := jsonb_build_object('available', true, 'reason', NULL, 'limit', public._assistant_daily_limit(), 'remaining', public._assistant_left(v_uid));
  IF NOT COALESCE(p_with_facts, false) THEN
    RETURN v_out;
  END IF;
  SELECT * INTO v_conv FROM public.assistant_conversations c
   WHERE c.user_id = v_uid AND c.last_turn_at >= now() - interval '12 hours' ORDER BY c.last_turn_at DESC LIMIT 1;
  RETURN v_out || jsonb_build_object(
    'firstName', (SELECT NULLIF(split_part(btrim(u.full_name), ' ', 1), '') FROM public.users u WHERE u.id = v_uid),
    'approval', public._assistant_approval(v_uid), 'balance', public._assistant_balance(v_uid),
    'trips', public._assistant_trips(v_uid), 'reputation', public._assistant_reputation(v_uid),
    'conversation', CASE WHEN v_conv.id IS NULL THEN NULL ELSE jsonb_build_object('id', v_conv.id, 'character', v_conv.character,
      'turns', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', x.id, 'question', x.question, 'answer', x.answer, 'helped', x.helped,
                         'proposalOutcome', x.proposal_outcome, 'at', x.started_at) ORDER BY x.started_at, x.id), '[]')
                  FROM (SELECT t.* FROM public.assistant_turns t WHERE t.conversation_id = v_conv.id AND t.state = 'answered'
                         ORDER BY t.started_at DESC, t.id LIMIT 20) x)) END);
END
$function$;

-- What the driver confirmed in a card, once. When the answer to one is lost nobody knows whether it
-- arrived, and they can open another card with the same words, or close the app and open it again. So the
-- server is the one that knows: the same words within ten minutes are the one that is already there, its id
-- comes back, and a card keeps for good the one it ended up in (assistant_sent_cards). They run as who
-- calls them (SECURITY INVOKER), so the policies and the guards of the two tables (00653) look at the
-- driver as when the app writes them itself.
CREATE OR REPLACE FUNCTION public.send_assistant_ticket(p_id uuid, p_category text, p_subject text, p_text text)
RETURNS uuid LANGUAGE plpgsql SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_text text := btrim(p_text);
  v_id   uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'send_assistant_ticket: no session' USING ERRCODE = '42501';
  END IF;
  IF (p_id IS NOT NULL AND char_length(v_text) BETWEEN 1 AND 2000 AND char_length(btrim(p_subject)) BETWEEN 1 AND 120
      AND p_category IN ('account_issue', 'payment_issue', 'ride_issue', 'other')) IS NOT TRUE THEN
    RAISE EXCEPTION 'send_assistant_ticket: invalid arguments' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('assistant_card:' || v_uid::text, 0));
  SELECT c.row_id INTO v_id FROM public.assistant_sent_cards c WHERE c.user_id = v_uid AND c.card_id = p_id;
  IF FOUND THEN
    RETURN v_id;
  END IF;
  SELECT t.id INTO v_id FROM public.support_tickets t
   WHERE t.user_id = v_uid AND t.description = v_text AND t.created_at > now() - interval '10 minutes' ORDER BY t.created_at DESC, t.id LIMIT 1;
  IF NOT FOUND THEN
    INSERT INTO public.support_tickets (id, user_id, category, subject, description) VALUES (p_id, v_uid, p_category, btrim(p_subject), v_text)
    RETURNING id INTO v_id;
  END IF;
  INSERT INTO public.assistant_sent_cards (user_id, card_id, row_id) VALUES (v_uid, p_id, v_id);
  RETURN v_id;
END
$function$;

CREATE OR REPLACE FUNCTION public.send_assistant_report(p_id uuid, p_ride_id uuid, p_type text, p_text text)
RETURNS uuid LANGUAGE plpgsql SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_text text := btrim(p_text);
  v_id   uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'send_assistant_report: no session' USING ERRCODE = '42501';
  END IF;
  -- The four matters of the card. An SOS is another thing: it texts the driver's contacts.
  IF (p_id IS NOT NULL AND p_ride_id IS NOT NULL AND char_length(v_text) BETWEEN 1 AND 2000
      AND p_type IN ('passenger_behavior', 'payment_dispute', 'vehicle_issue', 'safety_concern')) IS NOT TRUE THEN
    RAISE EXCEPTION 'send_assistant_report: invalid arguments' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('assistant_card:' || v_uid::text, 0));
  SELECT c.row_id INTO v_id FROM public.assistant_sent_cards c WHERE c.user_id = v_uid AND c.card_id = p_id;
  IF FOUND THEN
    RETURN v_id;
  END IF;
  SELECT i.id INTO v_id FROM public.incident_reports i
   WHERE i.reported_by = v_uid AND i.ride_id = p_ride_id AND i.type = p_type::public.incident_type AND i.description = v_text
     AND i.created_at > now() - interval '10 minutes' ORDER BY i.created_at DESC, i.id LIMIT 1;
  IF NOT FOUND THEN
    INSERT INTO public.incident_reports (id, ride_id, reported_by, type, description) VALUES (p_id, p_ride_id, v_uid, p_type::public.incident_type, v_text)
    RETURNING id INTO v_id;
  END IF;
  INSERT INTO public.assistant_sent_cards (user_id, card_id, row_id) VALUES (v_uid, p_id, v_id);
  RETURN v_id;
END
$function$;

-- A message to the team, never a decision: one ticket, and later messages in it while it is open.
CREATE OR REPLACE FUNCTION public.request_driver_review()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_driver   uuid;
  v_approval jsonb;
  v_ticket   uuid;
BEGIN
  SELECT dp.id INTO v_driver FROM public.driver_profiles dp JOIN public.users u ON u.id = dp.user_id
   WHERE dp.user_id = v_uid AND u.is_active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'not_driver');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('assistant:' || v_uid::text, 0));
  v_approval := public._assistant_approval(v_uid);
  IF v_approval ->> 'status' <> 'under_review' THEN
    RETURN jsonb_build_object('error', 'not_under_review');
  END IF;
  IF v_approval -> 'missing' <> '[]' OR v_approval -> 'rejected' <> '{}' THEN
    RETURN jsonb_build_object('error', 'documents_pending');
  END IF;
  INSERT INTO public.assistant_review_requests AS q (driver_profile_id, requested_at) VALUES (v_driver, now())
  ON CONFLICT (driver_profile_id) DO UPDATE SET requested_at = now() WHERE q.requested_at <= now() - interval '24 hours'
  RETURNING q.ticket_id INTO v_ticket;
  IF NOT FOUND THEN
    -- One of a moment ago is the same tap: the answer to it was lost, and this is it.
    SELECT q.ticket_id INTO v_ticket FROM public.assistant_review_requests q
     WHERE q.driver_profile_id = v_driver AND q.requested_at > now() - interval '10 minutes';
    RETURN CASE WHEN v_ticket IS NULL THEN jsonb_build_object('error', 'too_soon')
                ELSE jsonb_build_object('success', true, 'ticketId', v_ticket) END;
  END IF;
  IF EXISTS (SELECT 1 FROM public.support_tickets t WHERE t.id = v_ticket AND t.user_id = v_uid AND t.status NOT IN ('resolved', 'closed')) THEN
    INSERT INTO public.ticket_messages (ticket_id, sender_id, message, is_admin)
    VALUES (v_ticket, v_uid, 'Vuelvo a pedir que revisen mi solicitud de conductor.', false);
  ELSE
    INSERT INTO public.support_tickets (user_id, category, subject, description, status, priority)
    VALUES (v_uid, 'account_issue', 'Pide que revisen su solicitud de conductor',
            'El conductor lo pidió desde La Piquera. Tiene todos los documentos subidos y ninguno rechazado. Mientras su cuenta '
            || 'no esté aprobada no puede abrir este ticket en la app: decide en su ficha o escríbele por WhatsApp.', 'open', 'normal')
    RETURNING id INTO v_ticket;
    UPDATE public.assistant_review_requests SET ticket_id = v_ticket WHERE driver_profile_id = v_driver;
  END IF;
  RETURN jsonb_build_object('success', true, 'ticketId', v_ticket);
END
$function$;

CREATE OR REPLACE FUNCTION public.rate_assistant_turn(p_turn_id uuid, p_helped boolean DEFAULT NULL, p_proposal_outcome text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF p_proposal_outcome IS NOT NULL AND p_proposal_outcome NOT IN ('confirmed', 'cancelled') THEN
    RETURN false;
  END IF;
  UPDATE public.assistant_turns t
     SET helped = COALESCE(p_helped, t.helped), proposal_outcome = COALESCE(p_proposal_outcome, t.proposal_outcome)
   WHERE t.id = p_turn_id AND t.user_id = auth.uid() AND t.state = 'answered';
  RETURN FOUND;
END
$function$;

-- The Edge Function ----------------------------------------------------------------------------
-- Nothing is paid without this first. One admission for everybody: the second transaction waits for
-- this row and checks the new sum.
CREATE OR REPLACE FUNCTION public.assistant_reserve(p_micro_usd bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_month date := public._assistant_month(now());
BEGIN
  IF p_micro_usd IS NULL OR p_micro_usd <= 0 OR p_micro_usd > 1000000 THEN
    RAISE EXCEPTION 'assistant_reserve: invalid amount' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.assistant_spend (month) VALUES (v_month) ON CONFLICT (month) DO NOTHING;
  UPDATE public.assistant_spend SET micro_usd = micro_usd + p_micro_usd
   WHERE month = v_month AND micro_usd + p_micro_usd <= public._assistant_cap_micro_usd();
  RETURN FOUND;
END
$function$;

-- status: ok | replay | busy | closed | off | provider | not_driver | daily_limit | month_cap
CREATE OR REPLACE FUNCTION public.assistant_begin_turn(
  p_user_id uuid, p_client_message_id uuid, p_character text, p_locale text, p_question text,
  p_conversation_id uuid, p_reserve_micro_usd bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_access       text;
  v_turn         public.assistant_turns%ROWTYPE;
  v_left         integer;
  v_conversation uuid;
  v_approved     boolean;
BEGIN
  IF p_user_id IS NULL OR p_client_message_id IS NULL OR p_reserve_micro_usd IS NULL
     OR p_reserve_micro_usd <= 0 OR p_reserve_micro_usd > 1000000 THEN
    RAISE EXCEPTION 'assistant_begin_turn: invalid arguments' USING ERRCODE = '22023';
  END IF;
  -- One turn of a driver begins or ends at a time.
  PERFORM pg_advisory_xact_lock(hashtextextended('assistant:' || p_user_id::text, 0));
  v_access := public._assistant_access(p_user_id);
  IF v_access <> 'ok' THEN
    RETURN jsonb_build_object('status', v_access);
  END IF;

  -- The function died: its turn ends here, and what it reserved stays spent.
  UPDATE public.assistant_turns SET state = 'abandoned', closed_at = now(), outcome = 'lease', cost_micro_usd = reserved_micro_usd
   WHERE user_id = p_user_id AND state = 'open' AND started_at < now() - public._assistant_lease();

  SELECT * INTO v_turn FROM public.assistant_turns WHERE user_id = p_user_id AND client_message_id = p_client_message_id;
  IF FOUND THEN
    RETURN CASE v_turn.state
      WHEN 'answered' THEN jsonb_build_object('status', 'replay', 'turnId', v_turn.id, 'conversationId', v_turn.conversation_id, 'answer', v_turn.answer,
                                                  'closed', NOT public._assistant_open())
      WHEN 'open' THEN jsonb_build_object('status', 'busy')
      ELSE jsonb_build_object('status', 'closed', 'closed', NOT public._assistant_open()) END;
  END IF;
  IF EXISTS (SELECT 1 FROM public.assistant_turns WHERE user_id = p_user_id AND state = 'open') THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;

  -- The app may have been open since before: with the provider closed, asking would only fail again.
  IF NOT public._assistant_provider_ready() THEN
    RETURN jsonb_build_object('status', 'provider');
  END IF;
  v_left := public._assistant_left(p_user_id);
  IF v_left <= 0 THEN
    RETURN jsonb_build_object('status', 'daily_limit', 'limit', public._assistant_daily_limit());
  END IF;
  IF NOT public.assistant_reserve(p_reserve_micro_usd) THEN
    PERFORM public._assistant_cap_mail(public._assistant_month(now()));
    RETURN jsonb_build_object('status', 'month_cap');
  END IF;

  -- Somebody else's conversation, or one that no longer exists, is a new one.
  SELECT c.id INTO v_conversation FROM public.assistant_conversations c
   WHERE c.user_id = p_user_id AND c.character = p_character AND c.last_turn_at >= now() - interval '12 hours'
     AND (p_conversation_id IS NULL OR c.id = p_conversation_id)
   ORDER BY c.last_turn_at DESC LIMIT 1;
  IF v_conversation IS NULL THEN
    INSERT INTO public.assistant_conversations (user_id, character, locale) VALUES (p_user_id, p_character, p_locale)
    RETURNING id INTO v_conversation;
  ELSE
    UPDATE public.assistant_conversations SET last_turn_at = now(), locale = p_locale WHERE id = v_conversation;
  END IF;
  INSERT INTO public.assistant_turns (conversation_id, user_id, client_message_id, question, reserved_micro_usd)
  VALUES (v_conversation, p_user_id, p_client_message_id, p_question, p_reserve_micro_usd) RETURNING * INTO v_turn;

  -- Who is not approved, or is suspended, only has the screens of the registration, and gets the
  -- questions that the team marked for them.
  v_approved := COALESCE((SELECT dp.status = 'approved' FROM public.driver_profiles dp WHERE dp.user_id = p_user_id), false);
  RETURN jsonb_build_object(
    'status', 'ok', 'turnId', v_turn.id, 'conversationId', v_conversation, 'remaining', v_left - 1,
    'model', public.get_platform_config_text('driver_assistant_model'), 'approved', v_approved,
    -- What was said, without the figures that were shown: only which facts they were.
    'history', (SELECT COALESCE(jsonb_agg(jsonb_build_object('question', h.question, 'text', h.answer ->> 'text',
                         'facts', h.fact_ids, 'sameConversation', h.same) ORDER BY h.started_at, h.id), '[]')
      FROM (SELECT t.id, t.question, t.answer, t.started_at, t.conversation_id = v_conversation AS same,
                   (SELECT COALESCE(jsonb_agg(f ->> 'id'), '[]') FROM jsonb_array_elements(t.answer -> 'facts') f) AS fact_ids,
                   row_number() OVER (PARTITION BY t.conversation_id = v_conversation ORDER BY t.started_at DESC, t.id) AS n
              FROM public.assistant_turns t WHERE t.user_id = p_user_id AND t.state = 'answered') h
     WHERE h.n <= CASE WHEN h.same THEN 10 ELSE 6 END),
    'faqs', (SELECT COALESCE(jsonb_agg(jsonb_build_object('topic', f.topic,
                      'alternates', f.alternates,
                      'question', CASE p_locale WHEN 'en' THEN f.question_en WHEN 'pt' THEN f.question_pt ELSE f.question_es END,
                      'answer', CASE p_locale WHEN 'en' THEN f.answer_en WHEN 'pt' THEN f.answer_pt ELSE f.answer_es END)
                      ORDER BY f.sort_order, f.topic), '[]')
      FROM public.support_faqs f WHERE f.audience = 'driver' AND f.is_active AND (v_approved OR f.before_approval)));
END
$function$;

-- Closes a turn once. status: ok (also the same answer again: the first reply was lost) | late
-- (somebody closed it before: nothing changes). closed: this was the last one, the next question of
-- this driver would be turned away; the app says it at once instead of when they have written it.
CREATE OR REPLACE FUNCTION public.assistant_finish_turn(
  p_turn_id uuid, p_outcome text, p_answer jsonb, p_used_tools text[], p_model text,
  p_input_tokens integer, p_output_tokens integer, p_cost_micro_usd bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_turn public.assistant_turns%ROWTYPE;
  v_cost bigint := GREATEST(COALESCE(p_cost_micro_usd, 0), 0);
BEGIN
  SELECT * INTO v_turn FROM public.assistant_turns WHERE id = p_turn_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'late');      -- the account was deleted meanwhile
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('assistant:' || v_turn.user_id::text, 0));
  UPDATE public.assistant_turns
     SET state = CASE WHEN p_answer IS NULL THEN 'failed' ELSE 'answered' END, closed_at = now(), answer = p_answer,
         outcome = left(p_outcome, 60), used_tools = COALESCE(p_used_tools, '{}'), model = p_model,
         input_tokens = p_input_tokens, output_tokens = p_output_tokens, cost_micro_usd = v_cost
   WHERE id = p_turn_id AND state = 'open';
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', CASE WHEN EXISTS (SELECT 1 FROM public.assistant_turns t
        WHERE t.id = p_turn_id AND t.state = 'answered' AND t.answer = p_answer) THEN 'ok' ELSE 'late' END,
      'closed', public._assistant_access(v_turn.user_id) <> 'ok' OR NOT public._assistant_open());
  END IF;
  UPDATE public.assistant_spend SET micro_usd = GREATEST(micro_usd - v_turn.reserved_micro_usd + v_cost, 0)
   WHERE month = public._assistant_month(v_turn.started_at);
  UPDATE public.assistant_conversations SET last_turn_at = now() WHERE id = v_turn.conversation_id;
  -- After giving back what it did not spend: what this one had set aside may be what the next one needs.
  RETURN jsonb_build_object('status', 'ok', 'closed', public._assistant_access(v_turn.user_id) <> 'ok' OR NOT public._assistant_open());
END
$function$;

-- What the function found: NULL, a question would be answered; if not, what is wrong. True when it was
-- written down. A question that was refused always is. A check says how many refusals there were when it
-- began (p_refusals): if there was another one meanwhile, of a question or of a check, what it saw is old. And from a refusal only an
-- answer gets out (p_answered), because the list of models answers even for an account without a card.
CREATE OR REPLACE FUNCTION public.assistant_set_provider(
  p_problem text, p_reserve_micro_usd bigint DEFAULT NULL, p_refusals bigint DEFAULT NULL, p_answered boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF p_problem IS NULL AND COALESCE(p_reserve_micro_usd, 0) <= 0 THEN
    RAISE EXCEPTION 'assistant_set_provider: ready, and nobody said what a question can cost' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.assistant_provider (only_row) VALUES (true) ON CONFLICT (only_row) DO NOTHING;
  UPDATE public.assistant_provider p
     SET ready_at = CASE WHEN p_problem IS NULL THEN now() END, problem = left(p_problem, 60),
         reserve_micro_usd = COALESCE(p_reserve_micro_usd, p.reserve_micro_usd),
         refusals = p.refusals + CASE WHEN p_problem = 'refused' THEN 1 ELSE 0 END
   WHERE (p_refusals IS NULL OR p_refusals = p.refusals)
     AND (p.problem IS DISTINCT FROM 'refused' OR p_problem = 'refused' OR (p_problem IS NULL AND p_answered));
  RETURN FOUND;
END
$function$;

-- Every ten minutes while it is on. The function looks at its key and at the provider's list, which
-- costs nothing, and answers through assistant_set_provider. The list can answer when the questions do
-- not (an account without a card), so while the doors are closed, the first time too, it also asks for
-- one word, and pays for it like a question (assistant_reserve). A bad answer is an HTTP error, so
-- check_cron_http_failures tells the team. And with no money left for a question the app offers none, so
-- nobody finds out by asking: the mail about the cap goes from here.
CREATE OR REPLACE FUNCTION public.check_assistant_provider()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_key      text;
  v_provider public.assistant_provider%ROWTYPE;
BEGIN
  IF public._assistant_mode() NOT IN ('on', 'test') THEN
    RETURN;
  END IF;
  v_key := public.get_service_role_key();
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'check_assistant_provider: no service role key';
  END IF;
  SELECT * INTO v_provider FROM public.assistant_provider;
  IF NOT public._assistant_fits(COALESCE(v_provider.reserve_micro_usd, 0)) THEN
    PERFORM public._assistant_cap_mail(public._assistant_month(now()));
  END IF;
  PERFORM public.cron_http_post('assistant-provider',
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/driver-assistant',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
    body    := jsonb_build_object('model', public.get_platform_config_text('driver_assistant_model'),
                                  'ask', NOT public._assistant_provider_ready(), 'refusals', COALESCE(v_provider.refusals, 0)));
END
$function$;
SELECT cron.schedule('check-assistant-provider', '4-59/10 * * * *', 'SELECT public.check_assistant_provider()');

-- The panel ------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._assistant_require_panel()
RETURNS void LANGUAGE plpgsql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NOT (public.is_ops_staff() OR public.is_marketing()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
END
$function$;

-- p_filter: all | not_helped | fallback (it said that it does not know) | failed | proposal
CREATE OR REPLACE FUNCTION public.admin_assistant_conversations(
  p_filter text DEFAULT 'all', p_search text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS TABLE (conversation_id uuid, driver_profile_id uuid, driver_name text, is_test boolean, "character" text, locale text,
               turns integer, not_helped integer, fallbacks integer, failures integer, proposals integer,
               last_question text, last_turn_at timestamptz, total_count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
#variable_conflict use_column
DECLARE
  v_like text := '%' || replace(replace(replace(btrim(COALESCE(p_search, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
BEGIN
  PERFORM public._assistant_require_panel();
  RETURN QUERY
  SELECT q.*, count(*) OVER () FROM (
    SELECT c.id, dp.id AS driver, u.full_name, COALESCE(u.is_test, false), c.character, c.locale, s.turns, s.not_helped,
           s.fallbacks, s.failures, s.proposals, s.last_question, c.last_turn_at
      FROM public.assistant_conversations c
      JOIN public.users u ON u.id = c.user_id
      LEFT JOIN public.driver_profiles dp ON dp.user_id = c.user_id
      CROSS JOIN LATERAL (
        SELECT count(*)::integer AS turns, count(*) FILTER (WHERE t.helped IS FALSE)::integer AS not_helped,
               count(*) FILTER (WHERE t.outcome = 'fallback')::integer AS fallbacks,
               count(*) FILTER (WHERE t.state IN ('failed', 'abandoned'))::integer AS failures,
               count(*) FILTER (WHERE jsonb_typeof(t.answer -> 'action') = 'object')::integer AS proposals,
               (array_agg(t.question ORDER BY t.started_at DESC, t.id))[1] AS last_question,
               bool_or(t.question ILIKE v_like OR t.answer ->> 'text' ILIKE v_like) AS said
          FROM public.assistant_turns t WHERE t.conversation_id = c.id) s
     WHERE s.turns > 0
       AND (btrim(COALESCE(p_search, '')) = '' OR u.full_name ILIKE v_like OR s.said)
       AND CASE COALESCE(p_filter, 'all') WHEN 'all' THEN true WHEN 'not_helped' THEN s.not_helped > 0
             WHEN 'fallback' THEN s.fallbacks > 0 WHEN 'failed' THEN s.failures > 0 WHEN 'proposal' THEN s.proposals > 0 ELSE false END
  ) q
  ORDER BY q.last_turn_at DESC, q.id
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200) OFFSET GREATEST(COALESCE(p_offset, 0), 0);
END
$function$;

CREATE OR REPLACE FUNCTION public.admin_assistant_turns(p_conversation_id uuid)
RETURNS TABLE (turn_id uuid, started_at timestamptz, state text, question text, answer jsonb, outcome text, used_tools text[],
               helped boolean, proposal_outcome text, model text, input_tokens integer, output_tokens integer, cost_micro_usd bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
#variable_conflict use_column
BEGIN
  PERFORM public._assistant_require_panel();
  RETURN QUERY
  SELECT t.id, t.started_at, t.state, t.question, t.answer, t.outcome, t.used_tools, t.helped, t.proposal_outcome, t.model,
         t.input_tokens, t.output_tokens, t.cost_micro_usd
    FROM public.assistant_turns t WHERE t.conversation_id = p_conversation_id ORDER BY t.started_at, t.id;
END
$function$;

CREATE OR REPLACE FUNCTION public.admin_assistant_stats(p_days integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_out jsonb;
BEGIN
  PERFORM public._assistant_require_panel();
  SELECT jsonb_build_object(
      'questions', count(*), 'drivers', count(DISTINCT t.user_id), 'answered', count(*) FILTER (WHERE t.state = 'answered'),
      'fallbacks', count(*) FILTER (WHERE t.outcome = 'fallback'), 'failures', count(*) FILTER (WHERE t.state IN ('failed', 'abandoned')),
      'helped', count(*) FILTER (WHERE t.helped), 'notHelped', count(*) FILTER (WHERE t.helped IS FALSE),
      'proposals', count(*) FILTER (WHERE jsonb_typeof(t.answer -> 'action') = 'object'),
      'confirmed', count(*) FILTER (WHERE t.proposal_outcome = 'confirmed')) INTO v_out
    FROM public.assistant_turns t
   WHERE t.started_at >= now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 30), 1), 90));
  RETURN v_out || jsonb_build_object(
    'mode', public._assistant_mode(), 'providerReady', public._assistant_provider_ready(),
    'model', public.get_platform_config_text('driver_assistant_model'), 'dailyLimit', public._assistant_daily_limit(),
    'capMicroUsd', public._assistant_cap_micro_usd(),
    'spentMicroUsd', COALESCE((SELECT s.micro_usd FROM public.assistant_spend s WHERE s.month = public._assistant_month(now())), 0));
END
$function$;

-- 90 days --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prune_assistant_conversations()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_turns integer;
BEGIN
  DELETE FROM public.assistant_turns WHERE started_at < now() - interval '90 days';
  GET DIAGNOSTICS v_turns = ROW_COUNT;
  DELETE FROM public.assistant_sent_cards WHERE created_at < now() - interval '90 days';
  DELETE FROM public.assistant_conversations c WHERE c.last_turn_at < now() - interval '90 days'
    AND NOT EXISTS (SELECT 1 FROM public.assistant_turns t WHERE t.conversation_id = c.id);
  RETURN v_turns;
END
$function$;
SELECT cron.schedule('prune-assistant-conversations', '52 3 * * *', 'SELECT public.prune_assistant_conversations()');

-- Who can call what ----------------------------------------------------------------------------
DO $grants$
DECLARE
  f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('get_my_assistant', 'assistant_my_approval', 'assistant_my_balance', 'assistant_my_trips', 'assistant_my_reputation',
        'send_assistant_ticket', 'send_assistant_report', 'request_driver_review', 'rate_assistant_turn', 'admin_assistant_conversations', 'admin_assistant_turns', 'admin_assistant_stats',
        'assistant_reserve', 'assistant_begin_turn', 'assistant_finish_turn', 'assistant_set_provider', 'check_assistant_provider', 'prune_assistant_conversations',
        '_assistant_day_start', '_assistant_month', '_assistant_cap_micro_usd', '_assistant_daily_limit', '_assistant_mode', '_assistant_provider_ready', '_assistant_fits', '_assistant_open', '_assistant_lease', '_assistant_left', '_assistant_access', '_assistant_vehicle', '_assistant_approval',
        '_assistant_balance', '_assistant_online_minutes', '_assistant_trips', '_assistant_reputation', '_assistant_cap_mail',
        '_assistant_require_panel') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.proname NOT LIKE '\_%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
    END IF;
    IF f.proname ~ '^(get_my_assistant|assistant_my_|send_assistant_|request_driver_review|rate_assistant_turn|admin_assistant_)' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    END IF;
  END LOOP;
END
$grants$;

-- Checks ---------------------------------------------------------------------------------------
DO $check$
DECLARE
  v_table text;
  v_bad   text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['assistant_conversations', 'assistant_turns', 'assistant_spend', 'assistant_review_requests', 'assistant_provider'] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || v_table)::regclass)
       OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = ('public.' || v_table)::regclass)
       OR has_any_column_privilege('anon', 'public.' || v_table, 'SELECT, INSERT, UPDATE')
       OR has_any_column_privilege('authenticated', 'public.' || v_table, 'SELECT, INSERT, UPDATE')
       OR has_table_privilege('anon', 'public.' || v_table, 'DELETE, TRUNCATE')
       OR has_table_privilege('authenticated', 'public.' || v_table, 'DELETE, TRUNCATE') THEN
      RAISE EXCEPTION '00801: % is open to the API', v_table;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.assistant_sent_cards'::regclass)
     OR has_table_privilege('anon', 'public.assistant_sent_cards', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     OR has_table_privilege('authenticated', 'public.assistant_sent_cards', 'UPDATE, DELETE, TRUNCATE') THEN
    RAISE EXCEPTION '00801: assistant_sent_cards is open to more than its driver';
  END IF;
  SELECT string_agg(p.proname, ', ') INTO v_bad FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname ~ '^_?(get_my_assistant|assistant_|send_assistant_|admin_assistant_|request_driver_review|rate_assistant|prune_assistant|check_assistant)'
     AND (has_function_privilege('anon', p.oid, 'EXECUTE')
          OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
             <> (p.proname ~ '^(get_my_assistant|assistant_my_|send_assistant_|request_driver_review|rate_assistant_turn|admin_assistant_)'));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00801: wrong EXECUTE on %', v_bad;
  END IF;
  -- Every function a client can call takes the account from the session.
  SELECT string_agg(p.proname, ', ') INTO v_bad FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname ~ '^(get_my_assistant|assistant_my_|send_assistant_|request_driver_review|rate_assistant_turn)'
     AND (p.prosrc !~ 'auth\.uid\(\)' OR pg_get_function_identity_arguments(p.oid) ~* 'user');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00801: % does not take the account from the session', v_bad;
  END IF;
END
$check$;
