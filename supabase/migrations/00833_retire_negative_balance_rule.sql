-- 00833: the suspension for a negative balance is retired (TG-482).
--
-- check_driver_eligibility(driver) set driver_profiles.is_financially_eligible to false after 24 hours
-- with less than -5000 in the driver_cash wallet. Since 00300 what a driver earns, pays and recharges
-- is in tricicoin, so no recharge could lift that suspension. Nothing runs the function: no cron, no
-- trigger, no other function, no app, and 00610 took it away from the clients. On 25/12/2026 no driver
-- was suspended by it.
--
-- What decides whether a driver can take a ride is accept_ride_v2, which asks for the commission of
-- that ride in tricicoin. is_financially_eligible stays, because the dispatch and the driver app read
-- it: from now on it only changes when an admin changes it.
--
-- Rehearsal: supabase/tests/00833/run.sh

DO $retire$
DECLARE
  c_body CONSTANT text := '43ae9efde7b0c641a8b2d29d7c284311';  -- production, 25/12/2026
  v_rule oid := to_regprocedure('public.check_driver_eligibility(uuid)');
  v_md5 text;
  v_callers text;
BEGIN
  IF v_rule IS NULL THEN
    RAISE NOTICE '00833: check_driver_eligibility is already gone';
  ELSE
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_rule;
    IF v_md5 <> c_body THEN
      RAISE EXCEPTION '00833: check_driver_eligibility has a body nobody reviewed (%)', v_md5;
    END IF;

    -- DROP FUNCTION does not see a call inside the body of a function or in a cron: both are text.
    SELECT string_agg(oid::regprocedure::text, ', ') INTO v_callers
    FROM pg_proc WHERE oid <> v_rule AND prosrc ILIKE '%check_driver_eligibility%';
    IF v_callers IS NOT NULL THEN
      RAISE EXCEPTION '00833: check_driver_eligibility is still called by %', v_callers;
    END IF;
    IF to_regclass('cron.job') IS NOT NULL THEN
      -- A job can have no name, and string_agg leaves out a NULL.
      EXECUTE $q$SELECT string_agg(coalesce(jobname, 'number ' || jobid), ', ') FROM cron.job WHERE command ILIKE '%check_driver_eligibility%'$q$
        INTO v_callers;
      IF v_callers IS NOT NULL THEN
        RAISE EXCEPTION '00833: check_driver_eligibility is still run by the cron %', v_callers;
      END IF;
    END IF;

    DROP FUNCTION public.check_driver_eligibility(uuid);
  END IF;

  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'check_driver_eligibility' AND pronamespace = 'public'::regnamespace) THEN
    RAISE EXCEPTION '00833 check: a function named check_driver_eligibility is still there';
  END IF;
END
$retire$;
