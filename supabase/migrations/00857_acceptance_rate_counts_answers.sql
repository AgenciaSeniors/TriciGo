-- ============================================================
-- 00857 — The acceptance rate counts what the driver did (TG-494)
--
-- Decision of Eduardo, 2026-12-25. Plan: docs/superpowers/plans/2026-12-25-tg494-acceptance-rate.md
--
-- A ride is offered to several drivers at once, and when one takes it the others keep a row that is
-- not 'accepted'. The rate divided by every offer, so 312 of the 398 drivers with offers read 0 %.
--
-- From here on:
--   * an offer counts when the driver accepted it, refused it or let its time run out. One that
--     another driver took, or that the server took back, does not count;
--   * with fewer than 5 counted offers there is no rate: acceptance_rate is NULL, and the app and the
--     panel show a dash. Dispatch already reads NULL as 80 (find_best_drivers, not changed here);
--   * the rate of every driver is computed again from their history.
--
-- ride_offers.not_taken_at is what makes it possible. status and expires_at are not enough: when a
-- ride looks for a driver again, _reopen_ride_offers turns 'superseded' into 'expired' and writes a
-- new expires_at, and a new round clears responded_at.
--
-- Rehearsal: supabase/tests/00857/run.sh
-- ============================================================

-- Under deadlock_timeout (1 s): on a lock cycle with the apps this migration is the one undone.
SET lock_timeout = '500ms';

DO $guard$
DECLARE
  r     record;
  v_md5 text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.tg_ride_offer_refresh_acceptance()',  '8e41f4bab75a8ca29c6a4c9b6b4a96cd', '-- 00857'),
    ('public.tg_driver_profiles_protect_insert()', '058a94b679a9a9c635e507aa61b26d9f', '-- 00857')
  ) t(fn, live, marker) LOOP
    SELECT md5(p.prosrc) INTO v_md5 FROM pg_proc p
     WHERE p.oid = to_regprocedure(r.fn) AND position(r.marker IN p.prosrc) = 0;
    IF to_regprocedure(r.fn) IS NULL OR (v_md5 IS NOT NULL AND v_md5 <> r.live) THEN
      RAISE EXCEPTION '00857: unexpected body of % (md5 %)', r.fn, COALESCE(v_md5, 'missing');
    END IF;
  END LOOP;
END
$guard$;

-- ── A. The mark, and the history ─────────────────────────────
-- Offers before profiles, the order of accept_ride_v2 and set_my_cargo_only.
LOCK TABLE public.ride_offers IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.driver_profiles IN ACCESS EXCLUSIVE MODE;

DO $history$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'ride_offers' AND column_name = 'not_taken_at') THEN
    RETURN;  -- Only the first run marks the history: later rows are marked as they happen.
  END IF;
  ALTER TABLE public.ride_offers ADD COLUMN not_taken_at timestamptz;

  -- An offer closed after its own deadline had run out before anybody closed it. This also covers the
  -- ones a later acceptance or cancellation closed as 'superseded' before the expiry job, which runs
  -- once a minute, got to them. An offer whose times were rewritten when its ride looked for a driver
  -- again cannot be told apart any more, and is left out: it does not count against the driver.
  UPDATE public.ride_offers
     SET not_taken_at = CASE WHEN status = 'rejected' THEN COALESCE(responded_at, expires_at) ELSE expires_at END
   WHERE status = 'rejected'
      OR (status IN ('expired', 'superseded') AND withdrawn_at IS NULL AND responded_at >= expires_at);
END
$history$;
COMMENT ON COLUMN public.ride_offers.not_taken_at IS
  '00857: when the driver refused the offer or its time ran out. Kept when the ride is offered to them again. NULL when another driver took it or the server took it back.';

-- ── B. Marked as it happens ──────────────────────────────────
-- No function that closes an offer has to say why: a live offer that somebody else closes still has
-- time left, and one whose deadline has passed was let go by the driver, whoever closes the row.
CREATE OR REPLACE FUNCTION public.tg_ride_offers_mark_not_taken()
 RETURNS trigger LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NEW.not_taken_at IS NULL THEN
    IF NEW.status = 'rejected' AND OLD.status <> 'rejected' THEN
      NEW.not_taken_at := now();
    ELSIF OLD.status = 'pending' AND NEW.status IN ('expired', 'superseded') AND OLD.expires_at <= now() THEN
      NEW.not_taken_at := OLD.expires_at;
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION public.tg_ride_offers_mark_not_taken() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER ride_offers_mark_not_taken
  BEFORE UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offers_mark_not_taken();

