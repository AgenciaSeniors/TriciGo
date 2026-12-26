-- ============================================================
-- 00844 (TG-446, slice S11 of TG-5) — what the recipient of a business shipment gets and sees
--
-- WHY
--   A shipment of the pilot would tell its recipient what a personal delivery tells
--   (docs/superpowers/specs/2026-12-23-tg5-plan-review.md, P2-8): one SMS with the tracking link and
--   the delivery code together, and the first name of the employee who asked for it. Its page gives
--   out that name too. And a link the shop had revoked is alive again when the next driver accepts.
--
-- WHAT, only for a shipment of the pilot
--   1. The name of the shop is one that TriciGo staff wrote (admin_set_business_message_name), kept in
--      business_pilot_accounts. corporate_accounts.name is not used: an admin of the company can
--      change it at any time, and no text typed by a user goes into an SMS to a third party. Without a
--      name the messages say "Un negocio".
--   2. Two SMS when a driver accepts, one with the link and one with the code. The trigger takes
--      rides.delivery_recipient_notified_at first, which is what notify_delivery_recipient_on_accept
--      looks at before sending the usual one, so that function is not touched (00819 patches it).
--      A shipment of a test account texts nobody, as in 00718. If it cannot tell whether a delivery that
--      a company pays for is a shipment, the usual SMS does not go either: these two do, without a name.
--   3. The public page gets the name of the shop (get_delivery_business_by_token) and no longer the
--      name of the employee (get_public_delivery_by_token).
--   4. The link of a shipment changes only through _business_link_revoke, _business_link_renew and
--      _business_link_send. Completing the ride keeps it (00831), and a revoked one does not come back
--      with the next driver nor at the end. A direct write of the app is refused. And a link that stopped
--      working is kept in retired_share_tokens, so no other ride can ever answer at it: the recipient
--      still has the SMS.
--
--   A ride is a shipment of the pilot when it has a row in business_holds (00847), never because the
--   company is in the pilot: that can change while the parcel is on the way. While no company is in the
--   pilot there are none, so applying this changes nothing for anybody.
--   The triggers look first at whether a company pays for the ride: the rest never reach them, but for
--   one search by key of a new link among the retired ones.
--
--   Nothing calls the three functions of the link yet. Who may revoke, renew or send again is slice S9.
--
-- Needs 00840. get_public_delivery_by_token is patched in place, md5-guarded: a later redefinition of
-- it has to keep the "00844" line, or the page names the employee again without any error.
-- Rehearsal: supabase/tests/00844/run.sh.
-- ============================================================

-- Half of production's deadlock_timeout (1 s): if this migration and the app wait for each other, the
-- migration is the one that gives up, whole. On 55P03 or 40P01, run it again.
SET lock_timeout = '500ms';

-- 1. The name of the shop. ---------------------------------------------------------------
-- Letters, digits, spaces, & ' and - only, and five digits at most: nothing that a phone turns into a link
-- or a number to call. Nor the name of TriciGo, which signs the message. With up to 30 characters the
-- message with the link never takes more than two parts, and with up to 21 the one with the code takes one.
ALTER TABLE public.business_pilot_accounts ADD COLUMN IF NOT EXISTS message_name text;
DO $name$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.business_pilot_accounts'::regclass
                   AND conname = 'business_pilot_accounts_message_name_check') THEN
    ALTER TABLE public.business_pilot_accounts ADD CONSTRAINT business_pilot_accounts_message_name_check
      CHECK (message_name ~ '^[0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ][0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ &''-]{0,28}[0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ]$'
             AND length(regexp_replace(message_name, '[^0-9]', '', 'g')) <= 5 AND message_name !~* 'tricigo');
  END IF;
END
$name$;
COMMENT ON COLUMN public.business_pilot_accounts.message_name IS
  '00844: how the recipient of a shipment reads the name of the shop, in the SMS and on the page. Written only by admin_set_business_message_name().';

