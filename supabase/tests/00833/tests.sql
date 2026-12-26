-- T1 and T2 fail without the migration.
INSERT INTO public.driver_profiles (id, user_id, is_financially_eligible, negative_balance_since) VALUES
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', true, now() - interval '25 hours'),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000a2', false, NULL);
-- The first driver owes in the old wallet and has recharged where recharges go.
INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES
  ('00000000-0000-4000-8000-0000000000a1', 'driver_cash', -6000),
  ('00000000-0000-4000-8000-0000000000a1', 'tricicoin', 50000);

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'check_driver_eligibility') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 the rule is gone', NULL);
  END IF;

  BEGIN
    SET LOCAL ROLE service_role;
    EXECUTE $q$SELECT public.check_driver_eligibility('00000000-0000-4000-8000-0000000000d1')$q$;
  EXCEPTION WHEN undefined_function THEN NULL;
  END;
  RESET ROLE;
  IF NOT (SELECT is_financially_eligible FROM public.driver_profiles WHERE id = '00000000-0000-4000-8000-0000000000d1') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 the server does not suspend a driver for the old wallet', NULL);
  END IF;

  -- What an admin marks by hand still counts.
  IF public.check_accept_ride_eligibility('00000000-0000-4000-8000-0000000000d2') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 a driver marked by an admin is still left out', NULL);
  END IF;
END
$t$;