-- ── C. The rate ──────────────────────────────────────────────
-- One row per ride and driver, so a ride counts once however many times it was offered: accepted if
-- they accepted it in the end, not taken otherwise.
CREATE OR REPLACE FUNCTION public._driver_acceptance_rate(p_driver_id uuid)
 RETURNS numeric LANGUAGE sql STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN count(*) >= 5  -- fewer answers say nothing about the driver
              THEN round(100.0 * count(*) FILTER (WHERE o.status = 'accepted') / count(*), 1) END
    FROM public.ride_offers o
   WHERE o.driver_profile_id = p_driver_id
     AND (o.status = 'accepted' OR o.not_taken_at IS NOT NULL)
$function$;
REVOKE ALL ON FUNCTION public._driver_acceptance_rate(uuid) FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION public._driver_acceptance_rate(uuid) IS
  '00857: accepted / (accepted + refused + let expire), in %, or NULL with fewer than 5. Same rule for the trigger and the recalculation.';

CREATE OR REPLACE FUNCTION public.tg_ride_offer_refresh_acceptance()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  -- 00857: the profile first, so two offers of the same driver closed at once are both counted.
  -- ride_offers_withdraw_check (00781) relies on this trigger having locked it.
  PERFORM 1 FROM public.driver_profiles WHERE id = NEW.driver_profile_id FOR NO KEY UPDATE;

  PERFORM set_config('app.trusted_driver_update', '1', true);
  UPDATE public.driver_profiles
     SET acceptance_rate = public._driver_acceptance_rate(NEW.driver_profile_id)
   WHERE id = NEW.driver_profile_id;

  RETURN NEW;
END;
$function$;

-- ── D. A new driver has no rate ──────────────────────────────
ALTER TABLE public.driver_profiles ALTER COLUMN acceptance_rate DROP DEFAULT;
COMMENT ON COLUMN public.driver_profiles.acceptance_rate IS
  '00857: % of the offers they answered (accepted, refused or let expire) that they accepted. NULL with fewer than 5: show a dash, never 0 or 100.';

DO $patch$
DECLARE
  v_def text;
  v_old constant text := '  NEW.acceptance_rate         := 100.0;';
  v_new constant text := '  NEW.acceptance_rate         := NULL;  -- 00857: no rate before 5 answered offers';
BEGIN
  SELECT pg_get_functiondef('public.tg_driver_profiles_protect_insert()'::regprocedure) INTO v_def;
  IF position('-- 00857' IN v_def) = 0 THEN
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION '00857: the acceptance_rate line of tg_driver_profiles_protect_insert is not there';
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
  END IF;
END
$patch$;

-- ── E. Everybody again ───────────────────────────────────────
-- No JWT here, so tg_driver_profiles_protect_admin_fields lets it through. audit_log keeps the old rate.
UPDATE public.driver_profiles dp
   SET acceptance_rate = n.rate
  FROM (SELECT id, public._driver_acceptance_rate(id) AS rate FROM public.driver_profiles) n
 WHERE n.id = dp.id AND dp.acceptance_rate IS DISTINCT FROM n.rate;

-- ── Checks ───────────────────────────────────────────────────
DO $check$
DECLARE
  v_n integer;
BEGIN
  SELECT count(*) INTO v_n FROM public.driver_profiles dp
   WHERE dp.acceptance_rate IS DISTINCT FROM public._driver_acceptance_rate(dp.id);
  IF v_n > 0 THEN RAISE EXCEPTION '00857: % drivers without the new rate', v_n; END IF;

  SELECT count(*) INTO v_n FROM pg_trigger
   WHERE tgrelid = 'public.ride_offers'::regclass AND tgenabled = 'O'
     AND tgname IN ('ride_offers_mark_not_taken', 'ride_offers_refresh_acceptance');
  IF v_n <> 2 THEN RAISE EXCEPTION '00857: a trigger of ride_offers is missing or off'; END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'driver_profiles'
              AND column_name = 'acceptance_rate' AND (column_default IS NOT NULL OR is_nullable = 'NO')) THEN
    RAISE EXCEPTION '00857: acceptance_rate still starts with a value';
  END IF;

  IF has_function_privilege('anon', 'public._driver_acceptance_rate(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._driver_acceptance_rate(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00857: a client can execute _driver_acceptance_rate';
  END IF;
END
$check$;

RESET lock_timeout;
