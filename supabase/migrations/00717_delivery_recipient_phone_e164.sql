-- 00717 (TG-9): a delivery's recipient phone is stored in international form,
-- whatever app version saved it.
--
-- The delivery code is texted to delivery_details.recipient_phone
-- (notify_delivery_recipient_on_accept → send-sms → D7), and nothing normalized
-- it: send-sms hands D7 the number as stored. Measured in prod on 2026-12-04
-- (read only): of 17 deliveries, none had a Cuban number with +53 (10 empty, 5
-- with 8 digits and no +53, 2 from abroad), and the two code texts to 8-digit
-- numbers came back un_delivered while the two to numbers in international form
-- arrived.
--
-- #1354 makes the rider app and the web store the phone with +53
-- (normalizeRecipientPhone in @tricigo/utils). The apps already installed keep
-- sending it as typed until they get the OTA; this trigger fixes it at the root,
-- for every client.
--
-- _normalize_recipient_phone does what normalizeRecipientPhone does
-- (packages/utils/src/deliveryForm.ts); keep the two the same:
--   - a Cuban number (8 digits starting 2-7, with or without 53 / +53) → +53…;
--   - a number from abroad in international form (+ and 8 to 15 digits, not
--     +53) → without spaces, dashes, dots or parentheses;
--   - anything else → as typed, trimmed.
-- _normalize_cuban_phone (00461, used by trusted_contacts) is not reused: it
-- leaves landlines without +53 and foreign numbers with their spaces.
--
-- Rows already saved are not touched: they are finished deliveries.
-- Rehearsal: supabase/tests/00717/run.sh.

SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public._normalize_recipient_phone(p_phone text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $fn$
DECLARE
  v_trimmed  text;
  v_cleaned  text;
  v_national text;
BEGIN
  IF p_phone IS NULL THEN
    RETURN NULL;
  END IF;
  v_trimmed := regexp_replace(p_phone, '^\s+|\s+$', '', 'g');
  v_cleaned := regexp_replace(v_trimmed, '[\s().-]', '', 'g');
  v_national := regexp_replace(v_cleaned, '^\+?53(?=\d{8}$)', '');
  IF v_national ~ '^[2-7]\d{7}$' THEN
    RETURN '+53' || v_national;
  END IF;
  IF v_cleaned !~ '^\+53' AND v_cleaned ~ '^\+[1-9]\d{7,14}$' THEN
    RETURN v_cleaned;
  END IF;
  RETURN v_trimmed;
END;
$fn$;

COMMENT ON FUNCTION public._normalize_recipient_phone(text) IS
  '00717: a delivery recipient phone in international form. Same rules as '
  'normalizeRecipientPhone in packages/utils/src/deliveryForm.ts; keep them the same.';

CREATE OR REPLACE FUNCTION public.tg_delivery_details_normalize_phone()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  NEW.recipient_phone := public._normalize_recipient_phone(NEW.recipient_phone);
  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.tg_delivery_details_normalize_phone() IS
  '00717: stores delivery_details.recipient_phone in international form (_normalize_recipient_phone).';

-- The trigger runs as the client that writes the row, and calls the helper:
-- authenticated keeps EXECUTE on it (it is a pure function). The trigger
-- function itself can only run as a trigger.
REVOKE ALL ON FUNCTION public.tg_delivery_details_normalize_phone() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_delivery_details_normalize_phone ON public.delivery_details;
CREATE TRIGGER trg_delivery_details_normalize_phone
  BEFORE INSERT OR UPDATE OF recipient_phone ON public.delivery_details
  FOR EACH ROW EXECUTE FUNCTION public.tg_delivery_details_normalize_phone();

-- Self-checks.
DO $check$
BEGIN
  IF public._normalize_recipient_phone('5123 4567') <> '+5351234567'
     OR public._normalize_recipient_phone('+1 (305) 555-0142') <> '+13055550142'
     OR public._normalize_recipient_phone(' 5123456 ') <> '5123456' THEN
    RAISE EXCEPTION '00717: _normalize_recipient_phone does not give the expected values';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgrelid = 'public.delivery_details'::regclass
                    AND tgname = 'trg_delivery_details_normalize_phone' AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00717: trg_delivery_details_normalize_phone is missing or disabled';
  END IF;
END
$check$;

RESET lock_timeout;