CREATE OR REPLACE FUNCTION public.admin_set_business_message_name(p_account_id uuid, p_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_name text := NULLIF(btrim(regexp_replace(COALESCE(p_name, ''), '\s+', ' ', 'g')), '');
  v_was  text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Solo un administrador de TriciGo puede escribir el nombre del negocio para los mensajes.',
      DETAIL = 'not_admin';
  END IF;
  IF public.corp_is_creator(p_account_id) OR EXISTS (SELECT 1 FROM public.corporate_employees ce
       WHERE ce.corporate_account_id = p_account_id AND ce.user_id = v_uid AND ce.is_active) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No puedes cambiar una empresa a la que perteneces.', DETAIL = 'self_action';
  END IF;
  SELECT b.message_name INTO v_was FROM public.business_pilot_accounts b
   WHERE b.corporate_account_id = p_account_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Suma primero la empresa al piloto de negocios.', DETAIL = 'business_not_in_pilot';
  END IF;
  IF v_was IS NOT DISTINCT FROM v_name THEN
    RETURN jsonb_build_object('name', v_name, 'changed', false);
  END IF;
  BEGIN
    UPDATE public.business_pilot_accounts SET message_name = v_name WHERE corporate_account_id = p_account_id;
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El nombre lleva de 2 a 30 letras y hasta 5 números, sin la palabra TriciGo. También acepta espacios, guion, apóstrofo y &.',
      DETAIL = 'message_name_invalid';
  END;
  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values)
  VALUES (v_uid, 'business_message_name', 'corporate_account', p_account_id::text,
          jsonb_build_object('message_name', v_was), jsonb_build_object('message_name', v_name));
  RETURN jsonb_build_object('name', v_name, 'changed', true);
END;
$function$;

