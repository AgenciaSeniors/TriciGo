-- 00886: the assistant in the passenger app (TG-38).
--
-- The one of the drivers (00801) stays as it is: its functions keep their name and their arguments, and
-- mean the driver app. Next to them are the same ones with the app as an argument ('driver', 'rider').
--
--   assistant_conversations, assistant_turns   which app they are of (audience)
--   assistant_spend                            a row per month and app: neither spends the money of the other
--   rider_assistant_mode / _daily_limit / _monthly_usd   its own switch and limits; it is born off
--   support_faqs                               the audience 'rider', with the ten questions of Help
--   admin_support_faqs()                       only the ones of the drivers: a panel that is open from before
--                                              saves whatever it lists as one of theirs, and the two apps have
--                                              questions with the same name ('pricing', 'payment')
--   get_rider_support_faqs(locale)             what Help reads in the passenger app. NULL says that they were never
--                                              there, and [] that the team withdrew them all
--
--   The passenger (auth.uid(), never a user as a parameter): get_my_rider_assistant, assistant_my_rides,
--   assistant_my_wallet, send_rider_assistant_ticket. None returns an address, a place, or who the driver was.
--
-- A reason that somebody of the team typed when they canceled a trip does not leave the database here: only
-- what has the shape of a code (words_like_this) does, and the function drops the ones it does not know.
--
-- It can run again over itself. Over a body of 00800 or 00801 that somebody changed later it stops, even if the
-- change kept the mark '-- 00886': its own bodies are known by their fingerprint, next to the ones it replaces.

SET LOCAL lock_timeout = '2s';

-- It replaces bodies of 00800 and 00801: over any other body it changes nothing. Each one with its
-- fingerprint before this migration and after it.
DO $needs$
DECLARE
  v_bad text;
BEGIN
  IF to_regclass('public.assistant_turns') IS NULL OR to_regclass('public.support_faqs') IS NULL THEN
    RAISE EXCEPTION '00886 needs 00800 and 00801';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.rides'::regclass AND attname = 'requester_rides_along' AND NOT attisdropped) THEN
    RAISE EXCEPTION '00886 needs 00769';
  END IF;
  IF to_regprocedure('public._business_requester_left(uuid)') IS NULL OR to_regclass('public.corporate_employees') IS NULL THEN
    RAISE EXCEPTION '00886 needs 00872';
  END IF;
  SELECT string_agg(k.sig, ', ') INTO v_bad FROM (VALUES
    ('44483e7b6d8f26801fea8688b8edf2cd', '6716e005f1108b4a2181ed9a25f1d9f6', '_assistant_access(uuid)'),
    ('bf55e8093d862b714dfe72abe2f67815', '5a5a37a7949300e8d02334b529874db6', '_assistant_cap_mail(date)'),
    ('fc458d54ce7b40b8c424e31fa375c7ca', '728fc3a05807c9f93903787d4e764ff1', '_assistant_cap_micro_usd()'),
    ('4bd5517231d3fad207981bfd89438e23', 'f89bb2b07fb75ba657fbf54c5cb9f65d', '_assistant_daily_limit()'),
    ('d73065807a09101b1a60e9ddd7024aae', 'add7d22cccead8a88a2cfa01b3baf36b', '_assistant_fits(bigint)'),
    ('95843c582552ab56f6476e5e71284a1d', '3e9a4a83739015f48e973016c4c422d0', '_assistant_left(uuid)'),
    ('1866cfa2d54f56a39d5fd6063b3967f5', '89afee7a23c035010f26c9a441847e98', '_assistant_mode()'),
    ('4b7ef72a8a16a9b497954a98fd274b5d', 'f5e94c46d6cea1205eadfaccce63d87d', '_assistant_open()'),
    ('b2ec0f505629a7084468475dd17637ea', 'dc9eb1a0267e443c8cd60448d581ab50', 'admin_assistant_conversations(text,text,integer,integer)'),
    ('bbab97c7bc92a2a5098d56386503b423', 'fc5c3447daa874dcaf07fff425b0b1b3', 'admin_assistant_stats(integer)'),
    ('d794599e4cac6ffae76a05fc1b335301', 'd64c3ce4e2e1d97ad8cb12caa837c06d', 'admin_save_support_faq(text,text,integer,jsonb)'),
    ('568dad2efe822bd0b532f7bf5a0f72d9', '631d50534abc04ea51512a5ebb39f6f5', 'admin_support_faqs()'),
    ('0d3f7b7a50119715bcfe10aa677d5edf', 'a4d1d0e1b720da1c67899f1aae0e88e7', 'assistant_begin_turn(uuid,uuid,text,text,text,uuid,bigint)'),
    ('4d79c8c3ff44c3214be667d6668b9c64', '2a824eee67184e706bf1e5455928a7bb', 'assistant_finish_turn(uuid,text,jsonb,text[],text,integer,integer,bigint)'),
    ('0d9e9f8445b5cefdc5fe802a5da55083', '0f2f8c5425dc9c7f6e144a73831c412f', 'assistant_reserve(bigint)'),
    ('57b4d19e0a4f6826207e5013322a19bb', '36938acd9ce6eb6893c785b3b0be312d', 'check_assistant_provider()'),
    ('c8d7233b7aafba24cb095a46354d5617', 'e25082b7c013bcd57cb6384dee02b672', 'get_my_assistant(boolean)')
    ) AS k(old_md5, new_md5, sig)
   WHERE to_regprocedure('public.' || k.sig) IS NULL
      OR NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || k.sig)
                      AND md5(replace(p.prosrc, chr(13), '')) IN (k.old_md5, k.new_md5));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00886: these are not the bodies it knows: %', v_bad;
  END IF;
END
$needs$;

-- Tables --------------------------------------------------------------------------------------
ALTER TABLE public.assistant_conversations ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'driver';
ALTER TABLE public.assistant_turns ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'driver';
ALTER TABLE public.assistant_spend ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'driver';
ALTER TABLE public.assistant_conversations DROP CONSTRAINT IF EXISTS assistant_conversations_character_chk;
ALTER TABLE public.assistant_conversations DROP CONSTRAINT IF EXISTS assistant_conversations_audience_chk;
-- Each app has its four. 'tricigo' is the passenger app itself, for who chose nobody.
ALTER TABLE public.assistant_conversations ADD CONSTRAINT assistant_conversations_character_chk
  CHECK ((audience = 'driver' AND character IN ('pancho', 'yani', 'rafa', 'mariela')) OR (audience = 'rider' AND character IN ('nena', 'yoel', 'keyla', 'chago', 'tricigo')));
ALTER TABLE public.assistant_turns DROP CONSTRAINT IF EXISTS assistant_turns_audience_chk;
ALTER TABLE public.assistant_turns ADD CONSTRAINT assistant_turns_audience_chk CHECK (audience IN ('driver', 'rider'));
ALTER TABLE public.assistant_spend DROP CONSTRAINT IF EXISTS assistant_spend_audience_chk;
ALTER TABLE public.assistant_spend ADD CONSTRAINT assistant_spend_audience_chk CHECK (audience IN ('driver', 'rider'));
ALTER TABLE public.assistant_spend DROP CONSTRAINT IF EXISTS assistant_spend_pkey;
ALTER TABLE public.assistant_spend ADD CONSTRAINT assistant_spend_pkey PRIMARY KEY (month, audience);

