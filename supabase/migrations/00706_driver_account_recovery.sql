-- ============================================================
-- 00706 — Driver account recovery: signup conflict check, one carnet per
-- driver profile, e-mail codes.
-- Spec: docs/superpowers/specs/2026-11-23-driver-account-recovery-design.md
--
-- A driver account is its phone number: verify-otp finds the account by phone
-- and creates a new one for an unknown number, and "Continuar con Google"
-- creates one for a Gmail that is not the account's login address. Measured
-- 2026-11-23: 15 real e-mails on two accounts at once, 3 carnets on two driver
-- profiles (all six approved), and 27 onboarding SMS since August sent to
-- numbers that already belonged to the person's own older account.
--
--   1. Helpers: _identity_key, _mask_email, _driver_identity_owner.
--   2. check_driver_signup_conflicts(phone, carnet): for the signed-in caller,
--      whether the number or the carnet is already on another account. Called
--      by the driver app BEFORE any onboarding SMS. 10 calls an hour.
--   3. trg_driver_profiles_unique_identity: a profile that is submitted, approved
--      or suspended cannot hold a carnet another such profile holds. Drafts
--      (pending_verification) and rejected profiles hold no carnet (owner,
--      2026-11-27): otherwise anyone could park a stranger's carnet on a draft
--      and block their registration. The check runs when a carnet changes on a
--      submitted profile and when a profile is submitted. Existing duplicates
--      keep saving their own value.
--   4. account_email_codes + salt (lock tables).
--   5. email_code_issue / email_code_check (service_role only): 6-digit codes,
--      10 minutes, single use, 5 attempts; 60 s between codes, 3 an hour, 10 a
--      day per requester; per account the codes prove, 5 recovery codes and
--      10 wrong codes a day, whoever asks; per address a confirmation code goes
--      to, 5 a day. Used by the email-code and move-driver-phone Edge Functions
--      to confirm an e-mail with the session open and to prove the old account
--      during a recovery.
--   6. _revoke_user_sessions (service_role only): when an account's number moves,
--      ends the driver's pending ride offers, refuses if a trip is on, signs the
--      account out everywhere, takes the driver offline and forgets its push
--      devices (the old phone may be lost or stolen). After a move made by
--      support it also freezes the account's gifts for 72 hours.
--   7. account_gift_freezes (lock table) + trg_wallet_transfers_gift_freeze: a
--      frozen account cannot send gifts. Support moves need no money role, so an
--      insider who moved a driver to their own SIM cannot drain the TriciCoin.
--   8. Grants and self-checks.
-- ============================================================

SET lock_timeout = '5s';

DO $guard$
BEGIN
  IF to_regprocedure('public._user_id_by_verified_phone(text)') IS NULL
     OR to_regprocedure('public._user_mailable_email(uuid)') IS NULL
     OR to_regprocedure('public.check_rate_limit(text, integer, integer)') IS NULL THEN
    RAISE EXCEPTION '00706: needs _user_id_by_verified_phone (00598), _user_mailable_email (00635) and check_rate_limit';
  END IF;
  IF to_regprocedure('extensions.gen_random_bytes(integer)') IS NULL
     OR to_regprocedure('extensions.hmac(text, text, text)') IS NULL THEN
    RAISE EXCEPTION '00706: needs pgcrypto in schema extensions';
  END IF;
  IF to_regclass('public.wallet_transfers') IS NULL OR to_regclass('public.user_devices') IS NULL
     OR to_regclass('public.rides') IS NULL OR to_regclass('public.ride_offers') IS NULL THEN
    RAISE EXCEPTION '00706: needs wallet_transfers, user_devices, rides and ride_offers';
  END IF;
END
$guard$;

