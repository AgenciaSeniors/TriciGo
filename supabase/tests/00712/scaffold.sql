-- Scaffold of the rehearsal of 00712: production as 00710 left it. 00710 was applied on
-- 2026-11-29 (20261129023933) and the body of check_sms_login_flow measured there is
-- md5 60d6485f05b6f4df0dda436f7e6878a5, the same one 00710 leaves on 00710's scaffold. So this
-- loads that scaffold, applies 00710 as postgres and checks the md5.
\ir ../00710/scaffold.sql
RESET ROLE;
SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00710_sms_watchdogs_credit_balance_logins.sql
RESET SESSION AUTHORIZATION;

DO $check$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.check_sms_login_flow()'::regprocedure)
     <> '60d6485f05b6f4df0dda436f7e6878a5' THEN
    RAISE EXCEPTION 'scaffold: check_sms_login_flow is not the production body of 00710';
  END IF;
END
$check$;