ALTER TABLE public.support_faqs DROP CONSTRAINT IF EXISTS support_faqs_audience_chk;
ALTER TABLE public.support_faqs ADD CONSTRAINT support_faqs_audience_chk CHECK (audience IN ('driver', 'rider'));

INSERT INTO public.platform_config (key, value) VALUES
  ('rider_assistant_mode', '"off"'),
  ('rider_assistant_daily_limit', '20'),
  ('rider_assistant_monthly_usd', '30')
ON CONFLICT (key) DO NOTHING;

-- Internal pieces, by app ----------------------------------------------------------------------
-- An app that nobody knows reads settings that do not exist: off, and without money.
CREATE OR REPLACE FUNCTION public._assistant_mode(p_audience text)
RETURNS text LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN p_audience IN ('driver', 'rider')
              THEN lower(btrim(COALESCE(public.get_platform_config_text(p_audience || '_assistant_mode'), 'off'))) ELSE 'off' END
$function$;
CREATE OR REPLACE FUNCTION public._assistant_mode()
RETURNS text LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00886
  SELECT public._assistant_mode('driver')
$function$;

CREATE OR REPLACE FUNCTION public._assistant_cap_micro_usd(p_audience text)
RETURNS bigint LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN p_audience IN ('driver', 'rider')
              THEN (LEAST(GREATEST(public.get_platform_config_numeric(p_audience || '_assistant_monthly_usd', 30), 0), 1000) * 1000000)::bigint ELSE 0 END
$function$;
CREATE OR REPLACE FUNCTION public._assistant_cap_micro_usd()
RETURNS bigint LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00886
  SELECT public._assistant_cap_micro_usd('driver')
$function$;

CREATE OR REPLACE FUNCTION public._assistant_daily_limit(p_audience text)
RETURNS integer LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN p_audience IN ('driver', 'rider')
              THEN LEAST(GREATEST(round(public.get_platform_config_numeric(p_audience || '_assistant_daily_limit', 20)), 0), 200)::integer ELSE 0 END
$function$;
CREATE OR REPLACE FUNCTION public._assistant_daily_limit()
RETURNS integer LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00886
  SELECT public._assistant_daily_limit('driver')
$function$;

