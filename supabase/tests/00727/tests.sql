-- Checks of the rehearsal of 00727. run.sh applies the migration twice, so T1 also
-- proves the second pass leaves the seeded value alone.
DO $t$
DECLARE
  v jsonb;
  n int;
BEGIN
  SELECT value INTO v FROM public.platform_config WHERE key = 'sms_routes';
  IF v IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 the migration seeds sms_routes', NULL);
  ELSIF v <> '{"default": ["d7", "digits"], "+536": ["digits", "d7"]}'::jsonb THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 +536 goes to Digits first and every other number to D7 first', v::text);
  END IF;

  SELECT count(*) INTO n FROM public.platform_config;
  IF n <> 2 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 the migration adds one row and touches nothing else', n::text);
  END IF;
END
$t$;
