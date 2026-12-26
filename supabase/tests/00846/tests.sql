-- Checks of the 00846 rehearsal (../00845/helper.sql has rehearsal.t()). The prices are in fare-cases.json.
-- The rest quotes a triciclo, whose price does not depend on the hour here: its band at night is removed.
DO $tests$
DECLARE
  ana  text := 'a0000000-0000-4000-8000-000000000001'; cora text := 'c0000000-0000-4000-8000-000000000003';
  dani text := 'd0000000-0000-4000-8000-000000000004'; eva  text := 'e0000000-0000-4000-8000-000000000005';
  a text := 'aaaaaaaa-0000-4000-8000-00000000000a'; b text := 'bbbbbbbb-0000-4000-8000-00000000000b';
  s text := ' ;; ';
  q text := 'SELECT public.issue_business_quote(%L, %L, %L, 23.13, -82.38, 23.14, -82.36, 6400, 700, ''osrm'')';
  tri text := format(q, cora, a, 'triciclo_basico');
  yes text := 'SELECT fare_cup || ''/'' || surge_multiplier || ''/'' || distance_m || ''/'' || duration_s || ''/'' || route_source || ''/'' || (expires_at - created_at) || ''/'' || (requested_by = ''' || cora || ''') || ''/'' || (ride_id IS NULL) FROM public.business_quotes';
  field text := 'SELECT ''%s'' || (x->>''%s'') FROM (SELECT public.issue_business_quote(%L, %L, ''triciclo_basico'', 23.13, -82.38, 23.14, -82.36, 6400, 700, ''osrm'') AS x) y';
  c record;
BEGIN
  FOR c IN SELECT * FROM rehearsal_cases LOOP
    PERFORM rehearsal.t('P' || c.n || ' ' || c.name, NULL, 'service_role', format(
      'INSERT INTO public.platform_config (key, value) VALUES (''weather_surge_multiplier'', %L) RETURNING 1 ;; SELECT fare_cup::text FROM public._business_quote_fare(%L, %s, %s, %L)',
      c.surge, c.service, c.distance_m, c.duration_s, c.at), c.fare::text);
  END LOOP;
  DELETE FROM public.pricing_rules WHERE service_type = 'triciclo_basico';

  -- ── The quote ──
  PERFORM rehearsal.t('Q1 an employee gets one, for ten minutes', NULL, 'service_role', tri || s || yes, '1896/1/6400/700/osrm/00:10:00/true/true');
  PERFORM rehearsal.t('Q2 an admin of the business too', NULL, 'service_role', format(field, '', 'fare_cup', ana, a), '1896');
  PERFORM rehearsal.t('Q3 it says that the money is enough', NULL, 'service_role', format(field, '', 'enough_funds', cora, a), 'true');
  PERFORM rehearsal.t('Q4 or that it is not', NULL, 'service_role',
    'UPDATE public.wallet_accounts SET balance = 1895 WHERE corporate_account_id IS NOT NULL RETURNING 1' || s || format(field, '', 'enough_funds', cora, a), 'false');
  PERFORM rehearsal.t('Q5 without ever saying how much there is', NULL, 'service_role',
    'SELECT string_agg(k, '','' ORDER BY k COLLATE "C") FROM jsonb_object_keys((' || tri || ')) k', 'distance_m,duration_s,enough_funds,expires_at,fare_cup,quote_id,surge_multiplier');
  PERFORM rehearsal.t('Q6 the job takes the unused ones a day after they expire, of any business; the used and the recent stay', NULL, NULL,
    tri || s || tri || s || tri || s || 'UPDATE public.business_quotes SET expires_at = now() - interval ''25 hours'' WHERE id IN (SELECT id FROM public.business_quotes LIMIT 2) RETURNING 1' || s ||
    format('WITH r AS (INSERT INTO public.rides (customer_id, payment_method, estimated_fare_cup) VALUES (%L, ''cash'', 1) RETURNING id) UPDATE public.business_quotes SET ride_id = r.id FROM r WHERE business_quotes.id = (SELECT id FROM public.business_quotes WHERE expires_at < now() LIMIT 1) RETURNING 1', cora) || s ||
    (SELECT command || ' RETURNING 1' FROM cron.job WHERE jobname = 'prune-business-quotes') || s || 'SELECT count(*) || ''/'' || count(ride_id) FROM public.business_quotes', '2/1');
  PERFORM rehearsal.t('Q7 a quote pays for one shipment', NULL, NULL, tri || s || tri || s ||
    format('INSERT INTO public.rides (id, customer_id, payment_method, estimated_fare_cup) VALUES (%L, %L, ''cash'', 1) RETURNING 1', dani, cora) || s ||
    format('UPDATE public.business_quotes SET ride_id = %L RETURNING 1', dani), '23505:business_quotes_ride_id_key');

  -- ── Who may ask ──
  PERFORM rehearsal.t('W1 somebody else cannot', NULL, 'service_role', format(q, dani, a, 'triciclo_basico'), 'P0001:not_business_member');
  PERFORM rehearsal.t('W2 nor TriciGo staff who does not belong', NULL, 'service_role', format(q, eva, a, 'triciclo_basico'), 'P0001:not_business_member');
  PERFORM rehearsal.t('W3 and a company that does not exist answers the same', NULL, 'service_role', format(q, dani, dani, 'triciclo_basico'), 'P0001:not_business_member');
  PERFORM rehearsal.t('W4 nor an employee who left', NULL, NULL, format('UPDATE public.corporate_employees SET is_active = false WHERE user_id = %L RETURNING 1', cora) || s || tri, 'P0001:not_business_member');
  PERFORM rehearsal.t('W5 nor a blocked account', NULL, NULL, format('UPDATE public.users SET is_active = false WHERE id = %L RETURNING 1', cora) || s || tri, 'P0001:not_business_member');
  PERFORM rehearsal.t('W6 nor a company out of the pilot', NULL, 'service_role', format(q, dani, b, 'triciclo_basico'), 'P0001:business_not_in_pilot');
  PERFORM rehearsal.t('W7 nor a suspended one', NULL, NULL, format('UPDATE public.corporate_accounts SET status = ''suspended'' WHERE id = %L RETURNING 1', a) || s || tri, 'P0001:corporate_not_approved');
  PERFORM rehearsal.t('W8 nor one that does not pay shipments', NULL, NULL, format('UPDATE public.corporate_accounts SET allowed_service_types = ''{auto_standard}'' WHERE id = %L RETURNING 1', a) || s || tri, 'P0001:corporate_service_type_not_allowed');
  PERFORM rehearsal.t('W9 one that pays them does, whatever the vehicle', NULL, NULL,
    format('UPDATE public.corporate_accounts SET allowed_service_types = ''{mensajeria}'' WHERE id = %L RETURNING 1', a) || s || format(field, '', 'fare_cup', cora, a), '1896');

  -- ── The vehicle ──
  PERFORM rehearsal.t('V1 a service that is off has no price', NULL, 'service_role', format(q, cora, a, 'auto_confort'), 'P0001:service_not_available');
  PERFORM rehearsal.t('V2 nor one that carries no parcels', NULL, NULL, 'UPDATE public.service_type_configs SET slug = ''moto_deportiva'' WHERE slug = ''moto_standard'' RETURNING 1' || s || format(q, cora, a, 'moto_deportiva'), 'P0001:service_not_available');
  PERFORM rehearsal.t('V3 nor an invented one', NULL, 'service_role', format(q, cora, a, 'cohete'), 'P0001:service_not_available');
  PERFORM rehearsal.t('V4 the bicycle, not before it opens', NULL, NULL, 'UPDATE public.service_type_configs SET slug = ''bicicleta_envio'' WHERE slug = ''triciclo_basico'' RETURNING 1' || s || format(q, cora, a, 'bicicleta_envio'), 'P0001:service_not_available');
  PERFORM rehearsal.t('V5 and then yes', NULL, NULL, 'UPDATE public.service_type_configs SET slug = ''bicicleta_envio'' WHERE slug = ''triciclo_basico'' RETURNING 1' || s ||
    'INSERT INTO public.platform_config (key, value) VALUES (''bicicleta_public'', ''true'') RETURNING 1' || s || format(q, cora, a, 'bicicleta_envio') || s || 'SELECT fare_cup::text FROM public.business_quotes', '1896');
  PERFORM rehearsal.t('V6 a route nobody can drive is refused', NULL, 'service_role',
    format('SELECT public.issue_business_quote(%L, %L, ''triciclo_basico'', 23.13, -82.38, 23.14, -82.36, 0, 700, ''osrm'')', cora, a), '23514:business_quotes_distance_m_check');
  PERFORM rehearsal.t('V7 and so is a distance no router measured', NULL, 'service_role',
    format('SELECT public.issue_business_quote(%L, %L, ''triciclo_basico'', 23.13, -82.38, 23.14, -82.36, 6400, 700, ''estimate'')', cora, a), '23514:business_quotes_route_source_check');

  -- ── Nobody but the server ──
  PERFORM rehearsal.t('A1 an employee cannot name their own distance', cora, 'authenticated', tri, '42501:permission denied for function issue_business_quote');
  PERFORM rehearsal.t('A2 nor write a quote', cora, 'authenticated', 'INSERT INTO public.business_quotes (fare_cup) VALUES (1) RETURNING 1', '42501:permission denied for table business_quotes');
  PERFORM rehearsal.t('A3 nor read them', ana, 'authenticated', 'SELECT count(*)::text FROM public.business_quotes', '42501:permission denied for table business_quotes');
  PERFORM rehearsal.t('A4 the publishable key neither', NULL, 'anon', tri, '42501:permission denied for function issue_business_quote');
END
$tests$;
