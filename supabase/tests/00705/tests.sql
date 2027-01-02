-- Checks of the rehearsal of 00705. run.sh applies the migration twice, so T1 also
-- proves the second pass leaves the seeded value alone.
DO $t$
DECLARE
  v jsonb;
  n int;
BEGIN
  SELECT value INTO v FROM public.platform_config WHERE key = 'sms_otp_paused';
  IF v IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 the migration seeds sms_otp_paused', NULL);
  ELSIF v <> 'false'::jsonb THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 sms_otp_paused starts as the jsonb boolean false', v::text);
  END IF;

  SELECT count(*) INTO n FROM public.platform_config;
  IF n <> 2 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 the migration adds one row and touches nothing else', n::text);
  END IF;
END
$t$;
