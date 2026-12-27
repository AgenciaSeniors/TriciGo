-- Scaffold of the rehearsal of 00869: sms_deliveries and the SMS watchdogs as production has them on
-- 2026-12-26: the ones 00810's scaffold builds and checks by md5, with 00810 applied.
\ir ../00810/scaffold.sql
SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00810_apply_d7_sms_receipt.sql
RESET SESSION AUTHORIZATION;

INSERT INTO public.platform_config (key, value) VALUES ('business_notification_email', '"ops@example.invalid"')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