-- 1. Helpers ---------------------------------------------------------------------------
-- The carnet as digits; NULL unless it has exactly 11 (all 256 stored ones do, 2026-11-23).
CREATE OR REPLACE FUNCTION public._identity_key(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT CASE WHEN length(d) = 11 THEN d END
  FROM (SELECT regexp_replace(coalesce(p, ''), '\D', '', 'g') AS d) s
$$;

-- 'ab…@domain' (one letter when the local part has two or fewer).
CREATE OR REPLACE FUNCTION public._mask_email(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN p IS NULL OR position('@' IN p) < 2 THEN NULL
    ELSE left(split_part(p, '@', 1), CASE WHEN length(split_part(p, '@', 1)) > 2 THEN 2 ELSE 1 END)
         || '…@' || split_part(p, '@', 2)
  END
$$;

-- The statuses whose profile holds its carnet: submitted, approved, suspended. A draft
-- (pending_verification) or a rejected profile holds none.
CREATE OR REPLACE FUNCTION public._driver_status_holds_identity(p_status text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT coalesce(p_status IN ('under_review', 'approved', 'suspended'), false)
$$;

-- The other driver profile holding this carnet: approved first, then the newest.
CREATE OR REPLACE FUNCTION public._driver_identity_owner(p_identity text, p_exclude_user uuid)
RETURNS TABLE (user_id uuid, driver_profile_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT dp.user_id, dp.id
  FROM public.driver_profiles dp
  WHERE public._identity_key(p_identity) IS NOT NULL
    AND public._identity_key(dp.identity_number) = public._identity_key(p_identity)
    AND public._driver_status_holds_identity(dp.status::text)
    AND dp.user_id IS DISTINCT FROM p_exclude_user
  ORDER BY (dp.status::text = 'approved') DESC, dp.created_at DESC, dp.id
  LIMIT 1
$$;

-- An account a recovery may sign into: active, not banned, not part of the team.
CREATE OR REPLACE FUNCTION public._recoverable_account(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT coalesce((
    SELECT u.is_active
       AND u.role::text NOT IN ('admin', 'super_admin', 'operator', 'marketing')
       AND (au.banned_until IS NULL OR au.banned_until <= now())
    FROM public.users u
    JOIN auth.users au ON au.id = u.id
    WHERE u.id = p_user
  ), false)
$$;

CREATE INDEX IF NOT EXISTS idx_driver_profiles_identity_key
  ON public.driver_profiles (public._identity_key(identity_number));

-- 2. Signup conflict check -------------------------------------------------------------
-- {phone_taken, identity_taken, phone_suffix, email_masked, recoverable} for the caller,
-- or {error: not_authenticated|rate_limited}. The phone is the one the caller typed, so
-- nothing about its account is returned. For the carnet: the last two digits of the other
-- account's confirmed phone and, only when a recovery could work (a mailable e-mail under
-- the 00635 rule and an account _recoverable_account accepts), that e-mail masked.
CREATE OR REPLACE FUNCTION public.check_driver_signup_conflicts(p_phone text, p_identity text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_limit  record;
  v_holder uuid;
  v_owner  uuid;
  v_suffix text;
  v_mail   text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('error', 'not_authenticated');
  END IF;
  SELECT * INTO v_limit FROM public.check_rate_limit('signup-conflicts:' || v_uid::text, 10, 3600);
  IF NOT v_limit.allowed THEN
    RETURN jsonb_build_object('error', 'rate_limited');
  END IF;

  IF p_phone IS NOT NULL THEN
    v_holder := public._user_id_by_verified_phone(p_phone);
  END IF;

  -- When the caller's own submitted profile already holds this carnet (one of the existing
  -- duplicate pairs), the trigger lets it keep it: nothing is taken for this caller.
  IF NOT EXISTS (SELECT 1 FROM public.driver_profiles d
                 WHERE d.user_id = v_uid
                   AND public._driver_status_holds_identity(d.status::text)
                   AND public._identity_key(d.identity_number) = public._identity_key(p_identity)) THEN
    SELECT o.user_id INTO v_owner FROM public._driver_identity_owner(p_identity, v_uid) o;
  END IF;
  IF v_owner IS NOT NULL THEN
    SELECT right(au.phone, 2) INTO v_suffix
    FROM auth.users au
    WHERE au.id = v_owner AND au.phone_confirmed_at IS NOT NULL AND coalesce(au.phone, '') <> '';
    IF public._recoverable_account(v_owner) THEN
      v_mail := public._user_mailable_email(v_owner);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'phone_taken', v_holder IS NOT NULL AND v_holder <> v_uid,
    'identity_taken', v_owner IS NOT NULL,
    'phone_suffix', v_suffix,
    'email_masked', public._mask_email(v_mail),
    'recoverable', v_mail IS NOT NULL);
END;
$$;

-- 3. One carnet per driver profile -----------------------------------------------------
-- SECURITY DEFINER: the writer (a driver) cannot see other profiles through RLS.
-- Acts only on a row that holds its carnet (_driver_status_holds_identity): a draft can save
-- any value, so writing one tells nobody whether a carnet is taken, and a rejection is never
-- refused. It checks when such a row is inserted, when its carnet changes, and when a draft
-- or a rejected profile is submitted. The advisory lock makes two submissions of the same
-- carnet wait for each other, so the second sees the first.
CREATE OR REPLACE FUNCTION public.tg_driver_profiles_unique_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_key text;
BEGIN
  IF NOT public._driver_status_holds_identity(NEW.status::text) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND public._driver_status_holds_identity(OLD.status::text)
     AND NEW.identity_number IS NOT DISTINCT FROM OLD.identity_number THEN
    RETURN NEW;
  END IF;
  v_key := public._identity_key(NEW.identity_number);
  IF v_key IS NULL THEN
    IF btrim(coalesce(NEW.identity_number, '')) <> '' THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = 'El número de carnet tiene que tener 11 dígitos.',
        DETAIL  = 'identity_number_invalid';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND public._driver_status_holds_identity(OLD.status::text)
     AND v_key = public._identity_key(OLD.identity_number) THEN
    RETURN NEW;  -- the same digits written another way; the existing duplicate pairs keep theirs
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('driver-identity:' || v_key));
  IF EXISTS (SELECT 1 FROM public.driver_profiles d
             WHERE d.id <> NEW.id AND d.user_id IS DISTINCT FROM NEW.user_id
               AND public._driver_status_holds_identity(d.status::text)
               AND public._identity_key(d.identity_number) = v_key) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'Ese carnet ya está en otra cuenta de conductor. Escríbenos por WhatsApp y te ayudamos a recuperarla.',
      DETAIL  = 'identity_number_taken';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_driver_profiles_unique_identity ON public.driver_profiles;
CREATE TRIGGER trg_driver_profiles_unique_identity
  BEFORE INSERT OR UPDATE OF identity_number, status ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_driver_profiles_unique_identity();

-- 4. E-mail codes ----------------------------------------------------------------------
-- One live code per requester and purpose. No foreign keys: a recovery deletes the
-- requester's (empty) account, and a used code is deleted on the spot.
CREATE TABLE IF NOT EXISTS public.account_email_codes (
  requester_id   uuid NOT NULL,
  purpose        text NOT NULL CHECK (purpose IN ('confirm_email', 'recover_account')),
  target_user_id uuid NOT NULL,
  email          text NOT NULL,
  code_hash      text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  attempts       smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at     timestamptz NOT NULL,
  sent_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (requester_id, purpose)
);
ALTER TABLE public.account_email_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_email_codes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_email_codes TO service_role;

CREATE TABLE IF NOT EXISTS public.account_email_code_salt (
  id   smallint PRIMARY KEY CHECK (id = 1),
  salt text NOT NULL CHECK (salt ~ '^[0-9a-f]{64}$')
);
ALTER TABLE public.account_email_code_salt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_email_code_salt FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.account_email_code_salt TO service_role;
INSERT INTO public.account_email_code_salt (id, salt)
VALUES (1, encode(extensions.gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

-- 5. Issue and check -------------------------------------------------------------------
-- HMAC-SHA256 of '<requester>:<purpose>:<code>' keyed with the salt, so a copy of
-- account_email_codes does not let anyone try the million codes offline.
CREATE OR REPLACE FUNCTION public._email_code_hash(p_requester uuid, p_purpose text, p_code text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT encode(extensions.hmac(p_requester::text || ':' || p_purpose || ':' || p_code, s.salt, 'sha256'), 'hex')
  FROM public.account_email_code_salt s
  WHERE s.id = 1
$$;

-- {result: issued, code, email, email_masked, expires_in_s} or {result: bad_purpose|
-- not_found|no_email|already_confirmed|cooldown|too_many_hour|too_many_day[, retry_after_s]}.
-- confirm_email: p_email (the address the caller is setting; email-code writes it to
-- users.email only after this issued a code), or the requester's own users.email.
-- recover_account: the mailable e-mail of the other driver profile holding p_identity, when
-- _recoverable_account accepts that account; at most 5 such codes a day per account, and 5
-- confirmation codes a day per address.
CREATE OR REPLACE FUNCTION public.email_code_issue(
  p_requester uuid,
  p_purpose text,
  p_identity text DEFAULT NULL,
  p_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_target uuid;
  v_email  text;
  v_prev   public.account_email_codes;
  v_limit  record;
  v_bytes  bytea;
  v_n      bigint;
  v_code   text;
BEGIN
  -- Two taps at once wait for each other, so the second sees the first code and answers
  -- cooldown instead of replacing it (the first e-mail would then carry a dead code).
  PERFORM pg_advisory_xact_lock(hashtext('email-code:' || p_requester::text || ':' || coalesce(p_purpose, '')));
  IF p_purpose = 'confirm_email' THEN
    v_target := p_requester;
    SELECT u.email INTO v_email FROM public.users u WHERE u.id = p_requester;
    -- Already confirmed only when it is the same address: a new one needs its own code.
    IF EXISTS (SELECT 1 FROM public.users u
               WHERE u.id = p_requester AND u.email_verified_at IS NOT NULL
                 AND (p_email IS NULL OR lower(btrim(p_email)) = lower(btrim(coalesce(u.email, ''))))) THEN
      RETURN jsonb_build_object('result', 'already_confirmed');
    END IF;
    v_email := coalesce(lower(btrim(p_email)), v_email);
    IF v_email IS NULL OR btrim(v_email) = '' OR v_email ~* '@tricigo\.(app|system)$' THEN
      RETURN jsonb_build_object('result', 'no_email');
    END IF;
  ELSIF p_purpose = 'recover_account' THEN
    SELECT o.user_id INTO v_target FROM public._driver_identity_owner(p_identity, p_requester) o;
    IF v_target IS NULL OR NOT public._recoverable_account(v_target) THEN
      RETURN jsonb_build_object('result', 'not_found');
    END IF;
    v_email := public._user_mailable_email(v_target);
    IF v_email IS NULL THEN
      RETURN jsonb_build_object('result', 'no_email');
    END IF;
  ELSE
    RETURN jsonb_build_object('result', 'bad_purpose');
  END IF;

  SELECT * INTO v_prev FROM public.account_email_codes
   WHERE requester_id = p_requester AND purpose = p_purpose;
  IF FOUND AND v_prev.sent_at > now() - interval '60 seconds' THEN
    RETURN jsonb_build_object('result', 'cooldown',
      'retry_after_s', greatest(1, ceil(extract(epoch FROM (v_prev.sent_at + interval '60 seconds' - now()))))::integer);
  END IF;
  SELECT * INTO v_limit FROM public.check_rate_limit('email-code-hour:' || p_requester::text, 3, 3600);
  IF NOT v_limit.allowed THEN
    RETURN jsonb_build_object('result', 'too_many_hour',
      'retry_after_s', greatest(1, ceil(extract(epoch FROM (v_limit.reset_at - now()))))::integer);
  END IF;
  SELECT * INTO v_limit FROM public.check_rate_limit('email-code-day:' || p_requester::text, 10, 86400);
  IF NOT v_limit.allowed THEN
    RETURN jsonb_build_object('result', 'too_many_day',
      'retry_after_s', greatest(1, ceil(extract(epoch FROM (v_limit.reset_at - now()))))::integer);
  END IF;
  -- Per account the codes go to, whoever asks: new accounts are cheap, the old one's
  -- mailbox and its 6-digit space are not.
  IF p_purpose = 'recover_account' THEN
    SELECT * INTO v_limit FROM public.check_rate_limit('email-code-target:' || v_target::text, 5, 86400);
    IF NOT v_limit.allowed THEN
      RETURN jsonb_build_object('result', 'too_many_day',
        'retry_after_s', greatest(1, ceil(extract(epoch FROM (v_limit.reset_at - now()))))::integer);
    END IF;
  ELSE
    -- Per address a confirmation goes to, whoever sets it (the key is a hash: rate_limits
    -- keeps no address).
    SELECT * INTO v_limit FROM public.check_rate_limit('email-code-to:' || md5(lower(btrim(v_email))), 5, 86400);
    IF NOT v_limit.allowed THEN
      RETURN jsonb_build_object('result', 'too_many_day',
        'retry_after_s', greatest(1, ceil(extract(epoch FROM (v_limit.reset_at - now()))))::integer);
    END IF;
  END IF;

  -- Codes past their day carry an address and an account and prove nothing any more.
  DELETE FROM public.account_email_codes WHERE expires_at < now() - interval '1 day';

  -- 4 random bytes; values from 4,294,000,000 up are dropped so all million codes are equally likely.
  LOOP
    v_bytes := extensions.gen_random_bytes(4);
    v_n := (get_byte(v_bytes, 0)::bigint << 24) + (get_byte(v_bytes, 1)::bigint << 16)
         + (get_byte(v_bytes, 2)::bigint << 8) + get_byte(v_bytes, 3)::bigint;
    EXIT WHEN v_n < 4294000000;
  END LOOP;
  v_code := lpad((v_n % 1000000)::text, 6, '0');

  INSERT INTO public.account_email_codes
    (requester_id, purpose, target_user_id, email, code_hash, attempts, expires_at, sent_at)
  VALUES (p_requester, p_purpose, v_target, btrim(v_email),
          public._email_code_hash(p_requester, p_purpose, v_code), 0, now() + interval '10 minutes', now())
  ON CONFLICT (requester_id, purpose) DO UPDATE
    SET target_user_id = EXCLUDED.target_user_id, email = EXCLUDED.email, code_hash = EXCLUDED.code_hash,
        attempts = 0, expires_at = EXCLUDED.expires_at, sent_at = EXCLUDED.sent_at;

  RETURN jsonb_build_object(
    'result', 'issued',
    'code', v_code,
    'email', btrim(v_email),
    'email_masked', public._mask_email(btrim(v_email)),
    'expires_in_s', 600);
END;
$$;

-- {result: ok, target_user_id, email} (the code is deleted: single use) or
-- {result: no_code|locked|code_expired|wrong_code[, attempts_left]}. A wrong or malformed
-- code costs one of the 5 attempts, and counts toward 10 a day for the account it proves:
-- past them every code for that account locks, whoever holds it.
CREATE OR REPLACE FUNCTION public.email_code_check(p_requester uuid, p_purpose text, p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_row      public.account_email_codes;
  v_attempts integer;
  v_limit    record;
BEGIN
  SELECT * INTO v_row FROM public.account_email_codes
   WHERE requester_id = p_requester AND purpose = p_purpose
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'no_code');
  END IF;
  IF v_row.attempts >= 5 THEN
    RETURN jsonb_build_object('result', 'locked');
  END IF;
  IF v_row.expires_at <= now() THEN
    RETURN jsonb_build_object('result', 'code_expired');
  END IF;
  IF coalesce(p_code, '') ~ '^[0-9]{6}$'
     AND public._email_code_hash(p_requester, p_purpose, p_code) = v_row.code_hash THEN
    DELETE FROM public.account_email_codes WHERE requester_id = p_requester AND purpose = p_purpose;
    RETURN jsonb_build_object('result', 'ok', 'target_user_id', v_row.target_user_id, 'email', v_row.email);
  END IF;
  SELECT * INTO v_limit FROM public.check_rate_limit(
    'email-code-target-fail:' || v_row.target_user_id::text, 10, 86400);
  UPDATE public.account_email_codes
     SET attempts = CASE WHEN v_limit.allowed THEN attempts + 1 ELSE 5 END
   WHERE requester_id = p_requester AND purpose = p_purpose
  RETURNING attempts INTO v_attempts;
  IF v_attempts >= 5 THEN
    RETURN jsonb_build_object('result', 'locked');
  END IF;
  RETURN jsonb_build_object('result', 'wrong_code', 'attempts_left', 5 - v_attempts);
END;
$$;

-- 6. Sign an account out everywhere --------------------------------------------------
-- When a number moves to an account, the phone that had the old number may be lost or
-- stolen. Its sessions go and the driver goes offline, as in admin_set_user_active (00629);
-- with auto_offline_at cleared a heartbeat from that phone does not bring the driver back
-- (00540). Its push devices go too: ride offers carry the pickup address. Whatever phone the
-- person uses now registers again when it signs in. With p_freeze_gifts_by (a move made by
-- support) the account cannot send gifts for 72 hours (section 7).
CREATE TABLE IF NOT EXISTS public.account_gift_freezes (
  user_id      uuid PRIMARY KEY,
  frozen_until timestamptz NOT NULL,
  reason       text NOT NULL,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.account_gift_freezes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_gift_freezes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_gift_freezes TO service_role;

DROP FUNCTION IF EXISTS public._revoke_user_sessions(uuid);
CREATE OR REPLACE FUNCTION public._revoke_user_sessions(p_user uuid, p_freeze_gifts_by uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_sessions integer;
  v_devices  integer;
  v_offers   integer;
BEGIN
  -- The Edge Function checks for a trip first, but deleting the empty account takes seconds:
  -- a trip accepted in between stops the move here, before anything is signed out.
  -- accept_ride_v2 locks the ride, then the pending offer, then (ride_offers_refresh_acceptance)
  -- the driver row; this takes the same order. The driver's pending offers end first: an accept
  -- that already holds one makes this wait for its commit, so the trip check below sees its ride;
  -- an accept that comes later finds the offer expired (offer_not_found_or_expired).
  UPDATE public.ride_offers SET status = 'expired', expires_at = least(expires_at, now())
   WHERE status = 'pending' AND driver_profile_id IN (SELECT id FROM public.driver_profiles WHERE user_id = p_user);
  GET DIAGNOSTICS v_offers = ROW_COUNT;
  PERFORM 1 FROM public.driver_profiles WHERE user_id = p_user FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM public.rides r JOIN public.driver_profiles dp ON dp.id = r.driver_id
             WHERE dp.user_id = p_user
               AND r.status::text IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'El conductor tiene un viaje en curso.',
      DETAIL  = 'driver_on_trip';
  END IF;
  WITH s AS (DELETE FROM auth.sessions WHERE user_id = p_user RETURNING 1)
  SELECT count(*) INTO v_sessions FROM s;
  DELETE FROM auth.refresh_tokens WHERE user_id = p_user::text;
  UPDATE public.driver_profiles SET is_online = false, auto_offline_at = NULL
  WHERE user_id = p_user AND (is_online OR auto_offline_at IS NOT NULL);
  WITH d AS (DELETE FROM public.user_devices WHERE user_id = p_user RETURNING 1)
  SELECT count(*) INTO v_devices FROM d;
  IF p_freeze_gifts_by IS NOT NULL THEN
    INSERT INTO public.account_gift_freezes (user_id, frozen_until, reason, created_by)
    VALUES (p_user, now() + interval '72 hours', 'staff_phone_move', p_freeze_gifts_by)
    ON CONFLICT (user_id) DO UPDATE
      SET frozen_until = greatest(public.account_gift_freezes.frozen_until, EXCLUDED.frozen_until),
          reason = EXCLUDED.reason, created_by = EXCLUDED.created_by, created_at = now();
  END IF;
  RETURN jsonb_build_object('sessions', v_sessions, 'devices', v_devices, 'offers', v_offers,
                            'gifts_frozen', p_freeze_gifts_by IS NOT NULL);
END;
$$;

-- 7. Gift freeze -----------------------------------------------------------------------
-- send_gift writes a wallet_transfers row with kind 'gift' in the same transaction as the
-- ledger entries, so refusing the row refuses the gift. Reversals (reversal_of set) and gifts
-- from the platform account are not gifts of the frozen account.
CREATE OR REPLACE FUNCTION public.tg_wallet_transfers_gift_freeze()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.kind = 'gift' AND NEW.reversal_of IS NULL
     AND EXISTS (SELECT 1 FROM public.account_gift_freezes f
                 WHERE f.user_id = NEW.from_user_id AND f.frozen_until > now()) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'Por seguridad, después de un cambio de número no puedes enviar regalos durante 72 horas.',
      DETAIL  = 'gift_frozen_after_phone_move';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_wallet_transfers_gift_freeze ON public.wallet_transfers;
CREATE TRIGGER trg_wallet_transfers_gift_freeze
  BEFORE INSERT ON public.wallet_transfers
  FOR EACH ROW EXECUTE FUNCTION public.tg_wallet_transfers_gift_freeze();

-- 8. Grants and self-checks ------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public._mask_email(text),
  public._driver_identity_owner(text, uuid),
  public._recoverable_account(uuid),
  public.check_driver_signup_conflicts(text, text),
  public.tg_driver_profiles_unique_identity(),
  public._email_code_hash(uuid, text, text),
  public.email_code_issue(uuid, text, text, text),
  public.email_code_check(uuid, text, text),
  public._revoke_user_sessions(uuid, uuid),
  public.tg_wallet_transfers_gift_freeze()
  FROM PUBLIC, anon, authenticated;
-- _identity_key and _driver_status_holds_identity are pure; the first is an index expression
-- on driver_profiles: whoever writes a row evaluates it, so both stay executable by everyone
-- (Postgres' default for a new function).
GRANT EXECUTE ON FUNCTION public._identity_key(text), public._driver_status_holds_identity(text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_driver_signup_conflicts(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.email_code_issue(uuid, text, text, text),
  public.email_code_check(uuid, text, text),
  public._revoke_user_sessions(uuid, uuid)
  TO service_role;

DO $check$
DECLARE
  v_fn  regprocedure;
  v_tbl regclass;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['public.account_email_codes', 'public.account_email_code_salt',
                               'public.account_gift_freezes']::regclass[] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = v_tbl)
       OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = v_tbl)
       OR has_table_privilege('anon', v_tbl, 'SELECT')
       OR has_table_privilege('authenticated', v_tbl, 'SELECT') THEN
      RAISE EXCEPTION '00706: % must be a lock table (RLS on, no policies, no client privileges)', v_tbl;
    END IF;
  END LOOP;

  FOREACH v_fn IN ARRAY ARRAY[
    'public.email_code_issue(uuid, text, text, text)',
    'public.email_code_check(uuid, text, text)',
    'public._email_code_hash(uuid, text, text)',
    'public._driver_identity_owner(text, uuid)',
    'public._recoverable_account(uuid)',
    'public._revoke_user_sessions(uuid, uuid)',
    'public.tg_wallet_transfers_gift_freeze()'
  ]::regprocedure[] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE')
       OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00706: % must not be callable by clients', v_fn;
    END IF;
  END LOOP;

  IF has_function_privilege('anon', 'public.check_driver_signup_conflicts(text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00706: anon must not call check_driver_signup_conflicts';
  END IF;

  -- Last BEFORE UPDATE trigger by name, so it sees the row after every other one.
  IF (SELECT t.tgname FROM pg_trigger t
      WHERE t.tgrelid = 'public.driver_profiles'::regclass AND NOT t.tgisinternal
        AND t.tgtype & 2 = 2 AND t.tgtype & 16 = 16
      ORDER BY t.tgname DESC LIMIT 1) IS DISTINCT FROM 'trg_driver_profiles_unique_identity' THEN
    RAISE EXCEPTION '00706: trg_driver_profiles_unique_identity must be the last BEFORE UPDATE trigger of driver_profiles';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                 WHERE t.tgrelid = 'public.wallet_transfers'::regclass
                   AND t.tgname = 'trg_wallet_transfers_gift_freeze' AND t.tgenabled <> 'D') THEN
    RAISE EXCEPTION '00706: trg_wallet_transfers_gift_freeze is missing or disabled';
  END IF;
END
$check$;

RESET lock_timeout;
