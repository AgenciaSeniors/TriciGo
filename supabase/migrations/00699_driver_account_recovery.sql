-- ============================================================
-- 00699 — Driver account recovery: signup conflict check, one carnet per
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
--   3. trg_driver_profiles_unique_identity: a carnet new or changed on a driver
--      profile cannot already be on another one. Existing duplicates keep
--      saving their own value.
--   4. account_email_codes + salt (lock tables).
--   5. email_code_issue / email_code_check (service_role only): 6-digit codes,
--      10 minutes, single use, 5 attempts; 60 s between codes, 3 an hour, 10 a
--      day per requester; and per account the codes prove, 5 recovery codes and
--      10 wrong codes a day, whoever asks. Used by the email-code and
--      move-driver-phone Edge Functions to confirm an e-mail with the session
--      open and to prove the old account during a recovery.
--   6. _revoke_user_sessions (service_role only): signs an account out everywhere
--      when its number moves (the old phone may be lost or stolen).
--   7. Grants and self-checks.
-- ============================================================

SET lock_timeout = '5s';

DO $guard$
BEGIN
  IF to_regprocedure('public._user_id_by_verified_phone(text)') IS NULL
     OR to_regprocedure('public._user_mailable_email(uuid)') IS NULL
     OR to_regprocedure('public.check_rate_limit(text, integer, integer)') IS NULL THEN
    RAISE EXCEPTION '00699: needs _user_id_by_verified_phone (00598), _user_mailable_email (00635) and check_rate_limit';
  END IF;
  IF to_regprocedure('extensions.gen_random_bytes(integer)') IS NULL
     OR to_regprocedure('extensions.hmac(text, text, text)') IS NULL THEN
    RAISE EXCEPTION '00699: needs pgcrypto in schema extensions';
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

  SELECT o.user_id INTO v_owner FROM public._driver_identity_owner(p_identity, v_uid) o;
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
CREATE OR REPLACE FUNCTION public.tg_driver_profiles_unique_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_key text := public._identity_key(NEW.identity_number);
BEGIN
  IF v_key IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF v_key IS NOT DISTINCT FROM public._identity_key(OLD.identity_number) THEN
      RETURN NEW;  -- the existing duplicate pairs keep saving their own value
    END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('driver-identity:' || v_key));
  IF EXISTS (SELECT 1 FROM public.driver_profiles d
             WHERE d.id <> NEW.id AND public._identity_key(d.identity_number) = v_key) THEN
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
  BEFORE INSERT OR UPDATE OF identity_number ON public.driver_profiles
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
-- _recoverable_account accepts that account; at most 5 such codes a day per account.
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
  END IF;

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
-- stolen: its sessions go. Same two statements as admin_set_user_active (00629).
CREATE OR REPLACE FUNCTION public._revoke_user_sessions(p_user uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_sessions integer;
BEGIN
  WITH s AS (DELETE FROM auth.sessions WHERE user_id = p_user RETURNING 1)
  SELECT count(*) INTO v_sessions FROM s;
  DELETE FROM auth.refresh_tokens WHERE user_id = p_user::text;
  RETURN v_sessions;
END;
$$;

-- 7. Grants and self-checks ------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public._mask_email(text),
  public._driver_identity_owner(text, uuid),
  public._recoverable_account(uuid),
  public.check_driver_signup_conflicts(text, text),
  public.tg_driver_profiles_unique_identity(),
  public._email_code_hash(uuid, text, text),
  public.email_code_issue(uuid, text, text, text),
  public.email_code_check(uuid, text, text),
  public._revoke_user_sessions(uuid)
  FROM PUBLIC, anon, authenticated;
-- _identity_key is pure and an index expression on driver_profiles: whoever writes a row
-- evaluates it, so it stays executable by everyone (Postgres' default for a new function).
GRANT EXECUTE ON FUNCTION public._identity_key(text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_driver_signup_conflicts(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.email_code_issue(uuid, text, text, text),
  public.email_code_check(uuid, text, text),
  public._revoke_user_sessions(uuid)
  TO service_role;

DO $check$
DECLARE
  v_fn  regprocedure;
  v_tbl regclass;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['public.account_email_codes', 'public.account_email_code_salt']::regclass[] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = v_tbl)
       OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = v_tbl)
       OR has_table_privilege('anon', v_tbl, 'SELECT')
       OR has_table_privilege('authenticated', v_tbl, 'SELECT') THEN
      RAISE EXCEPTION '00699: % must be a lock table (RLS on, no policies, no client privileges)', v_tbl;
    END IF;
  END LOOP;

  FOREACH v_fn IN ARRAY ARRAY[
    'public.email_code_issue(uuid, text, text, text)',
    'public.email_code_check(uuid, text, text)',
    'public._email_code_hash(uuid, text, text)',
    'public._driver_identity_owner(text, uuid)',
    'public._recoverable_account(uuid)',
    'public._revoke_user_sessions(uuid)'
  ]::regprocedure[] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE')
       OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00699: % must not be callable by clients', v_fn;
    END IF;
  END LOOP;

  IF has_function_privilege('anon', 'public.check_driver_signup_conflicts(text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00699: anon must not call check_driver_signup_conflicts';
  END IF;

  -- Last BEFORE UPDATE trigger by name, so it sees the row after every other one.
  IF (SELECT t.tgname FROM pg_trigger t
      WHERE t.tgrelid = 'public.driver_profiles'::regclass AND NOT t.tgisinternal
        AND t.tgtype & 2 = 2 AND t.tgtype & 16 = 16
      ORDER BY t.tgname DESC LIMIT 1) IS DISTINCT FROM 'trg_driver_profiles_unique_identity' THEN
    RAISE EXCEPTION '00699: trg_driver_profiles_unique_identity must be the last BEFORE UPDATE trigger of driver_profiles';
  END IF;
END
$check$;

RESET lock_timeout;
