-- Scaffold of the reports of 00879: the business account with its real charge, its corrections and the three reports, as the
-- rehearsal of 00875 builds them, and 00875 applied. The other functions that 00879 changes are here only for it to find them.
\ir ../00875/scaffold.sql
SET SESSION AUTHORIZATION tricigo_owner;
\ir ../../migrations/00875_business_corrections_and_claims.sql
\ir retention.sql
\set f `awk '/^CREATE TABLE IF NOT EXISTS public.admin_money_receipts/ { on = 1 } on { print } on && /^\);/ { exit }' ../../migrations/00864_*.sql`
:f
\set f `awk '/FUNCTION public._admin_money_claim\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00864_*.sql`
:f
\set f `awk '/FUNCTION public.check_sms_login_flow\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00712_*.sql`
:f
\set f `awk '/FUNCTION public.alert_sms_insufficient_credit\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00710_*.sql`
:f
\set f `awk '/^CREATE OR REPLACE FUNCTION public.check_sms_delivery_health\(/ { on = 1 } on { print } on && /^;/ { exit }' ../00640/scaffold.sql`
:f
DO $m00640$
BEGIN
  EXECUTE replace(pg_get_functiondef('public.check_sms_delivery_health()'::regprocedure),
    E'EXCEPTION WHEN OTHERS THEN\n  RAISE WARNING ''check_sms_delivery_health failed: % %'', SQLSTATE, SQLERRM;\n  RETURN jsonb_build_object(''ok'', false, ''error'', SQLERRM);\n', '');
END
$m00640$;
-- What the functions in SQL that 00879 makes need to exist.
CREATE TABLE IF NOT EXISTS public.sms_deliveries (provider text, status text, created_at timestamptz);
RESET SESSION AUTHORIZATION;
