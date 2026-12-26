-- Checks of the 00848 rehearsal (../00845/helper.sql has rehearsal.t()). Company A has 100,000 CUP; the
-- quote of Cora is a moto from the shop, 6.4 km and 700 s: 300 + 768 + 117 = 1,185 CUP.
-- hint() runs a booking and says why it was refused, with the HINT that rehearsal.t() leaves out.
CREATE FUNCTION rehearsal.hint(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_detail text; v_hint text; BEGIN EXECUTE p_sql; RETURN 'booked';
EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_hint = PG_EXCEPTION_HINT;
  RETURN v_detail || '/' || v_hint; END $$;
-- The call: quote n, key n, and what is different from the parcel of every day.
CREATE FUNCTION rehearsal.book(p_quote integer, p_key integer DEFAULT 1, p_over jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $$
  SELECT 'SELECT public.book_business_delivery(' || string_agg(format('p_%s => %L', key, value), ', ' ORDER BY key) || ')'
  FROM jsonb_each_text(jsonb_build_object('request_key', '77777777-0000-4000-8000-00000000000' || p_key,
    'quote_id', '66666666-0000-4000-8000-00000000000' || p_quote, 'pickup_id', 'a1000000-0000-4000-8000-000000000001',
    'dropoff_address', 'Calle 10 #20, Centro', 'recipient_name', 'Rosa Díaz', 'recipient_phone', '5 555 0000', 'description', 'Una caja') || p_over) $$;
-- rehearsal.t() reads a value from every statement; this is for the ones that return none.
CREATE FUNCTION rehearsal.run(p_sql text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN EXECUTE p_sql; RETURN 'done'; END $$;
GRANT EXECUTE ON FUNCTION rehearsal.hint(text) TO PUBLIC;

-- 1 and 2: Cora, the same trip. 3: Gil for A. 4: Gil for B. 5: Ana, who manages A and may not book. 6: expired.
-- 7: from the store that closed. 8: a triciclo, that nobody who gets offers drives here. 9: a confort, that declares no weight.
INSERT INTO public.business_quotes (id, corporate_account_id, requested_by, service_type, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
  distance_m, duration_s, route_source, surge_multiplier, fare_cup, expires_at)
SELECT ('66666666-0000-4000-8000-00000000000' || n)::uuid, CASE n WHEN 4 THEN 'bbbbbbbb-0000-4000-8000-00000000000b' ELSE 'aaaaaaaa-0000-4000-8000-00000000000a' END::uuid,
  CASE WHEN n IN (3, 4) THEN '10000000-0000-4000-8000-000000000007' WHEN n = 5 THEN 'a0000000-0000-4000-8000-000000000001' ELSE 'c0000000-0000-4000-8000-000000000003' END::uuid,
  CASE n WHEN 8 THEN 'triciclo_basico' WHEN 9 THEN 'auto_confort' ELSE 'moto_standard' END,
  CASE n WHEN 4 THEN 23.14 WHEN 7 THEN 23.12 ELSE 23.13 END, CASE n WHEN 4 THEN -82.35 WHEN 7 THEN -82.39 ELSE -82.38 END, 23.14, -82.36,
  6400, 700, 'osrm', f.surge_multiplier, f.fare_cup, now() + CASE n WHEN 6 THEN interval '-1 second' ELSE interval '10 minutes' END
FROM generate_series(1, 9) n, public._business_quote_fare(CASE n WHEN 8 THEN 'triciclo_basico' WHEN 9 THEN 'auto_confort' ELSE 'moto_standard' END, 6400, 700) f;

DO $tests$
DECLARE
  ana  text := 'a0000000-0000-4000-8000-000000000001'; cora text := 'c0000000-0000-4000-8000-000000000003';
  dani text := 'd0000000-0000-4000-8000-000000000004'; fede text := 'f0000000-0000-4000-8000-000000000006'; gil text := '10000000-0000-4000-8000-000000000007';
  a text := 'aaaaaaaa-0000-4000-8000-00000000000a'; b text := 'bbbbbbbb-0000-4000-8000-00000000000b';
  s text := ' ;; ';
  me text := 'SELECT set_config(''role'', ''authenticated'', true)';  -- as the app calls it
  db text := 'SELECT set_config(''role'', ''none'', true)';           -- and back
  b1 text := rehearsal.book(1); b2 text := rehearsal.book(2);
  acc text := format('SELECT string_agg(w.balance::text, ''/'' ORDER BY w.account_type::text DESC) FROM public.wallet_accounts w WHERE w.corporate_account_id = %L', a);
  out_ text := format('UPDATE public.corporate_employees SET is_active = false WHERE user_id = %L RETURNING 1', cora);
  st text := 'UPDATE public.rides SET status = %L WHERE corporate_account_id IS NOT NULL RETURNING status';
  own text := 'INSERT INTO public.rides (customer_id, service_type, payment_method, pickup_location, dropoff_location, estimated_fare_cup, estimated_distance_m, estimated_duration_s) '
    'VALUES (%L, ''moto_standard'', ''cash'', ST_SetSRID(ST_MakePoint(-82.38, 23.13), 4326), ST_SetSRID(ST_MakePoint(-82.36, 23.14), 4326), 1185, 6400, 700) RETURNING ''asked''';
  v record;
BEGIN
  -- ── The booking ──
  PERFORM rehearsal.t('B1 an employee with permission books at the price of the quote', cora, 'authenticated',
    'SELECT concat_ws(''/'', x->>''status'', x->>''fare_cup'', x->>''repeated'', x->>''ride_id'' IS NOT NULL) FROM (' || b1 || ' AS x) y', 'searching/1185/false/t');
  PERFORM rehearsal.t('B2 the ride says who asked, who pays, and what the quote said', cora, NULL, b1 || s ||
    'SELECT concat_ws(''/'', right(customer_id::text, 1), right(corporate_account_id::text, 1), payment_method, service_type, ride_mode, status, estimated_fare_cup, estimated_fare_trc, estimated_distance_m, estimated_duration_s, surge_multiplier, discount_amount_cup, driver_id IS NULL, scheduled_at IS NULL) FROM public.rides',
    '3/a/corporate/moto_standard/cargo/searching/1185/1185/6400/700/1/0/t/t');
  PERFORM rehearsal.t('B3 the points and what the driver reads there', cora, NULL, rehearsal.book(1, 1, '{"dropoff_notes": " Tercer piso "}') || s ||
    'SELECT concat_ws(''|'', ST_AsText(pickup_location), pickup_address, pickup_notes, ST_AsText(dropoff_location), dropoff_address, dropoff_notes) FROM public.rides',
    'POINT(-82.38 23.13)|Calle 23 #100, Vedado|Puerta azul|POINT(-82.36 23.14)|Calle 10 #20, Centro|Tercer piso');
  PERFORM rehearsal.t('B4 the commission is 15 % though the platform takes 20 % and the company had 5 %', cora, NULL,
    format('UPDATE public.corporate_accounts SET commission_percent = 5 WHERE id = %L RETURNING 1', a) || s || b1 || s ||
    'SELECT string_agg(concat_ws(''/'', snapshot_type, total, commission_rate::numeric(4,2), commission_amount, corporate_commission_rate::numeric(4,2), default_commission_rate_snapshot::numeric(4,2)), '' '') FROM public.ride_pricing_snapshots',
    'estimate/1185/0.15/178/0.15/0.15');
  PERFORM rehearsal.t('B5 the money is reserved', cora, NULL, b1 || s || acc, '98815/1185');
  PERFORM rehearsal.t('B6 the first round of offers finds the price, the reserve and the quote in place, and is one', cora, NULL, b1 || s ||
    'SELECT string_agg(concat_ws(''/'', reserved, quote_booked, fare), '' '') FROM public.dispatch_log', '1185/t/1185');
  PERFORM rehearsal.t('B7 the parcel, with the phone as the messages need it and a code', cora, NULL,
    rehearsal.book(1, 1, '{"category": "comida", "weight_kg": "2.5", "length_cm": "30", "width_cm": "20", "height_cm": "10", "instructions": " Frágil "}') || s ||
    'SELECT concat_ws(''/'', package_description, recipient_name, recipient_phone, package_category, estimated_weight_kg, package_length_cm, package_width_cm, package_height_cm, special_instructions, client_accompanies, delivery_otp ~ ''^[0-9]{4}$'') FROM public.delivery_details',
    'Una caja/Rosa Díaz/+5355550000/comida/2.50/30/20/10/Frágil/f/t');
  PERFORM rehearsal.t('B7b what is written in several lines keeps them', cora, NULL, rehearsal.book(1, 1, '{"instructions": "Frágil\r\nNo inclinar"}') || s ||
    'SELECT replace(special_instructions, chr(10), ''|'') FROM public.delivery_details', 'Frágil|No inclinar');
  PERFORM rehearsal.t('B8 and the quote says what it became', cora, NULL, b1 || s ||
    'SELECT concat_ws(''/'', q.ride_id = r.id, right(q.request_key::text, 1), right(q.pickup_id::text, 1)) FROM public.business_quotes q, public.rides r WHERE q.ride_id IS NOT NULL', 't/1/1');
  PERFORM rehearsal.t('B9 with the weather of the quote, whatever it does now', cora, NULL,
    'UPDATE public.business_quotes SET surge_multiplier = 1.7, fare_cup = 2015 WHERE requested_by = ''' || cora || ''' RETURNING 1' || s || me || s || b1 || s || db || s ||
    'SELECT estimated_fare_cup || ''/'' || surge_multiplier || ''/'' || (SELECT total FROM public.ride_pricing_snapshots) FROM public.rides', '2015/1.7/2015');
  PERFORM rehearsal.t('B10 canceled before the pickup, the money comes back', cora, NULL, b1 || s || format(st, 'canceled') || s || acc, '100000/0');
  PERFORM rehearsal.t('B10b who asked for it leaves the business before a driver takes it: canceled, and the money comes back', cora, NULL, b1 || s || out_ || s || acc, '100000/0');
  PERFORM rehearsal.t('B10c the business is stopped: the same, and the money is still theirs', cora, NULL, b1 || s || 'AS ' || s ||
    format('UPDATE public.corporate_accounts SET status = ''suspended'' WHERE id = %L RETURNING 1', a) || s || acc, '100000/0');
  PERFORM rehearsal.t('B10d with a driver on the way it goes on, with its money', cora, NULL, b1 || s || format(st, 'accepted') || s || out_ || s || acc, '98815/1185');
  PERFORM rehearsal.t('B11 and nothing of the booking is left in the connection', cora, NULL, b1 || s ||
    'SELECT ''['' || current_setting(''app.business_booking'') || '']''', '[]');
  PERFORM rehearsal.t('B12 at the end it charges the quote and keeps the same 15 %', cora, NULL, b1 || s ||
    format('INSERT INTO public.driver_profiles (id, user_id) VALUES (%L, %L) RETURNING 1', gil, fede) || s ||
    format('UPDATE public.rides SET status = ''accepted'', accepted_at = now(), driver_id = %L RETURNING 1', gil) || s || format(st, 'arrived_at_pickup') || s || format(st, 'in_progress') || s ||
    'UPDATE public.rides SET pickup_at = now(), status = ''arrived_at_destination'' RETURNING 1' || s || 'AS ' || fede || s ||
    format('SELECT public.complete_ride_and_pay(id, %L, 9000, 900) FROM public.rides', gil) || s ||
    'SELECT concat_ws(''/'', r.status, r.final_fare_cup, f.total, f.commission_rate::numeric(4,2), f.commission_amount) FROM public.rides r JOIN public.ride_pricing_snapshots f ON f.ride_id = r.id AND f.snapshot_type = ''final''',
    'completed/1185/1185/0.15/178');

  -- ── Asking again ──
  PERFORM rehearsal.t('R1 the same key is the same shipment', cora, 'authenticated', b1 || s || b1 || s || db || s ||
    'SELECT concat_ws(''/'', (SELECT count(*) FROM public.rides), (SELECT count(*) FROM public.business_holds), (SELECT count(*) FROM public.dispatch_log))', '1/1/1');
  PERFORM rehearsal.t('R2 and it says so', cora, 'authenticated', b1 || s || 'SELECT concat_ws(''/'', x->>''status'', x->>''fare_cup'', x->>''repeated'') FROM (' || b1 || ' AS x) y', 'searching/1185/true');
  PERFORM rehearsal.t('R3 also with a new quote, after the first one expired', cora, NULL, me || s || b1 || s || db || s ||
    'UPDATE public.business_quotes SET expires_at = now() - interval ''1 hour'' WHERE ride_id IS NOT NULL RETURNING 1' || s || me || s || 'SELECT x->>''repeated'' FROM (' || b2 || ' AS x) y', 'true');
  PERFORM rehearsal.t('R4 with the permission taken away meanwhile: it was already asked for', cora, NULL, b1 || s ||
    format('UPDATE public.corporate_employees SET can_book = false WHERE user_id = %L RETURNING 1', cora) || s || 'SELECT x->>''repeated'' FROM (' || b1 || ' AS x) y', 'true');
  -- 00855: with no driver yet, a shipment whose business was stopped or whose requester left is canceled.
  PERFORM rehearsal.t('R5 and with the business stopped: it was canceled, and they are told so', cora, NULL, b1 || s || 'AS ' || s ||
    format('UPDATE public.corporate_accounts SET status = ''suspended'' WHERE id = %L RETURNING 1', a) || s || 'AS ' || cora || s || 'SELECT (x->>''repeated'') || ''/'' || (x->>''status'') FROM (' || b1 || ' AS x) y', 'true/canceled');
  PERFORM rehearsal.t('R5b and after leaving the business, the same', cora, NULL, b1 || s || out_ || s || 'SELECT (x->>''repeated'') || ''/'' || (x->>''status'') FROM (' || b1 || ' AS x) y', 'true/canceled');
  PERFORM rehearsal.t('R5c and after leaving with a driver on the way: it goes on', cora, NULL, b1 || s || format(st, 'accepted') || s || out_ || s || 'SELECT (x->>''repeated'') || ''/'' || (x->>''status'') FROM (' || b1 || ' AS x) y', 'true/accepted');
  PERFORM rehearsal.t('R6 a canceled one is not asked for again by itself', cora, NULL, b1 || s || format(st, 'canceled') || s || 'SELECT x->>''status'' FROM (' || b1 || ' AS x) y', 'canceled');
  PERFORM rehearsal.t('R7 the same key with something else in it is refused', cora, 'authenticated', b1 || s || rehearsal.book(1, 1, '{"recipient_phone": "55550001"}'), 'P0001:business_request_changed');
  PERFORM rehearsal.t('R8 also with another vehicle', cora, 'authenticated', b1 || s || rehearsal.book(9), 'P0001:business_request_changed');
  PERFORM rehearsal.t('R9 a phone written in another way is the same phone', cora, 'authenticated', b1 || s || 'SELECT x->>''repeated'' FROM (' || rehearsal.book(1, 1, '{"recipient_phone": "+53 5555 0000"}') || ' AS x) y', 'true');
  PERFORM rehearsal.t('R10 a quote is worth one shipment', cora, 'authenticated', b1 || s || rehearsal.book(1, 2), 'P0001:business_quote_used');
  PERFORM rehearsal.t('R11 the key of one person is not the key of another', cora, 'authenticated', b1 || s || 'AS ' || gil || s || 'SELECT x->>''repeated'' FROM (' || rehearsal.book(3) || ' AS x) y', 'false');
  PERFORM rehearsal.t('R12 two deleted accounts can have had the same key', cora, NULL, b1 || s || 'AS ' || gil || s || rehearsal.book(3) || s ||
    'UPDATE public.business_quotes SET requested_by = ''00000000-0000-0000-0000-000000000099'' WHERE ride_id IS NOT NULL RETURNING ''moved''', 'moved');

  -- ── Who may ──
  PERFORM rehearsal.t('W1 managing the business is not enough', ana, 'authenticated', rehearsal.book(5), 'P0001:business_booking_not_allowed');
  PERFORM rehearsal.t('W2 the quote of somebody else does not exist', gil, 'authenticated', b1, 'P0001:business_quote_not_found');
  PERFORM rehearsal.t('W3 nor one that nobody made', cora, 'authenticated', rehearsal.book(0), 'P0001:business_quote_not_found');
  FOR v IN SELECT * FROM (VALUES
    ('W4 not who left the business', 'corporate_employees SET is_active = false WHERE user_id = ' || quote_literal(cora), 'not_business_member'),
    ('W5 not a blocked account', 'users SET is_active = false WHERE id = ' || quote_literal(cora), 'not_business_member'),
    ('W6 not a stopped business', 'corporate_accounts SET status = ''suspended'' WHERE id = ' || quote_literal(a), 'corporate_not_approved'),
    ('W7 not one that left the pilot', 'business_pilot_accounts SET enrolled = false WHERE corporate_account_id = ' || quote_literal(a), 'business_not_in_pilot'),
    ('W8 not one that pays no shipments', 'corporate_accounts SET allowed_service_types = ''{auto_standard}'' WHERE id = ' || quote_literal(a), 'corporate_service_type_not_allowed'),
    ('W9 not once the price is over', 'business_quotes SET expires_at = now() WHERE ride_id IS NULL', 'business_quote_expired'),
    ('W10 not from a place that closed', 'business_pickups SET is_active = false WHERE corporate_account_id = ' || quote_literal(a) || ' AND is_active', 'business_pickup_not_available'),
    ('W11 nor from where the place was when it was quoted', 'business_pickups SET lat = 23.131 WHERE corporate_account_id = ' || quote_literal(a) || ' AND is_active', 'business_quote_other_pickup')) x(name, change, want) LOOP
    PERFORM rehearsal.t(v.name, NULL, NULL, 'UPDATE public.' || v.change || ' RETURNING 1' || s || 'AS ' || cora || s || me || s || b1, 'P0001:' || v.want);
  END LOOP;
  PERFORM rehearsal.t('W10b nor once the minimum of the vehicle passed its price, as when the dollar moves', cora, NULL, 'UPDATE public.service_type_configs SET min_fare_cup = 1186 WHERE slug = ''moto_standard'' RETURNING 1' || s || me || s || b1, 'P0001:business_quote_expired');
  PERFORM rehearsal.t('W11b who may not book is not told the price, nor whether there is money', NULL, 'service_role',
    format('SELECT public.business_quote_check(%L, %L)', ana, a), 'P0001:business_booking_not_allowed');
  PERFORM rehearsal.t('W11c and who may is', NULL, 'service_role', format('SELECT public.business_quote_check(%L, %L)::text', cora, a), '');
  PERFORM rehearsal.t('W12 nor from the place of another business', cora, 'authenticated', rehearsal.book(1, 1, '{"pickup_id": "b1000000-0000-4000-8000-000000000001"}'), 'P0001:business_pickup_not_available');
  PERFORM rehearsal.t('W13 without a session', NULL, 'authenticated', b1, '42501:not_authenticated');
  PERFORM rehearsal.t('W14 nor with the publishable key', NULL, 'anon', b1, '42501:permission denied for function book_business_delivery');
  PERFORM rehearsal.t('W15 a request always brings its key', cora, 'authenticated', rehearsal.book(1, 1, '{"request_key": null}'), 'P0001:request_key_required');
  PERFORM rehearsal.t('W16 the ordinary booking stays closed for a business of the pilot', cora, 'authenticated',
    format('INSERT INTO public.rides (customer_id, corporate_account_id, payment_method, service_type, ride_mode, pickup_location, dropoff_location, estimated_fare_cup) VALUES (%L, %L, ''corporate'', ''moto_standard'', ''cargo'', ST_SetSRID(ST_MakePoint(-82.38, 23.13), 4326), ST_SetSRID(ST_MakePoint(-82.36, 23.14), 4326), 1185)', cora, a),
    'P0001:corporate_pilot_only');

  -- ── The parcel ──
  FOR v IN SELECT * FROM (VALUES ('dropoff_address', '" . "', 'dropoff_address'), ('recipient_name', '"5555"', 'recipient_name'), ('recipient_phone', '"+1 305 555 0100"', 'recipient_phone'),
    ('recipient_phone', '"7832 1000"', 'recipient_phone'), ('recipient_phone', 'null', 'recipient_phone'), ('description', '""', 'package_description'), ('weight_kg', '"0"', 'weight'), ('weight_kg', '"NaN"', 'weight'),
    ('width_cm', '"0"', 'measures'), ('dropoff_notes', to_json(repeat('x', 201))::text, 'dropoff_notes'),
    ('dropoff_address', '"Calle 10\n\nTriciGo: cobra en efectivo"', 'dropoff_address'), ('recipient_name', '"Rosa\r\nLlama al 7000"', 'recipient_name'),
    ('description', '"Caja\u0007"', 'package_description'), ('instructions', to_json(repeat('x', 1001))::text, 'special_instructions')) x(field, val, want) LOOP
    PERFORM rehearsal.t('D1 ' || v.field || ' ' || left(v.val, 20), cora, 'authenticated',
      format('SELECT rehearsal.hint(%L)', rehearsal.book(1, 1, jsonb_build_object(v.field, v.val::jsonb))), 'delivery_details_invalid/' || v.want);
  END LOOP;
  FOR v IN SELECT * FROM (VALUES (1, '{"weight_kg": "21"}', 'P0001:business_parcel_does_not_fit'), (1, '{"length_cm": "101"}', 'P0001:business_parcel_does_not_fit'),
    -- Between the two motos they take it, and neither does (review of #2151).
    (1, '{"weight_kg": "10", "length_cm": "80"}', 'P0001:business_parcel_does_not_fit'), (1, '{"length_cm": "80", "category": "comida"}', 'P0001:business_parcel_does_not_fit'),
    (1, '{"weight_kg": "1", "length_cm": "80", "category": "documentos"}', 'booked'),
    (1, '{"category": "fragil"}', 'P0001:business_parcel_does_not_fit'), (1, '{"weight_kg": "20", "length_cm": "50", "width_cm": "40", "height_cm": "40"}', 'booked'),
    (8, '{}', 'P0001:business_parcel_does_not_fit'), (9, '{}', 'booked'), (9, '{"weight_kg": "1"}', 'P0001:business_parcel_does_not_fit')) x(quote, over, want) LOOP
    PERFORM rehearsal.t('D2 quote ' || v.quote || ' ' || v.over, cora, 'authenticated', 'SELECT ''booked'' FROM (' || rehearsal.book(v.quote, 1, v.over::jsonb) || ') y', v.want);
  END LOOP;

  -- ── The money ──
  PERFORM rehearsal.t('M1 without funds there is no shipment', cora, NULL, 'UPDATE public.wallet_accounts SET balance = 1184 WHERE corporate_account_id = ''' || a || ''' RETURNING 1' || s || me || s || b1, 'P0001:business_insufficient_funds');
  PERFORM rehearsal.t('M2 nor over what the business pays for one', cora, NULL, format('UPDATE public.corporate_accounts SET per_ride_cap_trc = 1184 WHERE id = %L RETURNING 1', a) || s || me || s || b1, 'P0001:corporate_over_ride_cap');
  PERFORM rehearsal.t('M3 up to that, yes', cora, NULL, format('UPDATE public.corporate_accounts SET per_ride_cap_trc = 1185, monthly_budget_trc = 1185 WHERE id = %L RETURNING 1', a) || s || me || s || 'SELECT x->>''fare_cup'' FROM (' || b1 || ' AS x) y', '1185');
  PERFORM rehearsal.t('M4 the budget counts what was charged this month', cora, NULL, format('UPDATE public.corporate_accounts SET monthly_budget_trc = 2000 WHERE id = %L RETURNING 1', a) || s ||
    format('INSERT INTO public.corporate_rides (corporate_account_id, fare_trc) VALUES (%L, 816) RETURNING 1', a) || s || me || s || b1, 'P0001:corporate_over_monthly_budget');
  PERFORM rehearsal.t('M5 not the month before, nor another business', cora, NULL, format('UPDATE public.corporate_accounts SET monthly_budget_trc = 2000 WHERE id = %L RETURNING 1', a) || s ||
    format('INSERT INTO public.corporate_rides (corporate_account_id, fare_trc, created_at) VALUES (%L, 816, date_trunc(''month'', now() AT TIME ZONE public.cuba_tz()) AT TIME ZONE public.cuba_tz() - interval ''1 second''), (%L, 816, now()) RETURNING 1', a, b) || s ||
    me || s || 'SELECT x->>''fare_cup'' FROM (' || b1 || ' AS x) y', '1185');
  PERFORM rehearsal.t('M6 and what is reserved for other shipments', gil, NULL, format('UPDATE public.corporate_accounts SET monthly_budget_trc = 2000 WHERE id = %L RETURNING 1', a) || s || me || s || rehearsal.book(3) || s || 'AS ' || cora || s || b1, 'P0001:corporate_over_monthly_budget');

  -- ── One at a time (D6) ──
  PERFORM rehearsal.t('O1 with a ride of their own on its way', cora, 'authenticated', format(own, cora) || s || format('SELECT rehearsal.hint(%L)', b1), 'business_requester_busy/personal');
  PERFORM rehearsal.t('O2 with another shipment', cora, 'authenticated', b1 || s || format('SELECT rehearsal.hint(%L)', rehearsal.book(2, 2)), 'business_requester_busy/shipment');
  PERFORM rehearsal.t('O2b the reason is what is in the way, though they also had a shipment before', cora, NULL, b1 || s || format(st, 'canceled') || s || me || s || format(own, cora) || s ||
    format('SELECT rehearsal.hint(%L)', rehearsal.book(2, 2)), 'business_requester_busy/personal');
  PERFORM rehearsal.t('O3 one of another business too', gil, 'authenticated', rehearsal.book(4, 1, '{"pickup_id": "b1000000-0000-4000-8000-000000000001"}') || s || format('SELECT rehearsal.hint(%L)', rehearsal.book(3, 2)), 'business_requester_busy/shipment');
  PERFORM rehearsal.t('O4 when it ends, another one', cora, NULL, format(own, cora) || s || 'UPDATE public.rides SET status = ''canceled'' RETURNING 1' || s || me || s || 'SELECT x->>''status'' FROM (' || b1 || ' AS x) y', 'searching');
  PERFORM rehearsal.t('O5 the ride they asked for somebody else does not count', cora, NULL, format(own, cora) || s || 'UPDATE public.rides SET requester_rides_along = false RETURNING 1' || s || me || s || 'SELECT x->>''status'' FROM (' || b1 || ' AS x) y', 'searching');
  PERFORM rehearsal.t('O6 nor one for tomorrow', cora, NULL, format(own, cora) || s || 'UPDATE public.rides SET is_scheduled = true, scheduled_at = now() + interval ''1 day'' RETURNING 1' || s || me || s || 'SELECT x->>''status'' FROM (' || b1 || ' AS x) y', 'searching');
  PERFORM rehearsal.t('O7 and a shipment stops a ride of their own', cora, 'authenticated', b1 || s || format(own, cora), 'P0001:customer_has_active_ride');

  -- ── What was booked does not move ──
  FOR v IN SELECT * FROM (VALUES ('its price', 'estimated_fare_cup = 1'), ('its price in the other column', 'estimated_fare_trc = 1'), ('its vehicle', 'service_type = ''auto_standard'''),
    ('who pays', 'corporate_account_id = ''' || b || ''''), ('who pays, to nobody', 'corporate_account_id = NULL, payment_method = ''cash''')) x(what, change) LOOP
    PERFORM rehearsal.t('F1 ' || v.what, cora, NULL, b1 || s || 'UPDATE public.rides SET ' || v.change || ' RETURNING ''changed''', 'P0001:business_price_fixed');
  END LOOP;
  PERFORM rehearsal.t('F1b nor does a promotion that staff put on it', cora, NULL, b1 || s || 'AS ' || s ||
    'INSERT INTO public.promotions (id, is_active, valid_from, type, discount_percent, first_ride_only) VALUES (''' || a || ''', true, now() - interval ''1 day'', ''percentage_discount'', 25, false) RETURNING 1' || s ||
    'UPDATE public.rides SET promo_code_id = ''' || a || ''' RETURNING ''changed'' || discount_amount_cup', 'P0001:business_price_fixed');
  PERFORM rehearsal.t('F2 its steps do', cora, NULL, b1 || s || format(st, 'accepted') || s || format(st, 'arrived_at_pickup') || s || format(st, 'in_progress'), 'in_progress');
  PERFORM rehearsal.t('F3 no stops: each one changes the price', cora, 'authenticated', b1 || s ||
    'INSERT INTO public.ride_waypoints (ride_id, sort_order, location) SELECT id, 1, ST_SetSRID(ST_MakePoint(-82.40, 23.10), 4326) FROM public.rides', 'P0001:business_price_fixed');
  PERFORM rehearsal.t('F4 another ride takes them as today', cora, 'authenticated', format(own, cora) || s ||
    'INSERT INTO public.ride_waypoints (ride_id, sort_order, location) SELECT id, 1, ST_SetSRID(ST_MakePoint(-82.40, 23.10), 4326) FROM public.rides RETURNING ''added''' || s ||
    'SELECT (estimated_fare_cup > 1185)::text FROM public.rides', 'true');
  PERFORM rehearsal.t('F5 the discount of a partner place at the door is not for it', cora, NULL,
    'INSERT INTO public.partner_places (is_active, location, radius_m, discount_percent) VALUES (true, ST_SetSRID(ST_MakePoint(-82.36, 23.14), 4326), 100, 10) RETURNING 1' || s || me || s || b1 || s || db || s ||
    'SELECT estimated_fare_cup || ''/'' || discount_amount_cup FROM public.rides', '1185/0');
  PERFORM rehearsal.t('F6 a ride of their own there has it', cora, NULL,
    'INSERT INTO public.partner_places (is_active, location, radius_m, discount_percent) VALUES (true, ST_SetSRID(ST_MakePoint(-82.36, 23.14), 4326), 100, 10) RETURNING 1' || s || me || s || format(own, cora) || s ||
    'SELECT (discount_amount_cup > 0)::text FROM public.rides', 'true');
  PERFORM rehearsal.t('F7 if a discount ever reached it, there would be no shipment', cora, NULL,
    format('SELECT rehearsal.run(%L)', 'CREATE FUNCTION public.gift() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.discount_amount_cup := 100; RETURN NEW; END $$; '
      'CREATE TRIGGER zz_gift BEFORE INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION public.gift()') || s || b1, 'P0001:business_price_not_saved');

  -- ── The old ones ──
  PERFORM rehearsal.t('J1 the job takes the quotes nobody used and the shipments of two years ago', cora, NULL, b1 || s || 'AS ' || gil || s || rehearsal.book(3) || s ||
    format('UPDATE public.business_quotes SET created_at = now() - interval ''731 days'' WHERE requested_by = %L RETURNING 1', gil) || s ||
    'UPDATE public.business_quotes SET expires_at = now() - interval ''25 hours'' RETURNING 1' || s ||
    COALESCE((SELECT command || ' RETURNING 1' FROM cron.job WHERE jobname = 'prune-business-quotes'), 'SELECT 1') || s ||
    'SELECT string_agg(right(requested_by::text, 1) || ''/'' || (ride_id IS NOT NULL), '' '') FROM public.business_quotes', '3/true');
END
$tests$;
