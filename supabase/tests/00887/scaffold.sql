-- Scaffold of the rehearsal of 00887: sms_deliveries and otp_codes as production has them on 2027-01-02.
-- 00869's scaffold (the stubs, sms_deliveries and its watchdogs, built with their migrations), 00869, and
-- the column that 00881 gives to otp_codes.
\ir ../00869/scaffold.sql
SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00869_digits_sms_receipts.sql
ALTER TABLE public.otp_codes ADD COLUMN IF NOT EXISTS sent_through text;
GRANT ALL ON public.otp_codes TO anon, authenticated, service_role;
RESET SESSION AUTHORIZATION;