-- 2. Which rides are shipments of the pilot. ---------------------------------------------
-- The company of the shipment, or NULL. For the functions of the server.
CREATE OR REPLACE FUNCTION public._business_shipment_account(p_ride_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF to_regclass('public.business_holds') IS NULL THEN  -- before 00847 there are no shipments
    RETURN NULL;
  END IF;
  RETURN (SELECT h.corporate_account_id FROM public.business_holds h WHERE h.ride_id = p_ride_id);
END;
$function$;

-- For a signed-in person: true only about a ride of their own (or for a platform admin).
CREATE OR REPLACE FUNCTION public.is_business_shipment(p_ride_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public._business_shipment_account(p_ride_id) IS NOT NULL
    AND (public.is_admin()
         OR EXISTS (SELECT 1 FROM public.rides r LEFT JOIN public.driver_profiles dp ON dp.id = r.driver_id
                    WHERE r.id = p_ride_id AND (r.customer_id = auth.uid() OR dp.user_id = auth.uid())));
END;
$function$;

-- 3. The messages. -----------------------------------------------------------------------
-- p_what: link or code. p_a_day: how many of these a day, or NULL for no limit; it counts messages that go
-- out, not tries. Returns sent, or why not: test_sender, no_phone, no_link, no_code, too_many. Raises if
-- the SMS could not be queued. No name of a person, and never the link and the code together.
CREATE OR REPLACE FUNCTION public._business_recipient_sms(p_ride_id uuid, p_what text, p_a_day integer DEFAULT NULL)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_name  text;
  v_token text;
  v_phone text;
  v_code  text;
  v_test  boolean;
  v_body  text;
  v_key   text;
BEGIN
  SELECT r.share_token, dd.recipient_phone, dd.delivery_otp, u.is_test
    INTO v_token, v_phone, v_code, v_test
    FROM public.rides r
    LEFT JOIN public.users u ON u.id = r.customer_id
    LEFT JOIN public.delivery_details dd ON dd.ride_id = r.id
   WHERE r.id = p_ride_id
   LIMIT 1;
  BEGIN
    SELECT b.message_name INTO v_name FROM public.business_pilot_accounts b
     WHERE b.corporate_account_id = public._business_shipment_account(p_ride_id);
  EXCEPTION WHEN OTHERS THEN  -- the message goes without the name
    v_name := NULL;
  END;
  IF COALESCE(v_test, true) THEN  -- 00718: the tester types the number, and it can be anyone's
    RETURN 'test_sender';
  ELSIF COALESCE(v_phone, '') = '' THEN
    RETURN 'no_phone';
  ELSIF p_what = 'link' THEN
    IF v_token IS NULL OR v_token !~ '^[0-9a-f]{24}$' THEN
      RETURN 'no_link';
    END IF;
    v_body := 'TriciGo: ' || COALESCE(v_name, 'Un negocio') || ' te envía un paquete. Síguelo: https://tricigo.com/track/share/' || v_token;
  ELSIF p_what = 'code' THEN
    IF v_code IS NULL OR v_code !~ '^[0-9]{4,8}$' THEN
      RETURN 'no_code';
    END IF;
    v_body := 'TriciGo: Código para recibir tu paquete' || COALESCE(' de ' || v_name, '') || ': ' || v_code;
  ELSE
    RAISE EXCEPTION '_business_recipient_sms: unknown message %', p_what;
  END IF;
  IF p_a_day IS NOT NULL
     AND NOT (SELECT l.allowed FROM public.check_rate_limit('business-link-sms:' || p_ride_id, p_a_day, 86400) l) THEN
    RETURN 'too_many';
  END IF;

  v_key := public.get_service_role_key();
  IF COALESCE(v_key, '') = '' THEN
    RAISE EXCEPTION '_business_recipient_sms: no service key';
  END IF;
  IF public.cron_http_post('business-recipient-sms',
       url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-sms',
       headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
       body := jsonb_build_object('phone', v_phone, 'body', v_body, 'ride_id', p_ride_id::text,
                                  'event_type', 'business_recipient_' || p_what)) IS NULL THEN
    RAISE EXCEPTION '_business_recipient_sms: the SMS was not queued';
  END IF;
  RETURN 'sent';
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_business_recipient_on_accept()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_what   text;
  v_result text;
BEGIN
  BEGIN
    IF public._business_shipment_account(NEW.id) IS NULL THEN
      RETURN NEW;  -- an ordinary delivery: notify_delivery_recipient_on_accept, right after this
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- It may be a shipment, and the usual message names the employee and carries the link and the code
    -- together. The two below go instead, now and without a name: a company pays for this ride, so
    -- "Un negocio" is true of either. _business_link_send sends the link again, with the name.
    PERFORM public.log_rpc_attempt('business_recipient_sms', NEW.customer_id, NEW.id, 'lookup_failed',
      jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
  END;
  -- Once per shipment. It also keeps the ordinary message from going out.
  UPDATE public.rides SET delivery_recipient_notified_at = now()
   WHERE id = NEW.id AND delivery_recipient_notified_at IS NULL;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  FOREACH v_what IN ARRAY ARRAY['link', 'code'] LOOP
    BEGIN
      v_result := public._business_recipient_sms(NEW.id, v_what);
    EXCEPTION WHEN OTHERS THEN
      v_result := 'failed';
      PERFORM public.log_rpc_attempt('business_recipient_sms', NEW.customer_id, NEW.id, v_result,
        jsonb_build_object('what', v_what, 'sqlstate', SQLSTATE, 'error', SQLERRM));
      CONTINUE;
    END;
    IF v_result <> 'sent' THEN
      PERFORM public.log_rpc_attempt('business_recipient_sms', NEW.customer_id, NEW.id, v_result,
        jsonb_build_object('what', v_what));
    END IF;
  END LOOP;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- A notice never stops a driver from accepting. Only the claim can get here, and the usual message starts
  -- with the same one: it does not go either.
  PERFORM public.log_rpc_attempt('business_recipient_sms', NEW.customer_id, NEW.id, 'claim_failed',
    jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
  RETURN NEW;
END;
$function$;

-- Its name sorts before trg_notify_delivery_recipient: triggers of the same kind fire in that order.
CREATE OR REPLACE TRIGGER trg_business_recipient_on_accept
  AFTER UPDATE OF status ON public.rides FOR EACH ROW
  WHEN (OLD.status = 'searching' AND NEW.status = 'accepted' AND NEW.ride_mode = 'cargo' AND NEW.corporate_account_id IS NOT NULL)
  EXECUTE FUNCTION public.notify_business_recipient_on_accept();

-- 4. The link. ---------------------------------------------------------------------------
-- The links of shipments that stopped working. A lock table: nothing for anon or authenticated.
CREATE TABLE IF NOT EXISTS public.retired_share_tokens (
  token      text PRIMARY KEY,
  retired_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.retired_share_tokens IS
  '00844: tracking links of business shipments that no longer open. No ride may use one again. Written only by tg_rides_business_link().';
ALTER TABLE public.retired_share_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.retired_share_tokens FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.retired_share_tokens TO service_role;

-- SECURITY INVOKER on purpose: current_user is anon or authenticated only for a write that comes straight
-- from the API (00634). The functions of the server write as their owner.
CREATE OR REPLACE FUNCTION public.tg_rides_business_link()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_shipment boolean;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF public.is_business_shipment(NEW.id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'El enlace de este envío lo maneja el negocio.', DETAIL = 'business_link_locked';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.share_token IS NOT DISTINCT FROM OLD.share_token THEN  -- only its date changes
    RETURN NEW;
  END IF;
  BEGIN
    v_shipment := public._business_shipment_account(NEW.id) IS NOT NULL;
  EXCEPTION WHEN OTHERS THEN
    -- This runs inside the accept of every ride a company pays for: a table of the pilot that cannot be read
    -- never stops it. Taken as a shipment, so that no revoked link comes back; an ordinary delivery would
    -- only keep the link it has.
    RAISE WARNING '[business_link] ride %: % %', NEW.id, SQLSTATE, SQLERRM;
    v_shipment := true;
  END;
  IF NOT v_shipment THEN
    RETURN NEW;
  END IF;
  IF NEW.share_token IS NULL THEN  -- revoked, or the ride is anonymized
    PERFORM pg_advisory_xact_lock(hashtextextended('share_token:' || OLD.share_token, 0));  -- tg_rides_retired_token
    INSERT INTO public.retired_share_tokens (token) VALUES (OLD.share_token) ON CONFLICT DO NOTHING;
    RETURN NEW;
  END IF;
  IF COALESCE(current_setting('app.business_link', true), '') = NEW.id::text THEN
    RETURN NEW;
  END IF;
  -- The first driver creates it (generate_share_token_on_accept). After that nobody else does: not the
  -- next driver, if it was revoked, nor any other function of the server.
  IF OLD.share_token IS NULL AND OLD.status = 'searching' AND NEW.status = 'accepted'
     AND OLD.delivery_recipient_notified_at IS NULL THEN
    RETURN NEW;
  END IF;
  NEW.share_token := OLD.share_token;
  IF NEW.share_token IS NULL THEN
    NEW.share_token_expires_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;

-- Its name sorts after trg_share_token_on_accept and trg_set_share_token_expiry, which write these columns.
CREATE OR REPLACE TRIGGER trg_share_token_rule
  BEFORE UPDATE ON public.rides FOR EACH ROW
  WHEN ((OLD.corporate_account_id IS NOT NULL OR NEW.corporate_account_id IS NOT NULL)
        AND (NEW.share_token IS DISTINCT FROM OLD.share_token
             OR NEW.share_token_expires_at IS DISTINCT FROM OLD.share_token_expires_at))
  EXECUTE FUNCTION public.tg_rides_business_link();

-- Any ride: a retired link is never used again. Whoever retires a link and whoever takes it go one after the
-- other, by the link and not by the ride: each locks it before looking at, or writing, retired_share_tokens.
-- The unique index is not enough: the ride that takes the link waits there for the one that lets it go, but
-- it has already looked. Each has its own ride locked first, and with the link in hand it waits for nobody, so
-- they cannot block each other. anonymize_old_rides goes on to more rides, of two years ago: whoever took a
-- link of those already waited for it at the index. Only a write that brings another link locks: not the
-- accept, whose link is a new random one, nor the charge, which leaves the one it has.
CREATE OR REPLACE FUNCTION public.tg_rides_retired_token()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.share_token IS NOT DISTINCT FROM OLD.share_token THEN
      RETURN NEW;
    END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('share_token:' || NEW.share_token, 0));
  IF EXISTS (SELECT 1 FROM public.retired_share_tokens t WHERE t.token = NEW.share_token) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese enlace ya no se puede usar. Vuelve a compartir el viaje.', DETAIL = 'share_token_retired';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE TRIGGER trg_share_token_retired
  BEFORE INSERT OR UPDATE OF share_token ON public.rides FOR EACH ROW
  WHEN (NEW.share_token IS NOT NULL)
  EXECUTE FUNCTION public.tg_rides_retired_token();

-- For the functions of S9, which decide who may ask. All of them lock the ride first.
-- revoked, no_link or not_a_business_shipment.
CREATE OR REPLACE FUNCTION public._business_link_revoke(p_ride_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_token text;
BEGIN
  SELECT r.share_token INTO v_token FROM public.rides r WHERE r.id = p_ride_id FOR NO KEY UPDATE;
  IF public._business_shipment_account(p_ride_id) IS NULL THEN
    RETURN 'not_a_business_shipment';
  ELSIF v_token IS NULL THEN
    RETURN 'no_link';
  END IF;
  UPDATE public.rides SET share_token = NULL, share_token_expires_at = NULL WHERE id = p_ride_id;
  RETURN 'revoked';
END;
$function$;

-- A new link after revoking the last one, while the parcel is on the way. It texts nobody.
-- renewed, has_link, not_on_the_way or not_a_business_shipment.
CREATE OR REPLACE FUNCTION public._business_link_renew(p_ride_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ride public.rides;
BEGIN
  SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR NO KEY UPDATE;
  IF public._business_shipment_account(p_ride_id) IS NULL THEN
    RETURN 'not_a_business_shipment';
  ELSIF v_ride.status NOT IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination') THEN
    RETURN 'not_on_the_way';
  ELSIF v_ride.share_token IS NOT NULL THEN
    RETURN 'has_link';
  END IF;
  PERFORM set_config('app.business_link', p_ride_id::text, true);
  UPDATE public.rides SET share_token = encode(extensions.gen_random_bytes(12), 'hex'), share_token_expires_at = NULL
   WHERE id = p_ride_id;
  PERFORM set_config('app.business_link', '', true);
  RETURN 'renewed';
END;
$function$;

-- Texts the current link to the recipient again: three times a day per shipment.
-- not_on_the_way, not_a_business_shipment, or what _business_recipient_sms says.
CREATE OR REPLACE FUNCTION public._business_link_send(p_ride_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ride public.rides;
BEGIN
  SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR NO KEY UPDATE;
  IF public._business_shipment_account(p_ride_id) IS NULL THEN
    RETURN 'not_a_business_shipment';
  ELSIF v_ride.status NOT IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination') THEN
    RETURN 'not_on_the_way';
  END IF;
  RETURN public._business_recipient_sms(p_ride_id, 'link', 3);
END;
$function$;

-- 5. The public page. --------------------------------------------------------------------
-- One row if the link is of a shipment of a business, with the name of the shop or NULL if staff wrote none.
CREATE OR REPLACE FUNCTION public.get_delivery_business_by_token(p_token text)
 RETURNS TABLE(business_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT b.message_name
    FROM public.rides r
    JOIN public.business_pilot_accounts b ON b.corporate_account_id = public._business_shipment_account(r.id)
   WHERE r.share_token = p_token AND r.ride_mode = 'cargo' AND r.corporate_account_id IS NOT NULL
     AND (r.share_token_expires_at IS NULL OR r.share_token_expires_at > now())
   LIMIT 1;
$function$;

DO $patch$
DECLARE
  c_live CONSTANT text := 'e0a033e63ce115de493fd850031fcaab';  -- the body 00713 leaves
  c_new  CONSTANT text := 'fe174774b330718c6807e99eb6d17c40';
  c_at   CONSTANT text := $a$    split_part(COALESCE(uc.full_name, ''), ' ', 1),
$a$;
  c_to   CONSTANT text := $b$    -- 00844: the recipient of a business shipment reads the name of the shop, never the employee's.
    CASE WHEN r.corporate_account_id IS NULL OR public._business_shipment_account(r.id) IS NULL
         THEN split_part(COALESCE(uc.full_name, ''), ' ', 1) END,
$b$;
  c_fn   CONSTANT regprocedure := 'public.get_public_delivery_by_token(text)'::regprocedure;
  v_at   text := replace(c_at, chr(13), '');
  v_md5  text;
  v_def  text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = c_fn;
  IF v_md5 = c_new THEN
    RAISE NOTICE '00844: get_public_delivery_by_token already patched';
  ELSIF v_md5 = c_live THEN
    v_def := pg_get_functiondef(c_fn);
    IF (length(v_def) - length(replace(v_def, v_at, ''))) / length(v_at) <> 1 THEN
      RAISE EXCEPTION '00844: the patched line is not exactly once in the live body';
    END IF;
    EXECUTE replace(v_def, v_at, replace(c_to, chr(13), ''));
  ELSE
    RAISE EXCEPTION '00844: get_public_delivery_by_token has an unknown body (md5 %): re-read it from prod and redo the patch', v_md5;
  END IF;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = c_fn;
  IF v_md5 <> c_new THEN
    RAISE EXCEPTION '00844: the patched body has md5 %, expected %', v_md5, c_new;
  END IF;
END
$patch$;

-- Who may call what. ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.admin_set_business_message_name(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_business_shipment(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._business_shipment_account(uuid), public._business_recipient_sms(uuid, text, integer),
  public._business_link_revoke(uuid), public._business_link_renew(uuid), public._business_link_send(uuid),
  public.notify_business_recipient_on_accept(), public.tg_rides_business_link(), public.tg_rides_retired_token() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_business_message_name(uuid, text), public.is_business_shipment(uuid)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public._business_shipment_account(uuid), public._business_recipient_sms(uuid, text, integer),
  public._business_link_revoke(uuid), public._business_link_renew(uuid), public._business_link_send(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_delivery_business_by_token(text) TO anon, authenticated, service_role;

-- Pasted from Windows (CRLF), a body carries carriage returns: rewrite it without them.
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.admin_set_business_message_name(uuid,text)', 'public.is_business_shipment(uuid)',
    'public._business_shipment_account(uuid)', 'public._business_recipient_sms(uuid,text,integer)', 'public._business_link_revoke(uuid)',
    'public._business_link_renew(uuid)', 'public._business_link_send(uuid)', 'public.notify_business_recipient_on_accept()',
    'public.tg_rides_business_link()', 'public.tg_rides_retired_token()', 'public.get_delivery_business_by_token(text)']::regprocedure[] LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

-- Assert the end state. ------------------------------------------------------------------
DO $check$
DECLARE
  v_fn regprocedure;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public._business_shipment_account(uuid)', 'public._business_recipient_sms(uuid,text,integer)',
    'public._business_link_revoke(uuid)', 'public._business_link_renew(uuid)', 'public._business_link_send(uuid)']::regprocedure[] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00844: a client can call %', v_fn;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.admin_set_business_message_name(uuid,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.is_business_shipment(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00844: anon can call a function it must not';
  END IF;
  IF NOT has_function_privilege('anon', 'public.get_public_delivery_by_token(text)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.get_delivery_business_by_token(text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00844: the public page lost a function';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.tg_rides_business_link()'::regprocedure) THEN
    RAISE EXCEPTION '00844: the guard of the link must run as its caller, or it lets every client through';
  END IF;
  IF has_table_privilege('anon', 'public.retired_share_tokens', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     OR has_table_privilege('authenticated', 'public.retired_share_tokens', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.retired_share_tokens'::regclass) THEN
    RAISE EXCEPTION '00844: retired_share_tokens is open to a client';
  END IF;
  IF (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass AND tgenabled = 'O'
       AND tgname IN ('trg_business_recipient_on_accept', 'trg_notify_delivery_recipient',
                      'trg_share_token_rule', 'trg_share_token_retired', 'trg_share_token_on_accept', 'trg_set_share_token_expiry')) <> 6 THEN
    RAISE EXCEPTION '00844: a trigger of the link or the message is missing or off';
  END IF;
END
$check$;

RESET lock_timeout;
