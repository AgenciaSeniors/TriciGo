-- ============================================================
-- 00831: a ride keeps the link its rider shared when it ends (TG-485)
-- ============================================================
--
-- WHY
--   complete_ride_and_pay made a new share_token for every ride it completed, although the ride has
--   had one since it was accepted (00033). Whoever had the link (a trusted contact, the person the
--   ride was for, the recipient of a delivery) could not open it any more: not the "it ended" of the
--   page, not the photo of the delivery, and a page already open never learned that the ride ended.
--   Measured in production: 94 of the 96 rides completed since 2026-09-27.
--   It also opened again a link the rider had closed with "Dejar de compartir".
--
-- WHAT
--   1. complete_ride_and_pay leaves the link as it is. The 48 hours of 00135 start at the end, as
--      always. A ride without a link stays without one: every accepted ride gets one, so it has none
--      because the rider closed it. Nothing needs one at the end: the message to the trusted contacts
--      carries no link, and the screens show the button only when there is one.
--   2. set_share_token_expiry also covers a link made after the ride ended. The apps can make one with
--      the finished ride still on screen (Centro de seguridad), and with no expiry it never closed.
--      The ones made before this migration, if there are any, get their 48 hours from the end, too.
--
-- MONEY: nothing changes. It is one line of complete_ride_and_pay, behind the md5 of the body, and
--   v_share_token is used only for the ride's own column and the answer. The rehearsal also charges
--   each kind of ride with both bodies and compares every row.
--
-- Not touched: a ride that loses its driver and is accepted again still gets a link if it has none
--   (generate_share_token_on_accept), also when the rider had closed it.
--
-- Patched from the live body of 00816, behind its md5. A later migration that redefines
-- complete_ride_and_pay has to start from the body this one leaves, and keep its line marked 00831.
--
-- IDEMPOTENT. LOCKS: rides, for the trigger (SHARE ROW EXCLUSIVE); gives way after 500 ms: run it again.
-- ROLLBACK: patch the line back, and run the function and the trigger of 00135 again. The expiry written
--   on the rides that had none stays: a link of an ended ride was never meant to last.
-- Rehearsal: supabase/tests/00831/run.sh
-- ============================================================

SET lock_timeout = '500ms';

-- ── 1. The end of a ride does not touch its link ────────────
DO $patch$
DECLARE
  c_fn  CONSTANT regprocedure := 'public.complete_ride_and_pay(uuid,uuid,integer,integer)'::regprocedure;
  c_old CONSTANT text := '  v_share_token := encode(gen_random_bytes(12), ''hex'');';
  c_new CONSTANT text := '  v_share_token := v_ride.share_token;  -- 00831: the link of the ride, or none';
  v_md5 text;
  v_def text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = c_fn;
  IF v_md5 = 'e94fc0e15abaf913e2f418d688c15202' THEN
    RETURN;
  END IF;
  IF v_md5 IS DISTINCT FROM '736567cea6543c375a00249976c164c6' THEN
    RAISE EXCEPTION '00831: complete_ride_and_pay has an unknown body (md5 %)', v_md5;
  END IF;
  v_def := pg_get_functiondef(c_fn);
  IF (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old) <> 1 THEN
    RAISE EXCEPTION '00831: complete_ride_and_pay does not have the patched text exactly once';
  END IF;
  EXECUTE replace(v_def, c_old, c_new);
END
$patch$;

-- ── 2. A link made after the end lasts 48 hours, too ────────
DO $known$
DECLARE
  v_md5 text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.set_share_token_expiry()'::regprocedure;
  -- The body of 00135, as it is or with the carriage returns of a Windows copy, or the one below.
  IF v_md5 NOT IN ('cf122b354579ffd85777bca97a5ecdc2', '109d51a7ef9bed17647004ec0bf55ea6', 'c0bf4f31f67ead1f57732464292c11bf', '854d2525ad7805ec0f23c429384c620d') THEN
    RAISE EXCEPTION '00831: set_share_token_expiry has an unknown body (md5 %)', v_md5;
  END IF;
