-- Scaffold of the rehearsal of 00881: the one of 00730 (live objects and stubs of pg_cron, pg_net and the vault), and 00730
-- itself. Its check_sms_digits_logins() is the body of production on 2027-01-02: ef00519e2f912009cb64bcab394b4d33.
\ir ../00730/scaffold.sql
SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00730_sms_digits_watch.sql
RESET SESSION AUTHORIZATION;
DO $check$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.check_sms_digits_logins()'::regprocedure) <> 'ef00519e2f912009cb64bcab394b4d33' THEN
    RAISE EXCEPTION 'scaffold: check_sms_digits_logins is not the production one';
  END IF;
END
$check$;
