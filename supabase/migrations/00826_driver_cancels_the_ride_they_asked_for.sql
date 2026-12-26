-- 00826 (TG-474): a driver who asks for a ride as a passenger can cancel it while it looks for a driver.
--
-- enforce_ride_transition() reads what a person may do with a ride from the role of the account, unless the
-- person drives that ride. For a driver who asked for the ride as a passenger that is 'driver', and
-- searching -> canceled is for the customer and the admins: cancel_ride() decides right who they are and
-- then the trigger refuses the write ("Invalid ride transition from searching to canceled for role
-- driver"). Read in production on 2026-12-24: two people tapped Cancel 27 and 18 times in the last day, and
-- their rides kept ringing in the phones of the drivers for 18 and 56 minutes, until the search was given
-- up for them. In 90 days it happened to 5 people. cancel_scheduled_ride() goes the same way.
--
-- Whoever asked for the ride is its customer, whatever the account is, unless that person is also its
-- driver: that one keeps every right they had, also with the profile suspended in the middle of the trip
-- (the check above asks for an approved one). In the other states the driver role could already cancel, so
-- there it only changes what ride_transitions says of who did it: 'customer' and not 'driver'. Nobody else
-- gets a right: an admin stays an admin, and marketing and operators were already read as customers.
--
-- Patched in place, from the live body (md5). Rehearsal: supabase/tests/00826/run.sh.

DO $mig$
DECLARE
  -- Each line break of the text is chr(10), so a copy of this file with Windows line ends patches the same.
  c_old constant text := '     ) THEN' || chr(10) || '    v_user_role := ''driver'';' || chr(10) || '  END IF;' || chr(10);
  c_new constant text := '     ) THEN' || chr(10) || '    v_user_role := ''driver'';' || chr(10)
    || '  -- 00826: a driver who asked for this ride is its passenger, whatever the account is.' || chr(10)
    || '  ELSIF v_user_role = ''driver'' AND NEW.customer_id = auth.uid()' || chr(10)
    || '     AND NOT EXISTS (SELECT 1 FROM driver_profiles dp WHERE dp.id = NEW.driver_id AND dp.user_id = auth.uid()) THEN' || chr(10)
    || '    v_user_role := ''customer'';' || chr(10) || '  END IF;' || chr(10);
  v_md5 text := (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.enforce_ride_transition()'::regprocedure);
  v_def text := pg_get_functiondef('public.enforce_ride_transition()'::regprocedure);
BEGIN
  IF v_md5 = 'e1fcdfde7a8b8ddf40835ff9105a3677' THEN
    RETURN;  -- already applied
  END IF;
  IF v_md5 IS DISTINCT FROM '8081889db255282b67aaed2bfc9e458a' THEN
    RAISE EXCEPTION '00826: enforce_ride_transition has a body this migration does not know (%)', v_md5;
  END IF;
  IF (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old) <> 1 THEN
    RAISE EXCEPTION '00826: the check of the driver of the ride is not where it was';
  END IF;
  EXECUTE replace(v_def, c_old, c_new);
  v_md5 := (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.enforce_ride_transition()'::regprocedure);
  IF v_md5 <> 'e1fcdfde7a8b8ddf40835ff9105a3677' THEN
    RAISE EXCEPTION '00826: unexpected body after the patch (%)', v_md5;
  END IF;
  IF has_function_privilege('anon', 'public.enforce_ride_transition()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.enforce_ride_transition()', 'EXECUTE') THEN
    RAISE EXCEPTION '00826: a client can run enforce_ride_transition';
  END IF;
END
$mig$;