END
$known$;

CREATE OR REPLACE FUNCTION public.set_share_token_expiry()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $function$
BEGIN
  -- When the ride ends, or when a ride that already ended gets a link (00831).
  IF NEW.status IN ('completed', 'canceled', 'disputed')
     AND (OLD.status IS NULL OR OLD.status NOT IN ('completed', 'canceled', 'disputed')
          OR NEW.share_token IS DISTINCT FROM OLD.share_token)
     AND NEW.share_token IS NOT NULL
     AND NEW.share_token_expires_at IS NULL
  THEN
    NEW.share_token_expires_at := NOW() + INTERVAL '48 hours';
  END IF;
  RETURN NEW;
END;
$function$;

-- A copy pasted from Windows into the SQL Editor leaves carriage returns in the body.
DO $crlf$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_functiondef('public.set_share_token_expiry()'::regprocedure) INTO v_def;
  IF position(chr(13) IN v_def) > 0 THEN
    EXECUTE replace(v_def, chr(13), '');
  END IF;
END
$crlf$;

CREATE OR REPLACE TRIGGER trg_set_share_token_expiry
  BEFORE UPDATE OF status, share_token ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.set_share_token_expiry();

-- The ones already open for ever. Expected: none, or a few.
UPDATE public.rides
SET share_token_expires_at = COALESCE(completed_at, canceled_at, now()) + INTERVAL '48 hours'
WHERE status IN ('completed', 'canceled', 'disputed')
  AND share_token IS NOT NULL AND share_token_expires_at IS NULL;

COMMENT ON COLUMN public.rides.share_token_expires_at IS
  'When the shared link of the ride stops working: 48 hours after the end, or after the link was made if the ride had already ended (00135, 00831). Stamped by trg_set_share_token_expiry. NULL while the ride goes on.';
COMMENT ON FUNCTION public.set_share_token_expiry() IS
  'Stamps rides.share_token_expires_at = now() + 48 hours when a ride with a shared link ends, or when a ride that already ended gets one (00135, 00831).';

-- ── Checks: abort the whole migration if anything did not land ──
DO $check$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(e.fn || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('public.complete_ride_and_pay(uuid,uuid,integer,integer)', 'e94fc0e15abaf913e2f418d688c15202', true),
    ('public.set_share_token_expiry()',                         'c0bf4f31f67ead1f57732464292c11bf', false)
  ) AS e(fn, want, definer)
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.fn)
  WHERE md5(p.prosrc) IS DISTINCT FROM e.want OR p.prosecdef IS DISTINCT FROM e.definer;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00831 check: unexpected function: %', v_bad;
  END IF;

  IF has_function_privilege('anon', 'public.complete_ride_and_pay(uuid,uuid,integer,integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.complete_ride_and_pay(uuid,uuid,integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '00831 check: wrong grants on complete_ride_and_pay';
  END IF;

  IF (SELECT string_agg(a.attname, ',' ORDER BY a.attname) FROM pg_trigger t
      JOIN pg_attribute a ON a.attrelid = t.tgrelid AND a.attnum = ANY (t.tgattr)
      WHERE t.tgrelid = 'public.rides'::regclass AND t.tgname = 'trg_set_share_token_expiry'
        AND t.tgenabled = 'O' AND t.tgtype = 19  -- BEFORE UPDATE FOR EACH ROW
        AND t.tgqual IS NULL
        AND t.tgfoid = 'public.set_share_token_expiry()'::regprocedure) IS DISTINCT FROM 'share_token,status' THEN
    RAISE EXCEPTION '00831 check: the trigger of the 48 hours is not as expected';
  END IF;

  IF EXISTS (SELECT 1 FROM public.rides WHERE status IN ('completed', 'canceled', 'disputed')
             AND share_token IS NOT NULL AND share_token_expires_at IS NULL) THEN
    RAISE EXCEPTION '00831 check: a ride that ended still has a link with no end';
  END IF;
END
$check$;

RESET lock_timeout;
