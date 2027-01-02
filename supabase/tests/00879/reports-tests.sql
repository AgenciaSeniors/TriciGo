-- What TriciGo earned, after giving something back to a business. ../00875/helpers.sql: a shipment of 1,185 CUP, 1,007 for its
-- driver and 178 of commission; with 300 of waiting, 1,485, 1,262 and 223, and the 300 pending.
\ir ../00875/helpers.sql
-- The three reports, and what the account of the commissions has.
CREATE FUNCTION rehearsal.earned() RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ', e.earnings_today || '/' || e.earnings_this_week || '/' || e.earnings_this_month, d.commission_today || '/' || d.total_revenue_today,
    public._team_digest_totals((now() AT TIME ZONE public.cuba_tz())::date) #>> '{money,commission}', e.platform_balance)
  FROM public.get_platform_earnings() e, public.get_admin_dashboard_metrics() d $$;
DO $tests$
DECLARE
  s    text := ' ;; ';
  e_   text := 'AS e0000000-0000-4000-8000-000000000005 ;; ';
  done text := 'SELECT rehearsal.done()' || s;
  wait text := 'SELECT rehearsal.done(1, 300)' || s;
  earned text := 'SELECT rehearsal.earned()';
BEGIN
  PERFORM rehearsal.t('P1 nothing was given back: as before', NULL, NULL, done || e_ || earned, '178/178/178 178/178 178 178');
  PERFORM rehearsal.t('P2 200 went back to the business', NULL, NULL, done || e_ || 'SELECT rehearsal.fix(200, 1185)' || s || earned, '-22/-22/-22 -22/-22 -22 -22');
  PERFORM rehearsal.t('P3 in two corrections: the commission is counted once', NULL, NULL, done || e_ || 'SELECT rehearsal.fix(150, 1185)' || s || 'SELECT rehearsal.fix(50, 1035, 2)' || s || earned,
    '-22/-22/-22 -22/-22 -22 -22');
  PERFORM rehearsal.t('P4 what was only forgiven is not taken twice', NULL, NULL, wait || e_ || 'SELECT rehearsal.fix(300, 1485)' || s || earned, '-77/-77/-77 -77/-77 -77 -77');
  PERFORM rehearsal.t('P5 part forgiven and part given back', NULL, NULL, wait || e_ || 'SELECT rehearsal.fix(400, 1485)' || s || earned, '-177/-177/-177 -177/-177 -177 -177');
  PERFORM rehearsal.t('P6 only from the shipment that was corrected', NULL, NULL, done || 'SELECT rehearsal.done(2)' || s || e_ || 'SELECT rehearsal.fix(200, 1185)' || s || earned,
    '156/156/156 156/156 156 156');
END
$tests$;