CREATE OR REPLACE FUNCTION public._assistant_fits(p_micro_usd bigint, p_audience text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE((SELECT s.micro_usd FROM public.assistant_spend s WHERE s.month = public._assistant_month(now()) AND s.audience = p_audience), 0)
         + p_micro_usd <= public._assistant_cap_micro_usd(p_audience)
$function$;
CREATE OR REPLACE FUNCTION public._assistant_fits(p_micro_usd bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00886
  SELECT public._assistant_fits(p_micro_usd, 'driver')
$function$;

CREATE OR REPLACE FUNCTION public._assistant_open(p_audience text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT public._assistant_provider_ready() AND public._assistant_fits((SELECT p.reserve_micro_usd FROM public.assistant_provider p), p_audience)
$function$;
CREATE OR REPLACE FUNCTION public._assistant_open()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00886
  SELECT public._assistant_open('driver')
$function$;

CREATE OR REPLACE FUNCTION public._assistant_left(p_user uuid, p_audience text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN count(*) >= 3 * public._assistant_daily_limit(p_audience) THEN 0
              ELSE GREATEST(public._assistant_daily_limit(p_audience) - count(*) FILTER (WHERE t.state = 'answered'
                     OR (t.state = 'open' AND t.started_at >= now() - public._assistant_lease())), 0) END::integer
    FROM public.assistant_turns t
   WHERE t.user_id = p_user AND t.audience = p_audience AND t.started_at >= public._assistant_day_start(now())
$function$;
CREATE OR REPLACE FUNCTION public._assistant_left(p_user uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00886
  SELECT public._assistant_left(p_user, 'driver')
$function$;

-- ok, off, not_driver or not_rider. Any active account is a passenger, also the one of a driver.
CREATE OR REPLACE FUNCTION public._assistant_access(p_user uuid, p_audience text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_mode text := public._assistant_mode(p_audience);
  v_test boolean;
BEGIN
  SELECT COALESCE(u.is_test, false) INTO v_test FROM public.users u
   WHERE u.id = p_user AND u.is_active
     AND (p_audience = 'rider' OR EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.user_id = u.id));
  IF NOT FOUND THEN
    RETURN CASE WHEN p_audience = 'rider' THEN 'not_rider' ELSE 'not_driver' END;
  END IF;
  IF v_mode = 'on' OR (v_mode = 'test' AND v_test) THEN
    RETURN 'ok';
  END IF;
  RETURN 'off';
END
$function$;
CREATE OR REPLACE FUNCTION public._assistant_access(p_user uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00886
  SELECT public._assistant_access(p_user, 'driver')
$function$;

CREATE OR REPLACE FUNCTION public._assistant_cap_mail(p_month date, p_audience text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_who  text := CASE WHEN p_audience = 'rider' THEN 'pasajeros' ELSE 'choferes' END;
  v_key  text;
  v_to   text;
  v_rcpt text;
  v_html text;
BEGIN
  UPDATE public.assistant_spend SET cap_mailed_at = now() WHERE month = p_month AND audience = p_audience AND cap_mailed_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_key := public.get_service_role_key();
  v_to := public.get_platform_config_text('business_notification_email');
  IF v_key IS NULL OR v_to IS NULL OR position('@' IN v_to) = 0 THEN
    RAISE EXCEPTION 'no service role key or no recipients';
  END IF;
  v_html := '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:620px;margin:0 auto;padding:24px;color:#111">'
    || '<h2>El asistente de ' || v_who || ' llegó al tope del mes</h2><p>El asistente deja de contestar hasta el mes que viene. '
    || 'La app sigue con la Ayuda y los tickets.</p><p>Para subir el tope: panel, Ajustes, Configuración de la plataforma, '
    || '<code>' || p_audience || '_assistant_monthly_usd</code>.</p></body></html>';
  FOREACH v_rcpt IN ARRAY string_to_array(v_to, ',') LOOP
    CONTINUE WHEN position('@' IN v_rcpt) = 0;
    PERFORM public.cron_http_post('assistant-cap-alert',
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
      body    := jsonb_build_object('recipient_email', btrim(v_rcpt), 'subject', '[TriciGo] El asistente de ' || v_who || ' llegó al tope del mes',
                                    'template', v_html, 'data', '{}'::jsonb));
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  -- cap_mailed_at goes back to NULL with this block: the next refused question tries again.
  PERFORM public.log_rpc_attempt('assistant_begin_turn', NULL, NULL, 'cap_mail_failed', jsonb_build_object('error', SQLERRM));
END
$function$;
CREATE OR REPLACE FUNCTION public._assistant_cap_mail(p_month date)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00886
  SELECT public._assistant_cap_mail(p_month, 'driver')
$function$;

-- The conversation of this app that is still going, with its last twenty turns; NULL when there is none.
CREATE OR REPLACE FUNCTION public._assistant_conversation(p_user uuid, p_audience text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT jsonb_build_object('id', c.id, 'character', c.character,
      'turns', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', x.id, 'question', x.question, 'answer', x.answer, 'helped', x.helped,
                         'proposalOutcome', x.proposal_outcome, 'at', x.started_at) ORDER BY x.started_at, x.id), '[]')
                  FROM (SELECT t.* FROM public.assistant_turns t WHERE t.conversation_id = c.id AND t.state = 'answered'
                         ORDER BY t.started_at DESC, t.id LIMIT 20) x))
    FROM public.assistant_conversations c
   WHERE c.user_id = p_user AND c.audience = p_audience AND c.last_turn_at >= now() - interval '12 hours'
   ORDER BY c.last_turn_at DESC LIMIT 1
$function$;

-- What the passenger's account says ------------------------------------------------------------
-- One trip, for the assistant. `amount` goes with `charge`, the rule of rideCharge (packages/utils): the
-- state says whether it was charged, never the presence of a number. The reason, only when it is one of our codes.
CREATE OR REPLACE FUNCTION public._assistant_ride(p_ride public.rides)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT jsonb_build_object(
    'id', p_ride.id,
    'at', CASE WHEN p_ride.is_scheduled THEN COALESCE(p_ride.scheduled_at, p_ride.created_at) ELSE p_ride.created_at END,
    'scheduled', COALESCE(p_ride.is_scheduled, false),
    'vehicle', p_ride.service_type,
    'delivery', p_ride.ride_mode = 'cargo' OR p_ride.service_type = 'mensajeria',
    'forOther', NOT p_ride.requester_rides_along,
    'status', p_ride.status,
    'charge', c.charge,
    'amount', CASE c.charge WHEN 'charged' THEN p_ride.final_fare_cup + COALESCE(p_ride.tip_amount, 0)
                            WHEN 'cancellation_fee' THEN p_ride.cancellation_fee_cup
                            WHEN 'estimated' THEN GREATEST(p_ride.estimated_fare_cup - COALESCE(p_ride.discount_amount_cup, 0), 0) ELSE 0 END,
    'payment', p_ride.payment_method,
    'split', COALESCE(p_ride.is_split, false),
    'canceledBy', CASE WHEN p_ride.status <> 'canceled' OR p_ride.canceled_by IS NULL THEN NULL
                       WHEN p_ride.canceled_by = p_ride.customer_id THEN 'you'
                       WHEN p_ride.canceled_by = (SELECT dp.user_id FROM public.driver_profiles dp WHERE dp.id = p_ride.driver_id) THEN 'driver'
                       -- Somebody else of the business that sent it (00872), also if they do not work there any more.
                       WHEN EXISTS (SELECT 1 FROM public.business_holds h JOIN public.corporate_employees e ON e.corporate_account_id = h.corporate_account_id
                                     WHERE h.ride_id = p_ride.id AND e.user_id = p_ride.canceled_by) THEN 'business'
                       ELSE 'team' END,
    'reason', CASE WHEN p_ride.status <> 'canceled' THEN NULL
                   WHEN p_ride.cancellation_reason_code IS NOT NULL THEN p_ride.cancellation_reason_code
                   WHEN p_ride.cancellation_reason ~ '^[a-z0-9]+(_[a-z0-9]+)+$' THEN p_ride.cancellation_reason END)
    FROM (SELECT CASE WHEN p_ride.status = 'canceled' THEN CASE WHEN COALESCE(p_ride.cancellation_fee_cup, 0) > 0 THEN 'cancellation_fee' ELSE 'not_charged' END
                      WHEN p_ride.status IN ('completed', 'disputed') AND p_ride.final_fare_cup IS NOT NULL THEN 'charged'
                      ELSE 'estimated' END AS charge) c
$function$;

-- A trip for later is 'searching' from the moment it is booked; until the server opens its search it is
-- one of the scheduled ones (getActiveRide and getScheduledRides say the same). A shipment of a business
-- that they no longer work for is not theirs (00872): the policy of rides that says it does not run here.
CREATE OR REPLACE FUNCTION public._assistant_rides(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  WITH mine AS (
    SELECT r AS ride, r.id, r.created_at, r.scheduled_at, COALESCE(r.completed_at, r.canceled_at, r.created_at) AS ended_at,
           r.status IN ('completed', 'canceled', 'disputed') AS over,
           r.status = 'searching' AND r.is_scheduled AND r.scheduled_notified IS NOT TRUE AS waiting
      FROM public.rides r WHERE r.customer_id = p_user AND NOT public._business_requester_left(r.id))
  SELECT jsonb_build_object(
    'active', (SELECT COALESCE(jsonb_agg(public._assistant_ride(x.ride) ORDER BY x.created_at DESC, x.id), '[]')
                 FROM (SELECT * FROM mine WHERE NOT over AND NOT waiting ORDER BY created_at DESC, id LIMIT 3) x),
    'scheduled', (SELECT COALESCE(jsonb_agg(public._assistant_ride(x.ride) ORDER BY x.scheduled_at, x.id), '[]')
                    FROM (SELECT * FROM mine WHERE waiting ORDER BY scheduled_at, id LIMIT 3) x),
    'finished', (SELECT COALESCE(jsonb_agg(public._assistant_ride(x.ride) ORDER BY x.ended_at DESC, x.id), '[]')
                   FROM (SELECT * FROM mine WHERE over ORDER BY ended_at DESC, id LIMIT 5) x))
$function$;

-- The balance that the passenger app shows (customer_cash), and what moved it, named as its history does.
CREATE OR REPLACE FUNCTION public._assistant_wallet(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT jsonb_build_object(
    'balanceTriciCoin', COALESCE(max(w.balance), 0),
    'frozen', COALESCE(bool_or(w.is_frozen), false),
    'movements', (SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', m.kind, 'amountTriciCoin', m.net, 'at', m.created_at)
                                            ORDER BY m.created_at DESC, m.id DESC), '[]')
      FROM (SELECT t.id, t.created_at, x.net, public._wallet_movement_kind(t.type::text, t.reference_type, t.metadata ->> 'kind') AS kind
              FROM (SELECT e.transaction_id, sum(e.amount) AS net FROM public.ledger_entries e
                     JOIN public.wallet_accounts a ON a.id = e.account_id
                    WHERE a.user_id = p_user AND a.account_type = 'customer_cash' GROUP BY e.transaction_id HAVING sum(e.amount) <> 0) x
              JOIN public.ledger_transactions t ON t.id = x.transaction_id
             ORDER BY t.created_at DESC, t.id DESC LIMIT 10) m))
    FROM public.wallet_accounts w WHERE w.user_id = p_user AND w.account_type = 'customer_cash'
$function$;

-- The passenger --------------------------------------------------------------------------------
-- NULL without a session: the assistant says that it cannot see it.
CREATE OR REPLACE FUNCTION public.assistant_my_rides()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT CASE WHEN auth.uid() IS NOT NULL THEN public._assistant_rides(auth.uid()) END $function$;
CREATE OR REPLACE FUNCTION public.assistant_my_wallet()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT CASE WHEN auth.uid() IS NOT NULL THEN public._assistant_wallet(auth.uid()) END $function$;

-- Whether to show it and what is left today; with p_with_facts, what the screen opens with.
CREATE OR REPLACE FUNCTION public.get_my_rider_assistant(p_with_facts boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_access text := public._assistant_access(auth.uid(), 'rider');
  v_out    jsonb;
BEGIN
  IF v_access = 'ok' AND NOT public._assistant_provider_ready() THEN
    v_access := 'provider';
  END IF;
  IF v_access = 'ok' AND NOT public._assistant_open('rider') THEN
    v_access := 'month_cap';
  END IF;
  IF v_access <> 'ok' THEN
    RETURN jsonb_build_object('available', false, 'reason', v_access);
  END IF;
  v_out := jsonb_build_object('available', true, 'reason', NULL, 'limit', public._assistant_daily_limit('rider'), 'remaining', public._assistant_left(v_uid, 'rider'));
  IF NOT COALESCE(p_with_facts, false) THEN
    RETURN v_out;
  END IF;
  RETURN v_out || jsonb_build_object(
    'firstName', (SELECT NULLIF(split_part(btrim(u.full_name), ' ', 1), '') FROM public.users u WHERE u.id = v_uid),
    'conversation', public._assistant_conversation(v_uid, 'rider'));
END
$function$;

-- As 00801 left it, and only the conversation of the driver app: somebody can ask in the two.
CREATE OR REPLACE FUNCTION public.get_my_assistant(p_with_facts boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_access text := public._assistant_access(auth.uid(), 'driver');
  v_out    jsonb;
BEGIN
  IF v_access = 'ok' AND NOT public._assistant_provider_ready() THEN
    v_access := 'provider';
  END IF;
  IF v_access = 'ok' AND NOT public._assistant_open('driver') THEN
    v_access := 'month_cap';
  END IF;
  IF v_access <> 'ok' THEN
    RETURN jsonb_build_object('available', false, 'reason', v_access);
  END IF;
  v_out := jsonb_build_object('available', true, 'reason', NULL, 'limit', public._assistant_daily_limit('driver'), 'remaining', public._assistant_left(v_uid, 'driver'));
  IF NOT COALESCE(p_with_facts, false) THEN
    RETURN v_out;
  END IF;
  RETURN v_out || jsonb_build_object(
    'firstName', (SELECT NULLIF(split_part(btrim(u.full_name), ' ', 1), '') FROM public.users u WHERE u.id = v_uid),
    'approval', public._assistant_approval(v_uid), 'balance', public._assistant_balance(v_uid),
    'trips', public._assistant_trips(v_uid), 'reputation', public._assistant_reputation(v_uid),
    'conversation', public._assistant_conversation(v_uid, 'driver'));   -- 00886
END
$function$;

-- As send_assistant_ticket (00801): what the passenger confirmed in a card, once, and as who calls it, so
-- the policies and the guard of the table (00653) look at them. With the trip it is about: the guard
-- refuses the one of somebody else.
CREATE OR REPLACE FUNCTION public.send_rider_assistant_ticket(p_id uuid, p_category text, p_subject text, p_text text, p_ride_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_text text := btrim(p_text);
  v_id   uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'send_rider_assistant_ticket: no session' USING ERRCODE = '42501';
  END IF;
  IF (p_id IS NOT NULL AND char_length(v_text) BETWEEN 1 AND 2000 AND char_length(btrim(p_subject)) BETWEEN 1 AND 120
      AND p_category IN ('ride_issue', 'payment_issue', 'driver_complaint', 'account_issue', 'app_bug', 'other')) IS NOT TRUE THEN
    RAISE EXCEPTION 'send_rider_assistant_ticket: invalid arguments' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('assistant_card:' || v_uid::text, 0));
  SELECT c.row_id INTO v_id FROM public.assistant_sent_cards c WHERE c.user_id = v_uid AND c.card_id = p_id;
  IF FOUND THEN
    RETURN v_id;
  END IF;
  SELECT t.id INTO v_id FROM public.support_tickets t
   WHERE t.user_id = v_uid AND t.description = v_text AND t.ride_id IS NOT DISTINCT FROM p_ride_id
     AND t.created_at > now() - interval '10 minutes' ORDER BY t.created_at DESC, t.id LIMIT 1;
  IF NOT FOUND THEN
    INSERT INTO public.support_tickets (id, user_id, category, subject, description, ride_id)
    VALUES (p_id, v_uid, p_category, btrim(p_subject), v_text, p_ride_id) RETURNING id INTO v_id;
  END IF;
  INSERT INTO public.assistant_sent_cards (user_id, card_id, row_id) VALUES (v_uid, p_id, v_id);
  RETURN v_id;
END
$function$;

-- The Edge Function ----------------------------------------------------------------------------
-- Nothing is paid without this first, and each app pays from its own row.
CREATE OR REPLACE FUNCTION public.assistant_reserve(p_micro_usd bigint, p_audience text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_month date := public._assistant_month(now());
BEGIN
  IF p_micro_usd IS NULL OR p_micro_usd <= 0 OR p_micro_usd > 1000000 OR (p_audience IN ('driver', 'rider')) IS NOT TRUE THEN
    RAISE EXCEPTION 'assistant_reserve: invalid arguments' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.assistant_spend (month, audience) VALUES (v_month, p_audience) ON CONFLICT (month, audience) DO NOTHING;
  UPDATE public.assistant_spend SET micro_usd = micro_usd + p_micro_usd
   WHERE month = v_month AND audience = p_audience AND micro_usd + p_micro_usd <= public._assistant_cap_micro_usd(p_audience);
  RETURN FOUND;
END
$function$;
-- Without an app it is the word that opens the provider again, which is for the two: the drivers pay it
-- and, when they cannot, the passengers, if they have it on.
CREATE OR REPLACE FUNCTION public.assistant_reserve(p_micro_usd bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00886
  RETURN public.assistant_reserve(p_micro_usd, 'driver')
      OR (public._assistant_mode('rider') IN ('on', 'test') AND public.assistant_reserve(p_micro_usd, 'rider'));
END
$function$;

-- status: ok | replay | busy | closed | off | provider | not_driver | not_rider | daily_limit | month_cap
-- One question of a person at a time, whichever the app: it is one row, and one lock.
CREATE OR REPLACE FUNCTION public.assistant_begin_turn(
  p_user_id uuid, p_client_message_id uuid, p_character text, p_locale text, p_question text,
  p_conversation_id uuid, p_reserve_micro_usd bigint, p_audience text)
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
     OR p_reserve_micro_usd <= 0 OR p_reserve_micro_usd > 1000000 OR (p_audience IN ('driver', 'rider')) IS NOT TRUE THEN
    RAISE EXCEPTION 'assistant_begin_turn: invalid arguments' USING ERRCODE = '22023';
  END IF;
  -- One turn of a person begins or ends at a time.
  PERFORM pg_advisory_xact_lock(hashtextextended('assistant:' || p_user_id::text, 0));
  v_access := public._assistant_access(p_user_id, p_audience);
  IF v_access <> 'ok' THEN
    RETURN jsonb_build_object('status', v_access);
  END IF;

  -- The function died: its turn ends here, and what it reserved stays spent.
  UPDATE public.assistant_turns SET state = 'abandoned', closed_at = now(), outcome = 'lease', cost_micro_usd = reserved_micro_usd
   WHERE user_id = p_user_id AND state = 'open' AND started_at < now() - public._assistant_lease();

  SELECT * INTO v_turn FROM public.assistant_turns WHERE user_id = p_user_id AND client_message_id = p_client_message_id;
  IF FOUND THEN
    RETURN CASE
      -- The same id in the other app is a mistake of the caller, not a lost answer: what was said there stays there.
      WHEN v_turn.audience <> p_audience THEN jsonb_build_object('status', 'closed', 'closed', NOT public._assistant_open(p_audience))
      WHEN v_turn.state = 'answered' THEN jsonb_build_object('status', 'replay', 'turnId', v_turn.id, 'conversationId', v_turn.conversation_id, 'answer', v_turn.answer,
                                                  'closed', NOT public._assistant_open(p_audience))
      WHEN v_turn.state = 'open' THEN jsonb_build_object('status', 'busy')
      ELSE jsonb_build_object('status', 'closed', 'closed', NOT public._assistant_open(p_audience)) END;
  END IF;
  IF EXISTS (SELECT 1 FROM public.assistant_turns WHERE user_id = p_user_id AND state = 'open') THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;

  -- The app may have been open since before: with the provider closed, asking would only fail again.
  IF NOT public._assistant_provider_ready() THEN
    RETURN jsonb_build_object('status', 'provider');
  END IF;
  v_left := public._assistant_left(p_user_id, p_audience);
  IF v_left <= 0 THEN
    RETURN jsonb_build_object('status', 'daily_limit', 'limit', public._assistant_daily_limit(p_audience));
  END IF;
  IF NOT public.assistant_reserve(p_reserve_micro_usd, p_audience) THEN
    PERFORM public._assistant_cap_mail(public._assistant_month(now()), p_audience);
    RETURN jsonb_build_object('status', 'month_cap');
  END IF;

  -- Somebody else's conversation, or one that no longer exists, is a new one.
  SELECT c.id INTO v_conversation FROM public.assistant_conversations c
   WHERE c.user_id = p_user_id AND c.audience = p_audience AND c.character = p_character AND c.last_turn_at >= now() - interval '12 hours'
     AND (p_conversation_id IS NULL OR c.id = p_conversation_id)
   ORDER BY c.last_turn_at DESC LIMIT 1;
  IF v_conversation IS NULL THEN
    INSERT INTO public.assistant_conversations (user_id, character, locale, audience) VALUES (p_user_id, p_character, p_locale, p_audience)
    RETURNING id INTO v_conversation;
  ELSE
    UPDATE public.assistant_conversations SET last_turn_at = now(), locale = p_locale WHERE id = v_conversation;
  END IF;
  INSERT INTO public.assistant_turns (conversation_id, user_id, client_message_id, question, reserved_micro_usd, audience)
  VALUES (v_conversation, p_user_id, p_client_message_id, p_question, p_reserve_micro_usd, p_audience) RETURNING * INTO v_turn;

  -- A driver who is not approved, or is suspended, only has the screens of the registration, and gets the
  -- questions that the team marked for them. A passenger has the whole app.
  v_approved := p_audience = 'rider'
    OR COALESCE((SELECT dp.status = 'approved' FROM public.driver_profiles dp WHERE dp.user_id = p_user_id), false);
  RETURN jsonb_build_object(
    'status', 'ok', 'turnId', v_turn.id, 'conversationId', v_conversation, 'remaining', v_left - 1,
    'model', public.get_platform_config_text('driver_assistant_model'), 'approved', v_approved,
    -- What was said, without the figures that were shown: only which facts they were.
    'history', (SELECT COALESCE(jsonb_agg(jsonb_build_object('question', h.question, 'text', h.answer ->> 'text',
                         'facts', h.fact_ids, 'sameConversation', h.same) ORDER BY h.started_at, h.id), '[]')
      FROM (SELECT t.id, t.question, t.answer, t.started_at, t.conversation_id = v_conversation AS same,
                   (SELECT COALESCE(jsonb_agg(f ->> 'id'), '[]') FROM jsonb_array_elements(t.answer -> 'facts') f) AS fact_ids,
                   row_number() OVER (PARTITION BY t.conversation_id = v_conversation ORDER BY t.started_at DESC, t.id) AS n
              FROM public.assistant_turns t WHERE t.user_id = p_user_id AND t.audience = p_audience AND t.state = 'answered') h
     WHERE h.n <= CASE WHEN h.same THEN 10 ELSE 6 END),
    'faqs', (SELECT COALESCE(jsonb_agg(jsonb_build_object('topic', f.topic,
                      'alternates', f.alternates,
                      'question', CASE p_locale WHEN 'en' THEN f.question_en WHEN 'pt' THEN f.question_pt ELSE f.question_es END,
                      'answer', CASE p_locale WHEN 'en' THEN f.answer_en WHEN 'pt' THEN f.answer_pt ELSE f.answer_es END)
                      ORDER BY f.sort_order, f.topic), '[]')
      FROM public.support_faqs f WHERE f.audience = p_audience AND f.is_active AND (v_approved OR f.before_approval)));
END
$function$;
CREATE OR REPLACE FUNCTION public.assistant_begin_turn(
  p_user_id uuid, p_client_message_id uuid, p_character text, p_locale text, p_question text,
  p_conversation_id uuid, p_reserve_micro_usd bigint)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00886
  SELECT public.assistant_begin_turn(p_user_id, p_client_message_id, p_character, p_locale, p_question, p_conversation_id, p_reserve_micro_usd, 'driver')
$function$;

-- As 00801 left it. What the turn did not spend goes back to the row of its own app.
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
      'closed', public._assistant_access(v_turn.user_id, v_turn.audience) <> 'ok' OR NOT public._assistant_open(v_turn.audience));
  END IF;
  UPDATE public.assistant_spend SET micro_usd = GREATEST(micro_usd - v_turn.reserved_micro_usd + v_cost, 0)
   WHERE month = public._assistant_month(v_turn.started_at) AND audience = v_turn.audience;   -- 00886
  UPDATE public.assistant_conversations SET last_turn_at = now() WHERE id = v_turn.conversation_id;
  -- After giving back what it did not spend: what this one had set aside may be what the next one needs.
  RETURN jsonb_build_object('status', 'ok', 'closed', public._assistant_access(v_turn.user_id, v_turn.audience) <> 'ok' OR NOT public._assistant_open(v_turn.audience));
END
$function$;

-- As 00801 left it, for whichever of the two is on: they share the function, the key and the provider.
CREATE OR REPLACE FUNCTION public.check_assistant_provider()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_on       text[] := ARRAY(SELECT a FROM unnest(ARRAY['driver', 'rider']) a WHERE public._assistant_mode(a) IN ('on', 'test'));   -- 00886
  v_audience text;
  v_key      text;
  v_provider public.assistant_provider%ROWTYPE;
BEGIN
  IF cardinality(v_on) = 0 THEN
    RETURN;
  END IF;
  v_key := public.get_service_role_key();
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'check_assistant_provider: no service role key';
  END IF;
  SELECT * INTO v_provider FROM public.assistant_provider;
  FOREACH v_audience IN ARRAY v_on LOOP
    IF NOT public._assistant_fits(COALESCE(v_provider.reserve_micro_usd, 0), v_audience) THEN
      PERFORM public._assistant_cap_mail(public._assistant_month(now()), v_audience);
    END IF;
  END LOOP;
  PERFORM public.cron_http_post('assistant-provider',
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/driver-assistant',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
    body    := jsonb_build_object('model', public.get_platform_config_text('driver_assistant_model'),
                                  'ask', NOT public._assistant_provider_ready(), 'refusals', COALESCE(v_provider.refusals, 0)));
END
$function$;

-- The panel ------------------------------------------------------------------------------------
-- p_filter: all | not_helped | fallback (it said that it does not know) | failed | proposal
CREATE OR REPLACE FUNCTION public.admin_assistant_conversations_of(
  p_audience text, p_filter text DEFAULT 'all', p_search text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS TABLE (conversation_id uuid, driver_profile_id uuid, driver_name text, is_test boolean, "character" text, locale text,
               turns integer, not_helped integer, fallbacks integer, failures integer, proposals integer,
               last_question text, last_turn_at timestamptz, user_id uuid, total_count bigint)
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
           s.fallbacks, s.failures, s.proposals, s.last_question, c.last_turn_at, c.user_id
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
     WHERE s.turns > 0 AND c.audience = p_audience
       AND (btrim(COALESCE(p_search, '')) = '' OR u.full_name ILIKE v_like OR s.said)
       AND CASE COALESCE(p_filter, 'all') WHEN 'all' THEN true WHEN 'not_helped' THEN s.not_helped > 0
             WHEN 'fallback' THEN s.fallbacks > 0 WHEN 'failed' THEN s.failures > 0 WHEN 'proposal' THEN s.proposals > 0 ELSE false END
  ) q
  ORDER BY q.last_turn_at DESC, q.id
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200) OFFSET GREATEST(COALESCE(p_offset, 0), 0);
END
$function$;
CREATE OR REPLACE FUNCTION public.admin_assistant_conversations(
  p_filter text DEFAULT 'all', p_search text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS TABLE (conversation_id uuid, driver_profile_id uuid, driver_name text, is_test boolean, "character" text, locale text,
               turns integer, not_helped integer, fallbacks integer, failures integer, proposals integer,
               last_question text, last_turn_at timestamptz, total_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00886
  SELECT o.conversation_id, o.driver_profile_id, o.driver_name, o.is_test, o."character", o.locale, o.turns, o.not_helped, o.fallbacks,
         o.failures, o.proposals, o.last_question, o.last_turn_at, o.total_count
    FROM public.admin_assistant_conversations_of('driver', p_filter, p_search, p_limit, p_offset) WITH ORDINALITY o ORDER BY o.ordinality
$function$;

-- 'drivers' is how many people asked: the panel of 00801 calls it that.
CREATE OR REPLACE FUNCTION public.admin_assistant_stats(p_audience text, p_days integer DEFAULT 30)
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
   WHERE t.audience = p_audience AND t.started_at >= now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 30), 1), 90));
  RETURN v_out || jsonb_build_object(
    'mode', public._assistant_mode(p_audience), 'providerReady', public._assistant_provider_ready(),
    'model', public.get_platform_config_text('driver_assistant_model'), 'dailyLimit', public._assistant_daily_limit(p_audience),
    'capMicroUsd', public._assistant_cap_micro_usd(p_audience),
    'spentMicroUsd', COALESCE((SELECT s.micro_usd FROM public.assistant_spend s
                                WHERE s.month = public._assistant_month(now()) AND s.audience = p_audience), 0));
END
$function$;
CREATE OR REPLACE FUNCTION public.admin_assistant_stats(p_days integer DEFAULT 30)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00886
  SELECT public.admin_assistant_stats('driver', p_days)
$function$;

-- What the panel lists, by app. Without an app, the ones of the drivers.
CREATE OR REPLACE FUNCTION public.admin_support_faqs_of(p_audience text)
RETURNS TABLE (audience text, topic text, sort_order integer, is_active boolean,
               question_es text, answer_es text, question_en text, answer_en text,
               question_pt text, answer_pt text, alternates text[], before_approval boolean,
               revision integer, updated_at timestamptz, editor text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
#variable_conflict use_column
BEGIN
  IF NOT (public.is_ops_staff() OR public.is_marketing()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT f.audience, f.topic, f.sort_order, f.is_active, f.question_es, f.answer_es, f.question_en,
         f.answer_en, f.question_pt, f.answer_pt, f.alternates, f.before_approval, f.revision, f.updated_at,
         NULLIF(btrim(u.full_name), '')
    FROM public.support_faqs f
    LEFT JOIN public.users u ON u.id = f.updated_by
   WHERE f.audience = p_audience
   ORDER BY f.sort_order, f.topic;
END
$function$;
CREATE OR REPLACE FUNCTION public.admin_support_faqs()
RETURNS TABLE (audience text, topic text, sort_order integer, is_active boolean,
               question_es text, answer_es text, question_en text, answer_en text,
               question_pt text, answer_pt text, alternates text[], before_approval boolean,
               revision integer, updated_at timestamptz, editor text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00886
  SELECT o.audience, o.topic, o.sort_order, o.is_active, o.question_es, o.answer_es, o.question_en, o.answer_en, o.question_pt,
         o.answer_pt, o.alternates, o.before_approval, o.revision, o.updated_at, o.editor
    FROM public.admin_support_faqs_of('driver') WITH ORDINALITY o ORDER BY o.ordinality
$function$;

-- What Help reads in the passenger app. The app has ten questions of its own for when these cannot be read, and the
-- policy of the table hides the withdrawn ones: with a plain read, "they were never there" and "the team withdrew
-- them all" are the same empty list, and the app brought back what the team had withdrawn. Here NULL is the first
-- and [] the second. Only what is published leaves. The driver app has none of its own, and reads the table as before.
CREATE OR REPLACE FUNCTION public.get_rider_support_faqs(p_locale text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN count(*) > 0 THEN COALESCE(jsonb_agg(jsonb_build_object('topic', f.topic,
           'question', CASE p_locale WHEN 'en' THEN f.question_en WHEN 'pt' THEN f.question_pt ELSE f.question_es END,
           'answer', CASE p_locale WHEN 'en' THEN f.answer_en WHEN 'pt' THEN f.answer_pt ELSE f.answer_es END)
           ORDER BY f.sort_order, f.topic) FILTER (WHERE f.is_active), '[]') END
    FROM public.support_faqs f WHERE f.audience = 'rider'
$function$;

-- The only writer of the questions takes the ones of the passengers too: one word of its body changes.
DO $save$
DECLARE
  c_old CONSTANT text := $q$p_audience IS DISTINCT FROM 'driver' OR$q$;
  c_new CONSTANT text := $q$(p_audience IN ('driver', 'rider')) IS NOT TRUE OR$q$;
  v_def text := pg_get_functiondef('public.admin_save_support_faq(text,text,integer,jsonb)'::regprocedure);
BEGIN
  IF position(c_new IN v_def) = 0 THEN
    IF (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old) <> 1 THEN
      RAISE EXCEPTION '00886: admin_save_support_faq does not say once which audiences it takes';
    END IF;
    EXECUTE replace(v_def, c_old, c_new || ' -- 00886' || chr(10) || '    ');
  END IF;
END
$save$;

-- The ten questions of Help in the passenger app. As in 00800: approving this migration approves the
-- texts, and running it again never overwrites an edit. Six are not the words that the app brings: the
-- payment, the lost item, the support and the safety said a phone or "this screen", and here they are also
-- read by the assistant, or promised a card that does not work from Cuba; the request and the promo code
-- now name the steps and the buttons.
INSERT INTO public.support_faqs
  (audience, topic, sort_order, is_active, question_es, answer_es, question_en, answer_en, question_pt, answer_pt, alternates, before_approval)
VALUES
  ('rider', 'request', 10, true,
   '¿Cómo solicito un viaje?',
   'Abre la app, escribe tu destino, comprueba dónde te recogen, elige el vehículo y revisa el precio. Toca Solicitar viaje y espera a que un conductor lo acepte.',
   'How do I request a ride?',
   'Open the app, enter your destination, check where you will be picked up, choose the vehicle and review the price. Tap Request ride and wait for a driver to accept it.',
   'Como solicito uma viagem?',
   'Abra o app, escreva o destino, confira o local de embarque, escolha o veículo e veja o preço. Toque em Solicitar viagem e aguarde um motorista aceitar.',
   ARRAY['Pedir un triciclo, una moto o un auto', 'Quiero ir a un lugar'], false),
  ('rider', 'pricing', 20, true,
   '¿Cómo funciona el precio?',
   'Antes de confirmar se muestra el precio estimado en CUP. El precio depende del vehículo, la distancia, la duración prevista y la hora del día en Cuba: hay un precio para cada franja horaria. El precio puede subir por las paradas, según cuánto te desvíen, y por el mal tiempo. En Auto y Confort hay una tarifa mínima para entrar o salir del aeropuerto José Martí. Buscar conductores más lejos no sube el precio. En la recogida la espera tiene unos minutos gratis; después se cobra cada minuto completo, hasta un máximo. El recibo dice cada una de estas partes.',
   'How does pricing work?',
   'The estimated price in CUP is shown before you confirm. The price depends on the vehicle, the distance, the expected duration and the time of day in Cuba: each time band has its own price. Stops can raise the price, depending on how far they take you out of the way, and so can bad weather. Car and Comfort rides to or from José Martí airport have a minimum fare. Searching farther away for drivers does not raise the price. Waiting at the pickup has a few free minutes; after that, each full minute is charged, up to a limit. The receipt shows each of these parts.',
   'Como funciona o preço?',
   'Antes de confirmar, aparece o preço estimado em CUP. O preço depende do veículo, da distância, da duração prevista e da hora do dia em Cuba: cada faixa de horário tem o seu preço. O preço pode subir com as paradas, conforme o desvio, e com o mau tempo. Em Carro e Confort há uma tarifa mínima para chegar ao aeroporto José Martí ou sair dele. Buscar motoristas mais longe não aumenta o preço. No embarque, a espera tem alguns minutos grátis; depois, cada minuto completo é cobrado, até um limite. O recibo mostra cada uma dessas partes.',
   ARRAY['Por qué me cobraron más', 'Precio de madrugada o con lluvia', 'Cuánto cobran la espera'], false),
  ('rider', 'cancel', 30, true,
   '¿Cómo cancelo un viaje?',
   'Puedes cancelar desde la pantalla del viaje. Mientras se busca conductor, y en los primeros minutos después de que acepta, cancelar no baja tu calificación. Después, la primera cancelación de cada 24 horas tampoco; las siguientes sí. Antes de confirmar, la app te dice si esta vez cuenta.',
   'How do I cancel a ride?',
   'You can cancel from the ride screen. While we look for a driver, and during the first minutes after one accepts, cancelling doesn''t lower your rating. After that, the first cancellation in any 24 hours doesn''t either; later ones do. Before you confirm, the app tells you whether this one counts.',
   'Como cancelo uma viagem?',
   'Você pode cancelar pela tela da viagem. Enquanto procuramos um motorista, e nos primeiros minutos depois que ele aceita, cancelar não baixa sua avaliação. Depois disso, o primeiro cancelamento a cada 24 horas também não; os seguintes sim. Antes de confirmar, o app avisa se este conta.',
   ARRAY['Me cobran por cancelar', 'Cancelar baja mis estrellas'], false),
  ('rider', 'payment', 40, true,
   '¿Cómo funcionan los pagos y TriciCoin?',
   'Puedes pagar en efectivo o con TriciCoin, el saldo prepago para tus viajes. Desde Cuba no se puede recargar con tarjeta: un familiar en el exterior puede recargarte en tricigo.com/recargar con tu número de teléfono. Si estás fuera de Cuba, abre TriciCoin y toca Recargar.',
   'How do payments and TriciCoin work?',
   'You can pay in cash or with TriciCoin, your prepaid balance for rides. You cannot top it up by card from Cuba: a relative abroad can top you up at tricigo.com/recargar with your phone number. If you are outside Cuba, open TriciCoin and tap Top up.',
   'Como funcionam os pagamentos e o TriciCoin?',
   'Você pode pagar em dinheiro ou com TriciCoin, seu saldo pré-pago para viagens. De Cuba não é possível recarregar com cartão: um familiar no exterior pode recarregar para você em tricigo.com/recargar com o seu número de telefone. Se você está fora de Cuba, abra TriciCoin e toque em Recarregar.',
   ARRAY['Recargar el saldo', 'Pagar con tarjeta', 'Se puede pagar en efectivo'], false),
  ('rider', 'late_driver', 50, true,
   'El conductor no llegó, ¿qué hago?',
   'Escríbele o llámalo desde la pantalla del viaje. Si no contesta o tarda demasiado, puedes cancelar y pedir otro: antes de confirmar, la app te dice si esa cancelación cuenta para tu calificación. Si algo salió mal, cuéntanos desde Perfil > Ayuda.',
   'The driver didn''t arrive, what do I do?',
   'Message or call them from the ride screen. If they do not answer or take too long, you can cancel and request another ride: before you confirm, the app tells you whether that cancellation counts toward your rating. If something went wrong, tell us from Profile > Help.',
   'O motorista não chegou, o que faço?',
   'Mande uma mensagem ou ligue para ele pela tela da viagem. Se ele não responder ou demorar demais, você pode cancelar e pedir outra viagem: antes de confirmar, o app avisa se esse cancelamento conta para sua avaliação. Se algo deu errado, conte para nós em Perfil > Ajuda.',
   ARRAY['El chofer no aparece', 'El conductor se demora'], false),
  ('rider', 'lost_item', 60, true,
   'Perdí un objeto durante el viaje',
   'Abre Mis viajes, entra en el viaje terminado y toca Objeto perdido. Describe el objeto y dónde crees que lo dejaste. En ese mismo viaje verás la respuesta. Si no aparece la opción, crea un ticket en Perfil > Ayuda.',
   'I lost an item during my ride',
   'Open My rides, go into the finished ride and tap Lost item. Describe the item and where you think you left it. You will see the answer in that same ride. If the option is not there, create a ticket in Profile > Help.',
   'Perdi um objeto durante a viagem',
   'Abra Minhas viagens, entre na viagem concluída e toque em Objeto perdido. Descreva o objeto e onde acha que o deixou. A resposta aparece nessa mesma viagem. Se a opção não aparecer, crie um ticket em Perfil > Ajuda.',
   ARRAY['Se me quedó algo en el triciclo', 'Olvidé el teléfono'], false),
  ('rider', 'support', 70, true,
   '¿Cómo contacto a soporte?',
   'En Perfil > Ayuda puedes crear un ticket o escribir por WhatsApp. También puedes escribir a soporte@tricigo.com. La respuesta de un ticket aparece en Ayuda, en Mis tickets.',
   'How do I contact support?',
   'In Profile > Help you can create a ticket or write on WhatsApp. You can also email soporte@tricigo.com. The answer to a ticket shows up in Help, under My tickets.',
   'Como entro em contato com o suporte?',
   'Em Perfil > Ajuda você pode criar um ticket ou escrever pelo WhatsApp. Também pode escrever para soporte@tricigo.com. A resposta de um ticket aparece em Ajuda, em Meus tickets.',
   ARRAY['Hablar con una persona', 'Teléfono o WhatsApp de soporte'], false),
  ('rider', 'safety', 80, true,
   '¿Cómo reporto un problema de seguridad?',
   'Si hay peligro, llama a la policía al 106. Durante un viaje, toca Seguridad o el botón SOS en la pantalla del viaje. Si el viaje ya terminó, crea un ticket en Perfil > Ayuda y cuéntanos qué pasó.',
   'How do I report a safety issue?',
   'If you are in danger, call the police on 106. During a ride, tap Safety or the SOS button on the ride screen. If the ride is over, create a ticket in Profile > Help and tell us what happened.',
   'Como reporto um problema de segurança?',
   'Se houver perigo, ligue para a polícia no 106. Durante uma viagem, toque em Segurança ou no botão SOS na tela da viagem. Se a viagem já terminou, crie um ticket em Perfil > Ajuda e conte o que aconteceu.',
   ARRAY['Me sentí inseguro en el viaje'], false),
  ('rider', 'promo', 90, true,
   '¿Cómo agrego un código promocional?',
   'Elige el recorrido y el vehículo, toca Código promocional, escribe el código y toca Aplicar. Comprueba el descuento en el precio antes de pedir el viaje. Cada código se usa una vez por teléfono.',
   'How do I add a promo code?',
   'Choose the route and the vehicle, tap Promo code, enter the code and tap Apply. Check the discount in the price before you request the ride. Each code can be used once per phone number.',
   'Como adiciono um código promocional?',
   'Escolha o trajeto e o veículo, toque em Código promocional, digite o código e toque em Aplicar. Confira o desconto no preço antes de pedir a viagem. Cada código vale uma vez por telefone.',
   ARRAY['Cupón o descuento que no funciona'], false),
  ('rider', 'language', 100, true,
   '¿Cómo cambio el idioma de la app?',
   'Ve a Perfil > Configuración y toca Idioma de la app.',
   'How do I change the app language?',
   'Go to Profile > Settings and tap App language.',
   'Como mudo o idioma do app?',
   'Vá para Perfil > Configurações e toque em Idioma do app.',
   ARRAY['Poner la app en inglés'], false)
ON CONFLICT (audience, topic) DO NOTHING;

-- Who can call what ----------------------------------------------------------------------------
DO $grants$
DECLARE
  f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
      AND (p.proname ~ '^_assistant_' OR p.proname IN ('get_my_assistant', 'get_my_rider_assistant', 'assistant_my_rides', 'assistant_my_wallet',
        'send_rider_assistant_ticket', 'assistant_reserve', 'assistant_begin_turn', 'assistant_finish_turn', 'check_assistant_provider',
        'admin_assistant_conversations', 'admin_assistant_conversations_of', 'admin_assistant_stats', 'admin_support_faqs', 'admin_support_faqs_of', 'get_rider_support_faqs')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.proname NOT LIKE '\_%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
    END IF;
    IF f.proname ~ '^(get_my_|get_rider_|assistant_my_|send_rider_|admin_)' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    END IF;
  END LOOP;
END
$grants$;

-- Checks ---------------------------------------------------------------------------------------
DO $check$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v_bad FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.proname ~ '^_?(get_my_assistant|get_my_rider_assistant|get_rider_support_faqs|assistant_|send_assistant_|send_rider_assistant_|admin_assistant_|admin_support_faqs|request_driver_review|rate_assistant|prune_assistant|check_assistant)'
     AND (has_function_privilege('anon', p.oid, 'EXECUTE')
          OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
             <> (p.proname ~ '^(get_my_|get_rider_|assistant_my_|send_assistant_|send_rider_|request_driver_review|rate_assistant_turn|admin_)'));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00886: wrong EXECUTE on %', v_bad;
  END IF;
  -- Every function a client can call takes the account from the session.
  SELECT string_agg(p.proname, ', ') INTO v_bad FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname ~ '^(get_my_rider_assistant|assistant_my_|send_rider_)'
     AND (p.prosrc !~ 'auth\.uid\(\)' OR pg_get_function_identity_arguments(p.oid) ~* 'user');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00886: % does not take the account from the session', v_bad;
  END IF;
  -- What the assistant reads of a trip: neither a place nor a person.
  IF (SELECT p.prosrc FROM pg_proc p WHERE p.oid = 'public._assistant_ride(public.rides)'::regprocedure) ~* 'address|location|_lat|_lng|full_name|phone|notes|share_token' THEN
    RAISE EXCEPTION '00886: _assistant_ride reads a place or a person';
  END IF;
  IF (SELECT count(*) FROM public.support_faqs WHERE audience = 'rider') < 10 THEN
    RAISE EXCEPTION '00886: the ten questions of the passengers are not there';
  END IF;
END
$check$;
