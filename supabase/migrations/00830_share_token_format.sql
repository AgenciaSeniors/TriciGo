-- ============================================================
-- rides.share_token has one format: 24 characters, 0-9 a-f
--
-- It is what every writer already gives: generate_share_token_on_accept, complete_ride_and_pay and
-- the apps (rideService.generateShareToken). NULL, a ride without a link, stays valid.
-- Read in production on 2026-12-25: 673 rides, 228 with a token, none in another format.
--
-- IDEMPOTENT.
-- LOCKS: ACCESS EXCLUSIVE on rides, for one scan of a table of 512 kB (milliseconds). If a ride is
-- being written it gives up after half a second and changes nothing: run it again.
-- ROLLBACK: ALTER TABLE public.rides DROP CONSTRAINT rides_share_token_format;
-- Rehearsal: run.sh, in supabase/tests under the number of this migration.
-- ============================================================

DO $mig$
BEGIN
  PERFORM set_config('lock_timeout', '500ms', true);
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.rides'::regclass AND conname = 'rides_share_token_format') THEN
    ALTER TABLE public.rides ADD CONSTRAINT rides_share_token_format
      CHECK (share_token ~ '^[0-9a-f]{24}$');
  END IF;
  -- Also when the name was already taken by another rule.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.rides'::regclass AND conname = 'rides_share_token_format' AND contype = 'c'
                   AND convalidated AND pg_get_constraintdef(oid) = $c$CHECK ((share_token ~ '^[0-9a-f]{24}$'::text))$c$) THEN
    RAISE EXCEPTION 'rides_share_token_format is not the rule of this migration';
  END IF;
END
$mig$;
