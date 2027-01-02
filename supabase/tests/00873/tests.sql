-- Checks of the 00873 rehearsal (../00845/helper.sql has rehearsal.t(), helpers.sql the rest).
\ir helpers.sql

DO $tests$
DECLARE
  ana  text := 'a0000000-0000-4000-8000-000000000001'; beto text := 'b0000000-0000-4000-8000-000000000002'; cora text := 'c0000000-0000-4000-8000-000000000003';
  dani text := 'd0000000-0000-4000-8000-000000000004'; eva text := 'e0000000-0000-4000-8000-000000000005'; fede text := 'f0000000-0000-4000-8000-000000000006';
  gil  text := '10000000-0000-4000-8000-000000000007'; olga text := '20000000-0000-4000-8000-000000000008'; hugo text := '30000000-0000-4000-8000-000000000009';
  a text := 'aaaaaaaa-0000-4000-8000-00000000000a';
  s text := ' ;; ';
  way    text := 'SELECT rehearsal.on_way()' || s;
  nobody text := way || 'SELECT rehearsal.nobody()' || s;
  door   text := way || 'AS ' || fede || s || 'SELECT public.driver_start_absence(rehearsal.ride(), 23.14, -82.36)::text' || s;
  money  text := 'SELECT rehearsal.money()';
  run    text := 'SELECT rehearsal.run()' || s;
  yes    text := 'SELECT public.authorize_business_return(rehearsal.ride(), 1185) ->> ''status''';
  staff  text := 'SELECT public.authorize_business_return(rehearsal.ride(), 1185, ''Nadie contesta'', %s) ->> ''status''';
  basis  text := 'SELECT basis FROM public.business_returns';
  state  text := 'SELECT state FROM public.business_parcels WHERE ride_id = rehearsal.ride()';
  moved  text;
  home   text;
  waited text := 'SELECT rehearsal.on_way()' || s || 'UPDATE public.service_type_configs SET per_wait_minute_rate_cup = 100 RETURNING 1' || s ||
    'UPDATE public.rides SET driver_arrived_at = pickup_at - interval ''30 minutes'' WHERE id = rehearsal.ride() RETURNING 1' || s;  -- 2,000 CUP
  full_  text := 'SELECT rehearsal.has(10000)' || s;
  second text := 'SELECT rehearsal.book(2)';
  sure   text := format('SELECT d.owed_cup || ''/'' || d.committed_cup || ''/'' || d.blocked FROM public._business_pending(%L) d', a);
  shop   text := 'SELECT rehearsal.at_shop()' || s;
  gone   text := 'UPDATE public.rides SET status = ''canceled'', canceled_at = now() WHERE id = rehearsal.ride() RETURNING 1' || s;
  argued text := 'INSERT INTO public.ride_disputes (ride_id, status) VALUES (rehearsal.%s, %L) RETURNING 1' || s;
  closed text := 'SELECT count(*)::text FROM public.business_order_blocks';
  failed text := 'SELECT public._business_return_give_back((SELECT id FROM public.business_returns), ''No se pudo'')::text' || s;
  took   text;
  year_  text := 'UPDATE public.business_parcels SET state_since = now() - interval ''366 days'' RETURNING 1' || s || 'SELECT public.prune_business_parcel_events()' || s;
  trail  text := 'SELECT count(DISTINCT ride_id)::text FROM public.business_parcel_events';
  quote  text := 'SELECT concat_ws(''/'', q ->> ''fare_cup'', q ->> ''uncovered_cup'', q ->> ''owed_cup'', q ->> ''committed_cup'', q ->> ''limit_cup'', q ->> ''missing_cup'') FROM public.get_business_return_quote(rehearsal.ride()) q';
  pending text := format('SELECT concat_ws(''/'', q ->> ''owed_cup'', q ->> ''committed_cup'', q ->> ''limit_cup'', q ->> ''blocked'', jsonb_array_length(q -> ''lines'')) FROM public.get_business_pending(%L) q', a);
  pay    text := format('SELECT public.pay_business_pending(%L, %%s, ''55555555-0000-4000-8000-00000000000%%s'') ->> ''owed_cup''', a);
  limit_ text := format('SELECT public.admin_set_business_pending_limit(%L, %%s, ''Acordado con el negocio'') ->> ''changed''', a);
  held   text := 'SELECT public.admin_update_business_parcel(rehearsal.ride(), ''support'', ''held'', ''Llévalo al local de TriciGo en Línea'', ''Sin saldo para volver'') ->> ''state''';
BEGIN
  moved := nobody || 'AS ' || ana || s || yes || s || run;
  home  := moved || 'SELECT rehearsal.deliver(rehearsal.back())' || s || 'AS ' || s;
  took  := nobody || 'SELECT rehearsal.minutes_ago(30)' || s || run || 'AS ' || olga || s ||
    'SELECT public.admin_take_business_parcel(rehearsal.ride(), ''support'', ''Lo tiene Marta'')::text' || s || 'AS ' || s;

  -- ── At the door ──
  PERFORM rehearsal.t('D1 what the driver reads at the door', NULL, NULL, door || 'SELECT (public.get_driver_parcel(rehearsal.ride()) - ''ride_id'')::text',
    '{"kind": "delivery", "state": "at_door", "wait_left_s": 300, "instructions": null, "contacts_needed": 2, "failed_contacts": 0, "driver_share_cup": 1007}');
  PERFORM rehearsal.t('D2 far from the door', NULL, NULL, way || 'AS ' || fede || s || 'SELECT public.driver_start_absence(rehearsal.ride(), 23.13, -82.38)::text', 'P0001:parcel_too_far');
  PERFORM rehearsal.t('D3 without a position', NULL, NULL, way || 'AS ' || fede || s || 'SELECT public.driver_start_absence(rehearsal.ride(), NULL, NULL)::text', 'P0001:parcel_no_position');
  PERFORM rehearsal.t('D4 without a position, but the trail of this ride went there', NULL, NULL, way ||
    format('INSERT INTO public.ride_location_events (ride_id, driver_id, location) VALUES (rehearsal.ride(), %L, ST_SetSRID(ST_MakePoint(-82.36, 23.14), 4326)) RETURNING 1', rehearsal.driver(1)) || s ||
    'AS ' || fede || s || 'SELECT public.driver_start_absence(rehearsal.ride(), NULL, NULL) ->> ''state''', 'at_door');
  PERFORM rehearsal.t('D5 and the trail of another driver proves nothing', NULL, NULL, way ||
    format('INSERT INTO public.ride_location_events (ride_id, driver_id, location) VALUES (rehearsal.ride(), %L, ST_SetSRID(ST_MakePoint(-82.36, 23.14), 4326)) RETURNING 1', rehearsal.driver(2)) || s ||
    'AS ' || fede || s || 'SELECT public.driver_start_absence(rehearsal.ride(), NULL, NULL) ->> ''state''', 'P0001:parcel_no_position');
  PERFORM rehearsal.t('D6 299 seconds and two calls', NULL, NULL, way || 'SELECT rehearsal.nobody(1, 299, 2)', 'P0001:parcel_wait_not_over');
  PERFORM rehearsal.t('D7 300 seconds and one call', NULL, NULL, way || 'SELECT rehearsal.nobody(1, 300, 1)', 'P0001:parcel_contacts_missing');
  PERFORM rehearsal.t('D8 300 seconds and two calls: the shop decides', NULL, NULL, way || 'SELECT rehearsal.nobody(1, 300, 2)', 'waiting');
  PERFORM rehearsal.t('D9 the same call sent twice is one', NULL, NULL, door || 'SELECT public.driver_log_failed_contact(rehearsal.ride(), ''c1000000-0000-4000-8000-000000000001'')::text' || s ||
    'SELECT public.driver_log_failed_contact(rehearsal.ride(), ''c1000000-0000-4000-8000-000000000001'') ->> ''failed_contacts''', '1');
  PERFORM rehearsal.t('D10 a call before being at the door does not count', NULL, NULL, way || 'AS ' || fede || s ||
    'SELECT public.driver_log_failed_contact(rehearsal.ride(), ''c1000000-0000-4000-8000-000000000001'')::text', 'P0001:parcel_changed');
  PERFORM rehearsal.t('D11 reported twice: one report', NULL, NULL, nobody || 'SELECT public.driver_report_parcel(rehearsal.ride(), ''nobody_there'', NULL, 23.14, -82.36)::text' || s ||
    'SELECT count(*)::text FROM public.business_parcel_events WHERE event = ''reported''', '1');
  PERFORM rehearsal.t('D12 reported from far away', NULL, NULL, door || 'UPDATE public.business_parcels SET at_door_at = now() - interval ''1 hour'' RETURNING 1' || s ||
    'SELECT public.driver_report_parcel(rehearsal.ride(), ''nobody_there'', NULL, 23.13, -82.38)::text', 'P0001:parcel_too_far');
  PERFORM rehearsal.t('D13 the recipient says no: nothing to wait for', NULL, NULL, way || 'AS ' || fede || s || 'SELECT public.driver_report_parcel(rehearsal.ride(), ''refused'', NULL, 23.14, -82.36) ->> ''state''', 'waiting');
  PERFORM rehearsal.t('D14 the driver cannot go on, and says nothing', NULL, NULL, way || 'AS ' || fede || s || 'SELECT public.driver_report_parcel(rehearsal.ride(), ''cannot_continue'', '' '', NULL, NULL)::text', 'P0001:parcel_note_required');
  PERFORM rehearsal.t('D15 the driver cannot go on: support, from anywhere', NULL, NULL, way || 'AS ' || fede || s || 'SELECT public.driver_report_parcel(rehearsal.ride(), ''cannot_continue'', ''Se rompió la moto'', NULL, NULL) ->> ''state''' || s ||
    'SELECT string_agg(label || '' '' || COALESCE(body ->> ''user_id'', ''team'') , '','' ORDER BY n) FROM public.http_calls WHERE label = ''support-parcel-alert''', 'support-parcel-alert team');
  PERFORM rehearsal.t('D16 somebody else''s parcel', NULL, NULL, way || 'AS ' || gil || s || 'SELECT public.driver_start_absence(rehearsal.ride(), 23.14, -82.36)::text', 'P0001:parcel_not_yours');
  PERFORM rehearsal.t('D17 and nobody else reads it', NULL, NULL, way || 'AS ' || gil || s || 'SELECT COALESCE(public.get_driver_parcel(rehearsal.ride())::text, ''nothing'')', 'nothing');
  PERFORM rehearsal.t('D18 the recipient appears: it is delivered, and the wait costs nothing', NULL, NULL, nobody || 'SELECT rehearsal.deliver(rehearsal.ride())' || s || 'AS ' || s ||
    'SELECT rehearsal.money() || '' '' || state FROM public.business_parcels', '98815/9881.50/0 1007/100.70 178 delivered');
  PERFORM rehearsal.t('D19 before pickup there is no parcel to report', NULL, NULL, 'SELECT rehearsal.book()' || s || 'AS ' || s ||
    format('UPDATE public.rides SET status = ''accepted'', driver_id = %L WHERE id = rehearsal.ride() RETURNING 1', rehearsal.driver(1)) || s || 'AS ' || fede || s ||
    'SELECT public.driver_report_parcel(rehearsal.ride(), ''cannot_continue'', ''Se rompió'', NULL, NULL)::text', 'P0001:parcel_changed');

  -- ── Nobody cancels with the parcel on board ──
  PERFORM rehearsal.t('B1 who asked for it', NULL, NULL, way || 'AS ' || cora || s || 'SELECT public.cancel_ride(rehearsal.ride(), NULL) ->> ''error''', 'parcel_on_board');
  PERFORM rehearsal.t('B2 support', NULL, NULL, way || 'AS ' || eva || s || 'SELECT public.admin_cancel_ride(rehearsal.ride(), NULL) ->> ''error''', 'parcel_on_board');
  PERFORM rehearsal.t('B3 any other way', NULL, NULL, way || 'UPDATE public.rides SET status = ''canceled'' WHERE id = rehearsal.ride() RETURNING 1', 'P0001:parcel_on_board');
  PERFORM rehearsal.t('B4 nor does it go back to the search', NULL, NULL, way || 'UPDATE public.rides SET status = ''searching'', driver_id = NULL WHERE id = rehearsal.ride() RETURNING 1', 'P0001:parcel_on_board');
  PERFORM rehearsal.t('B5 before pickup it cancels, and the reserve goes back', NULL, NULL, 'SELECT rehearsal.book()' || s || 'AS ' || eva || s || 'SELECT public.admin_cancel_ride(rehearsal.ride(), NULL)::text' || s || money, '100000/10000.00/0 0/0.00 0');
  PERFORM rehearsal.t('B6 a ride of a company outside the pilot cancels as always', NULL, NULL, 'SELECT rehearsal.owes(1)' || s || 'UPDATE public.business_extras SET paid_cup = 1 RETURNING 1' || s ||
    'SELECT set_config(''session_replication_role'', ''replica'', true)' || s || 'UPDATE public.rides SET status = ''in_progress'' RETURNING 1' || s || 'SELECT set_config(''session_replication_role'', ''origin'', true)' || s ||
    'AS ' || eva || s || 'SELECT public.admin_cancel_ride(id, NULL) ->> ''success'' FROM public.rides', 'true');

  -- ── The way back ──
  PERFORM rehearsal.t('R1 the yes reserves the price of the return, and charges nothing', NULL, NULL, nobody || 'AS ' || ana || s || yes || s || money, '97630/9763.00/2370 0/0.00 0');
  PERFORM rehearsal.t('R2 the job ends the way out, charged in full', NULL, NULL, moved || money, '97630/9763.00/1185 1007/100.70 178');
  PERFORM rehearsal.t('R3 and the return is paid apart when it gets there', NULL, NULL, home || money, '97630/9763.00/0 2014/201.40 356');
  PERFORM rehearsal.t('R4 how the two rides end', NULL, NULL, home || 'SELECT string_agg(r.status || ''/'' || COALESCE(p.state, ''-''), '' '' ORDER BY r.id = rehearsal.back()) FROM public.rides r LEFT JOIN public.business_parcels p ON p.ride_id = r.id', 'completed/returned completed/-');
  PERFORM rehearsal.t('R5 the return: same driver, same vehicle, the other way round, on its way', NULL, NULL, moved ||
    'SELECT concat_ws(''/'', b.status, b.driver_id = o.driver_id, b.vehicle_id = o.vehicle_id, ST_Equals(b.pickup_location::geometry, o.dropoff_location::geometry), ST_Equals(b.dropoff_location::geometry, o.pickup_location::geometry), b.dropoff_address, b.dropoff_notes, b.estimated_fare_cup, b.customer_id = o.customer_id) FROM public.rides b, public.rides o WHERE b.id = rehearsal.back() AND o.id = rehearsal.ride()',
    'in_progress/t/t/t/t/Calle 23 #100, Vedado/Puerta azul/1185/t');
  PERFORM rehearsal.t('R6 the commission of the pilot, not the one of the platform', NULL, NULL, moved || 'SELECT commission_amount || ''/'' || total FROM public.ride_pricing_snapshots WHERE ride_id = rehearsal.back() AND snapshot_type = ''estimate''', '178/1185');
  PERFORM rehearsal.t('R7 the shop receives it, with a code of its own', NULL, NULL, moved || 'SELECT concat_ws(''/'', b.recipient_name, b.recipient_phone, b.pickup_photo_url, b.delivery_photo_url, b.delivery_otp_validated_at IS NULL, b.delivery_otp ~ ''^[0-9]{4,8}$'', b.package_description) FROM public.delivery_details b WHERE b.ride_id = rehearsal.back()', 'Tienda/+5350000001/photo/t/t/Caja');
  PERFORM rehearsal.t('R8 and the code goes to the shop', NULL, NULL, moved || 'SELECT (body ->> ''phone'') || ''/'' || (body ->> ''body'' LIKE ''%'' || (SELECT delivery_otp FROM public.delivery_details WHERE ride_id = rehearsal.back())) FROM public.http_calls WHERE label = ''business-recipient-sms''', '+5350000001/true');
  PERFORM rehearsal.t('R9 nobody reads that it was delivered', NULL, NULL, moved || 'SELECT rehearsal.told(rehearsal.ride())', 'send-push: Tu envío no se pudo entregar | send-push: Viaje completado | send-sms: TriciGo: Tu envío no se pudo entregar. El conductor lleva el paquete de vuelta al local.');
  PERFORM rehearsal.t('R10 and at the shop, that it is back', NULL, NULL, home || 'SELECT rehearsal.told(rehearsal.back())',
    'send-push: Tu paquete llegó al destino | send-push: Paquete devuelto | send-push: Viaje completado | send-sms: TriciGo: Paquete devuelto. El conductor entregó el paquete en el local.');
  PERFORM rehearsal.t('R11 a shipment that is delivered says so, with its receipt', NULL, NULL, way || 'SELECT rehearsal.deliver(rehearsal.ride())' || s || 'SELECT rehearsal.told(rehearsal.ride())',
    'send-email: delivery_receipt_customer | send-push: Tu paquete llegó al destino | send-push: Paquete entregado | send-push: Viaje completado | send-sms: TriciGo: Tu paquete fue entregado. ¡Gracias!');
  PERFORM rehearsal.t('R12 the link of the recipient closes', NULL, NULL, moved || 'SELECT COALESCE(share_token, ''closed'') FROM public.rides WHERE id = rehearsal.ride()', 'closed');
  PERFORM rehearsal.t('R13 the driver is not free in between', NULL, NULL, moved || 'SELECT count(*)::text FROM public.freed_drivers', '0');
  PERFORM rehearsal.t('R14 and is at the end', NULL, NULL, home || 'SELECT count(*)::text FROM public.freed_drivers', '1');
  PERFORM rehearsal.t('R15 said twice: one return, one reserve', NULL, NULL, nobody || 'AS ' || ana || s || yes || s || 'AS ' || beto || s || 'SELECT public.authorize_business_return(rehearsal.ride(), 1185) ->> ''repeated''' || s || money, '97630/9763.00/2370 0/0.00 0');
  PERFORM rehearsal.t('R16 the job again does nothing', NULL, NULL, moved || 'SELECT rehearsal.run()' || s || money, '97630/9763.00/1185 1007/100.70 178');
  PERFORM rehearsal.t('R17 another price than the one on the screen', NULL, NULL, nobody || 'AS ' || ana || s || 'SELECT public.authorize_business_return(rehearsal.ride(), 1184)::text', 'P0001:return_price_changed');
  PERFORM rehearsal.t('R18 it started to rain: the price is the one of now', NULL, NULL, nobody || 'INSERT INTO public.platform_config VALUES (''weather_surge_multiplier'', ''1.7'') RETURNING 1' || s || 'AS ' || ana || s || yes, 'P0001:return_price_changed');
  PERFORM rehearsal.t('R19 who asked for it does not decide', NULL, NULL, nobody || 'AS ' || cora || s || yes, '42501:parcel_not_allowed');
  PERFORM rehearsal.t('R20 nor the admin of another business', NULL, NULL, nobody || 'AS ' || dani || s || yes, '42501:parcel_not_allowed');
  PERFORM rehearsal.t('R21 nothing happened yet: no return', NULL, NULL, way || 'AS ' || ana || s || yes, 'P0001:parcel_changed');
  PERFORM rehearsal.t('R22 support, and the shop has 29 minutes gone', NULL, NULL, nobody || 'SELECT rehearsal.minutes_ago(29)' || s || 'AS ' || olga || s || format(staff, 'false'), 'P0001:parcel_shop_has_time');
  PERFORM rehearsal.t('R23 moving it to support does not skip the shop', NULL, NULL, nobody || 'AS ' || olga || s || 'SELECT public.admin_update_business_parcel(rehearsal.ride(), ''waiting'', ''support'', NULL, ''Lo veo yo'') ->> ''state''' || s || format(staff, 'false'), 'P0001:parcel_shop_has_time');
  PERFORM rehearsal.t('R24 the shop said yes by phone', NULL, NULL, nobody || 'AS ' || olga || s || format(staff, 'true') || s || basis, 'shop_told_support');
  PERFORM rehearsal.t('R25 nobody answered in 30 minutes: support decides, and the business pays', NULL, NULL, nobody || 'SELECT rehearsal.minutes_ago(30)' || s || run || 'AS ' || olga || s || format(staff, 'false') || s || 'SELECT basis || '' '' || rehearsal.money() FROM public.business_returns', 'no_answer 97630/9763.00/2370 0/0.00 0');
  PERFORM rehearsal.t('R26 support leaves a trace', NULL, NULL, nobody || 'AS ' || olga || s || format(staff, 'true') || s || 'SELECT count(*)::text FROM public.admin_actions WHERE action = ''business_return_authorize'' AND admin_id = ' || quote_literal(olga), '1');
  PERFORM rehearsal.t('R27 after the yes the recipient''s code is not taken', NULL, NULL, nobody || 'AS ' || ana || s || yes || s || 'AS ' || fede || s || 'SELECT public.validate_delivery_otp(rehearsal.ride(), (SELECT delivery_otp FROM public.delivery_details WHERE ride_id = rehearsal.ride())) ->> ''error''', 'parcel_changed');
  PERFORM rehearsal.t('R28 and after the code there is no return', NULL, NULL, nobody || 'SELECT public.validate_delivery_otp(rehearsal.ride(), (SELECT delivery_otp FROM public.delivery_details WHERE ride_id = rehearsal.ride())) ->> ''success''' || s || 'AS ' || ana || s || yes, 'P0001:parcel_changed');
  PERFORM rehearsal.t('R29 nobody at the shop: support, never a return of the return', NULL, NULL, moved || 'AS ' || fede || s || 'SELECT public.driver_start_absence(rehearsal.back(), 23.13, -82.38)::text' || s ||
    'SELECT public.driver_report_parcel(rehearsal.back(), ''refused'', NULL, 23.13, -82.38) ->> ''state''' || s || 'AS ' || ana || s || 'SELECT public.authorize_business_return(rehearsal.back(), 1185)::text', 'P0001:parcel_is_return');
  PERFORM rehearsal.t('R30 what the driver reads of the return', NULL, NULL, moved || 'AS ' || fede || s || 'SELECT concat_ws(''/'', p ->> ''kind'', p ->> ''state'', p ->> ''driver_share_cup'') FROM public.get_driver_parcel(rehearsal.back()) p', 'return/on_board/1007');
  PERFORM rehearsal.t('R31 the return cannot be made: nothing moves and the reserve goes back', NULL, NULL, nobody || 'AS ' || ana || s || yes || s || 'UPDATE public.service_type_configs SET is_active = false WHERE slug = ''moto_standard'' RETURNING 1' || s || run ||
    'SELECT rehearsal.money() || '' '' || p.state || '' '' || t.status || '' '' || r.status FROM public.business_parcels p JOIN public.business_returns t ON t.ride_id = p.ride_id JOIN public.rides r ON r.id = p.ride_id', '98815/9881.50/1185 0/0.00 0 support failed in_progress');
  PERFORM rehearsal.t('R32 and can be authorized again', NULL, NULL, nobody || 'AS ' || ana || s || yes || s || 'UPDATE public.service_type_configs SET is_active = false WHERE slug = ''moto_standard'' RETURNING 1' || s || run ||
    'UPDATE public.service_type_configs SET is_active = true RETURNING 1' || s || 'AS ' || ana || s || yes || s || run || money, '97630/9763.00/1185 1007/100.70 178');
  PERFORM rehearsal.t('R33 what the shop reads, with the code', NULL, NULL, moved || 'AS ' || ana || s || 'SELECT concat_ws(''/'', p ->> ''state'', p #>> ''{return,status}'', p #>> ''{return,fare_cup}'', (p #>> ''{return,code}'') = (SELECT delivery_otp FROM public.delivery_details WHERE ride_id = rehearsal.back())) FROM public.get_business_parcel(rehearsal.ride()) p', 'return_authorized/moved/1185/t');
  PERFORM rehearsal.t('R34 who asked for it reads it without the money', NULL, NULL, moved || 'AS ' || cora || s || 'SELECT concat_ws(''/'', p ->> ''state'', p #>> ''{return,fare_cup}'', (p #>> ''{return,code}'') IS NOT NULL) FROM public.get_business_parcel(rehearsal.ride()) p', 'return_authorized/t');
  PERFORM rehearsal.t('R35 support reads it without the code', NULL, NULL, moved || 'AS ' || olga || s || 'SELECT concat_ws(''/'', p #>> ''{return,fare_cup}'', (p #>> ''{return,code}'') IS NULL) FROM public.get_business_parcel(rehearsal.ride()) p', '1185/t');
  PERFORM rehearsal.t('R36 another business reads nothing', NULL, NULL, moved || 'AS ' || dani || s || 'SELECT COALESCE(public.get_business_parcel(rehearsal.ride())::text, ''nothing'')', 'nothing');
  PERFORM rehearsal.t('R37 every movement adds up to zero', NULL, NULL, 'SELECT rehearsal.on_way()' || s || 'SELECT rehearsal.has(485)' || s || 'SELECT rehearsal.nobody()' || s || 'AS ' || ana || s || yes || s || run || 'SELECT rehearsal.deliver(rehearsal.back())' || s || 'AS ' || s ||
    'SELECT count(*) || ''/'' || sum(abs(x.total)) FROM (SELECT sum(e.amount) AS total FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id WHERE t.reference_type <> ''business_credit'' GROUP BY t.id) x', '4/0');
  PERFORM rehearsal.t('R38 in a list: the two rides, once each', NULL, NULL, moved || 'AS ' || ana || s || 'SELECT COALESCE(string_agg(concat_ws(''/'', p.kind, p.state, p.outbound_ride_id = rehearsal.ride(), p.return_ride_id = rehearsal.back()), '' '' ORDER BY p.kind), ''nothing'') FROM public.get_business_parcel_states(ARRAY[rehearsal.ride(), rehearsal.back(), rehearsal.ride(), gen_random_uuid()]) p', 'delivery/return_authorized/t return/on_board/t');
  PERFORM rehearsal.t('R39 another business reads none of them', NULL, NULL, moved || 'AS ' || dani || s || 'SELECT COALESCE(string_agg(concat_ws(''/'', p.kind, p.state, p.outbound_ride_id = rehearsal.ride(), p.return_ride_id = rehearsal.back()), '' '' ORDER BY p.kind), ''nothing'') FROM public.get_business_parcel_states(ARRAY[rehearsal.ride(), rehearsal.back(), rehearsal.ride(), gen_random_uuid()]) p', 'nothing');
  PERFORM rehearsal.t('R40 a shipment without problems is not in it', NULL, NULL, 'SELECT rehearsal.on_way()' || s || 'AS ' || ana || s || 'SELECT count(*)::text FROM public.get_business_parcel_states(ARRAY[rehearsal.ride()])', '0');
  PERFORM rehearsal.t('R41 200 at once, and no more', NULL, NULL, 'AS ' || ana || s || 'SELECT count(*)::text FROM public.get_business_parcel_states(ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 201)))', 'P0001:parcel_too_many');
  PERFORM rehearsal.t('R42 TriciGo takes the parcel on its way back: the shipment says so too, and there is no code to give', NULL, NULL, moved || 'AS ' || fede || s || 'SELECT public.driver_start_absence(rehearsal.back(), 23.13, -82.38)::text' || s || 'SELECT public.driver_report_parcel(rehearsal.back(), ''refused'', NULL, 23.13, -82.38) ->> ''state''' || s ||
    'AS ' || olga || s || 'SELECT public.admin_take_business_parcel(rehearsal.back(), ''support'', ''Lo tiene Marta en la oficina'') ->> ''state''' || s ||
    'AS ' || ana || s || 'SELECT concat_ws(''/'', p ->> ''state'', (p #>> ''{return,code}'') IS NULL, public.get_business_parcel(rehearsal.back()) ->> ''state'') FROM public.get_business_parcel(rehearsal.ride()) p', 'in_custody/t/in_custody');
  PERFORM rehearsal.t('R43 and the way back is paid once', NULL, NULL, moved || 'AS ' || fede || s || 'SELECT public.driver_start_absence(rehearsal.back(), 23.13, -82.38)::text' || s || 'SELECT public.driver_report_parcel(rehearsal.back(), ''refused'', NULL, 23.13, -82.38) ->> ''state''' || s ||
    'AS ' || olga || s || 'SELECT public.admin_take_business_parcel(rehearsal.back(), ''support'', ''Lo tiene Marta en la oficina'') ->> ''state''' || s ||
    'AS ' || s || 'SELECT rehearsal.money()', '97630/9763.00/0 2014/201.40 356');
  PERFORM rehearsal.t('R44 who follows it since the requester left reads it, without the money', NULL, NULL, way || 'SELECT rehearsal.handed()' || s || 'SELECT rehearsal.nobody()' || s || 'AS ' || gil || s || 'SELECT concat_ws(''/'', p ->> ''state'', (SELECT string_agg(l.state, '','') FROM public.get_business_parcel_states(ARRAY[rehearsal.ride()]) l)) FROM public.get_business_parcel(rehearsal.ride()) p', 'waiting/waiting');
  PERFORM rehearsal.t('R45 and its way back too, with the code and no money', NULL, NULL, way || 'SELECT rehearsal.handed()' || s || 'SELECT rehearsal.nobody()' || s || 'AS ' || ana || s || yes || s || run || 'AS ' || gil || s || 'SELECT (SELECT concat_ws(''/'', (g #>> ''{return,code}'') IS NOT NULL, g #>> ''{return,fare_cup}'') FROM public.get_business_parcel(rehearsal.ride()) g) || '' '' || COALESCE(string_agg(concat_ws(''/'', p.kind, p.state, p.outbound_ride_id = rehearsal.ride(), p.return_ride_id = rehearsal.back()), '' '' ORDER BY p.kind), ''nothing'') FROM public.get_business_parcel_states(ARRAY[rehearsal.ride(), rehearsal.back(), rehearsal.ride(), gen_random_uuid()]) p', 't delivery/return_authorized/t return/on_board/t');
  PERFORM rehearsal.t('R46 who left reads nothing', NULL, NULL, way || 'SELECT rehearsal.handed()' || s || 'SELECT rehearsal.nobody()' || s || 'AS ' || cora || s || 'SELECT COALESCE(public.get_business_parcel(rehearsal.ride())::text, ''nothing'')', 'nothing');
  PERFORM rehearsal.t('R47 and is not told: who follows it is', NULL, NULL, way || 'SELECT rehearsal.handed()' || s || 'SELECT rehearsal.nobody()' || s || 'SELECT string_agg(right(body ->> ''user_id'', 1), '','' ORDER BY body ->> ''user_id'') FROM public.http_calls WHERE body #>> ''{data,event}'' = ''business_parcel''', '7,1,2');
  PERFORM rehearsal.t('R48 it rains where the parcel is and not at the shop: the way back has that rain', NULL, NULL, nobody || 'SELECT rehearsal.to_matanzas(2, 1)' || s || 'AS ' || ana || s || 'SELECT concat_ws(''/'', q ->> ''fare_cup'', round((q ->> ''surge_multiplier'')::numeric, 1)) FROM public.get_business_return_quote(rehearsal.ride()) q', '2370/2.0');
  PERFORM rehearsal.t('R49 it rains at the shop and not where the parcel is: it does not', NULL, NULL, nobody || 'SELECT rehearsal.to_matanzas(1, 1.7)' || s || 'AS ' || ana || s || 'SELECT concat_ws(''/'', q ->> ''fare_cup'', round((q ->> ''surge_multiplier'')::numeric, 1)) FROM public.get_business_return_quote(rehearsal.ride()) q', '1185/1.0');
  PERFORM rehearsal.t('R50 and the ride back is picked up where it was priced, at that price', NULL, NULL, nobody || 'SELECT rehearsal.to_matanzas(2, 1)' || s || 'AS ' || ana || s || 'SELECT public.authorize_business_return(rehearsal.ride(), 2370) ->> ''status''' || s || run ||
    'SELECT concat_ws(''/'', r.estimated_fare_cup, round(r.surge_multiplier, 1), public._service_area_at(ST_Y(r.pickup_location::geometry), ST_X(r.pickup_location::geometry)), public._service_area_at(ST_Y(r.dropoff_location::geometry), ST_X(r.dropoff_location::geometry))) FROM public.rides r WHERE r.id = rehearsal.back()', '2370/2.0/matanzas/habana');

  -- ── The limit ──
  PERFORM rehearsal.t('L1 4,800 pending and 700 uncovered: 500 are missing', NULL, NULL, nobody || 'SELECT rehearsal.owes(4800)' || s || 'SELECT rehearsal.has(485)' || s || 'AS ' || ana || s || quote, '1185/700/4800/0/5000/500');
  PERFORM rehearsal.t('L2 and it is not authorized', NULL, NULL, nobody || 'SELECT rehearsal.owes(4800)' || s || 'SELECT rehearsal.has(485)' || s || 'AS ' || ana || s || yes, 'P0001:return_over_limit');
  PERFORM rehearsal.t('L3 nor for support', NULL, NULL, nobody || 'SELECT rehearsal.owes(4800)' || s || 'SELECT rehearsal.has(485)' || s || 'AS ' || olga || s || format(staff, 'true'), 'P0001:return_over_limit');
  PERFORM rehearsal.t('L4 support keeps it meanwhile', NULL, NULL, nobody || 'SELECT rehearsal.minutes_ago(30)' || s || run || 'AS ' || olga || s || held || s || 'AS ' || fede || s || 'SELECT (p ->> ''state'') || ''/'' || (p ->> ''instructions'') FROM public.get_driver_parcel(rehearsal.ride()) p', 'held/Llévalo al local de TriciGo en Línea');
  PERFORM rehearsal.t('L5 kept: the recipient''s code is not taken', NULL, NULL, nobody || 'SELECT rehearsal.minutes_ago(30)' || s || run || 'AS ' || olga || s || held || s || 'AS ' || fede || s || 'SELECT public.validate_delivery_otp(rehearsal.ride(), ''0000'') ->> ''error''', 'parcel_changed');
  PERFORM rehearsal.t('L6 the business tops up 500: it comes back, to the peso', NULL, NULL, nobody || 'SELECT rehearsal.owes(4800)' || s || 'SELECT rehearsal.has(985)' || s || 'AS ' || ana || s || yes || s || run || 'SELECT rehearsal.deliver(rehearsal.back())' || s || 'AS ' || s || money, '0/0.00/0 2014/201.40 156 owes 5000');
  PERFORM rehearsal.t('L7 or a super admin raises the limit', NULL, NULL, nobody || 'SELECT rehearsal.owes(4800)' || s || 'SELECT rehearsal.has(485)' || s || 'AS ' || hugo || s || format(limit_, 5500) || s || 'AS ' || ana || s || yes, 'authorized');
  PERFORM rehearsal.t('L8 an admin does not', NULL, NULL, 'AS ' || eva || s || format(limit_, 5500), '42501:not_super_admin');
  PERFORM rehearsal.t('L9 the driver is paid in full with nothing in the account', NULL, NULL, way || 'SELECT rehearsal.has(0)' || s || 'SELECT rehearsal.nobody()' || s || 'AS ' || ana || s || yes || s || run || 'SELECT rehearsal.deliver(rehearsal.back())' || s || 'AS ' || s || money, '0/0.00/0 2014/201.40 -829 owes 1185');
  PERFORM rehearsal.t('L10 4,999 pending: one more shipment', NULL, NULL, 'SELECT rehearsal.owes(4999)' || s || 'SELECT rehearsal.book()', 'searching');
  PERFORM rehearsal.t('L11 5,000 pending: none', NULL, NULL, 'SELECT rehearsal.owes(5000)' || s || 'SELECT rehearsal.book()', 'P0001:business_pending_limit');
  PERFORM rehearsal.t('L12 a top-up does not open it', NULL, NULL, 'SELECT rehearsal.owes(5000)' || s || 'AS ' || eva || s || format('SELECT public.admin_credit_business(%L, 50000, ''Transfer 9'', ''Recibo 99'')::text', a) || s || 'SELECT rehearsal.book()', 'P0001:business_pending_limit');
  PERFORM rehearsal.t('L13 nor a part of the debt', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || 'SELECT rehearsal.owes(2000, 2)' || s || 'AS ' || ana || s || format(pay, 4999, 1) || s || 'SELECT rehearsal.book()', 'P0001:business_pending_limit');
  PERFORM rehearsal.t('L14 nor a higher limit', NULL, NULL, 'SELECT rehearsal.owes(5000)' || s || 'AS ' || hugo || s || format(limit_, 9000) || s || 'SELECT rehearsal.book()', 'P0001:business_pending_limit');
  PERFORM rehearsal.t('L15 the whole debt does', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || 'SELECT rehearsal.owes(2000, 2)' || s || 'AS ' || ana || s || format(pay, 4999, 1) || s || format(pay, 1, 2) || s || 'SELECT rehearsal.book()', 'searching');
  PERFORM rehearsal.t('L16 nor the oldest charge, whole', NULL, NULL, 'SELECT rehearsal.owes(4000, 2)' || s || 'SELECT rehearsal.owes(1000, 1)' || s || 'AS ' || ana || s || format(pay, 1000, 1) || s || 'SELECT rehearsal.book()', 'P0001:business_pending_limit');
  PERFORM rehearsal.t('L17 a driver who waited at another shop counts before the charge', NULL, NULL,
    'SELECT rehearsal.on_way()' || s || 'UPDATE public.service_type_configs SET per_wait_minute_rate_cup = 100 RETURNING 1' || s || 'UPDATE public.rides SET driver_arrived_at = pickup_at - interval ''30 minutes'' RETURNING 1' || s ||
    'SELECT rehearsal.owes(3000)' || s || 'SELECT rehearsal.book(2)', 'P0001:business_pending_limit');
  PERFORM rehearsal.t('L18 and one peso less does not', NULL, NULL,
    'SELECT rehearsal.on_way()' || s || 'UPDATE public.service_type_configs SET per_wait_minute_rate_cup = 100 RETURNING 1' || s || 'UPDATE public.rides SET driver_arrived_at = pickup_at - interval ''30 minutes'' RETURNING 1' || s ||
    'SELECT rehearsal.owes(2999)' || s || 'SELECT rehearsal.book(2)', 'searching');
  PERFORM rehearsal.t('L19 two shops: the second return counts the first', NULL, NULL, nobody || 'SELECT rehearsal.on_way(2)' || s || 'SELECT rehearsal.nobody(2)' || s || 'SELECT rehearsal.owes(3000)' || s || 'SELECT rehearsal.has(0)' || s || 'AS ' || ana || s || yes || s ||
    'SELECT public.authorize_business_return(rehearsal.ride(2), 1185) ->> ''status''', 'P0001:return_over_limit');
  PERFORM rehearsal.t('L20 and still counts it on its way back', NULL, NULL, nobody || 'SELECT rehearsal.on_way(2)' || s || 'SELECT rehearsal.nobody(2)' || s || 'SELECT rehearsal.owes(3000)' || s || 'SELECT rehearsal.has(0)' || s || 'AS ' || ana || s || yes || s || run || 'AS ' || ana || s ||
    'SELECT public.authorize_business_return(rehearsal.ride(2), 1185) ->> ''status''', 'P0001:return_over_limit');
  PERFORM rehearsal.t('L21 a return took it to the limit: a payment of 1 does not open it', NULL, NULL, nobody || 'SELECT rehearsal.owes(3815)' || s || 'SELECT rehearsal.has(0)' || s || 'AS ' || ana || s || yes || s || full_ || format(pay, 1, 1) || s || second, 'P0001:business_pending_limit');
  PERFORM rehearsal.t('L22 a lower limit did: the old one does not open it', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || 'AS ' || hugo || s || format(limit_, 3000) || s || format(limit_, 5000) || s || 'SELECT rehearsal.book()', 'P0001:business_pending_limit');
  PERFORM rehearsal.t('L23 the whole debt opens it, with the return still on its way', NULL, NULL, nobody || 'SELECT rehearsal.owes(3815)' || s || 'SELECT rehearsal.has(0)' || s || 'AS ' || ana || s || yes || s || full_ || format(pay, 1, 1) || s || format(pay, 3814, 2) || s || second, 'searching');
  PERFORM rehearsal.t('L24 the whole debt opens what a lower limit closed', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || 'AS ' || hugo || s || format(limit_, 3000) || s || 'AS ' || ana || s || format(pay, 3000, 1) || s || 'SELECT rehearsal.book()', 'searching');
  PERFORM rehearsal.t('L25 the return that closed it is not made, and nothing is owed: it opens, and a small debt later does not close it', NULL, NULL, nobody || 'SELECT rehearsal.has(0)' || s || 'AS ' || hugo || s || format(limit_, 1185) || s || 'AS ' || ana || s || yes || s || failed || 'SELECT rehearsal.owes(100)' || s || full_ || second, 'searching');
  PERFORM rehearsal.t('L26 and with a debt it stays closed', NULL, NULL, nobody || 'SELECT rehearsal.owes(3815)' || s || 'SELECT rehearsal.has(0)' || s || 'AS ' || ana || s || yes || s || failed || full_ || second, 'P0001:business_pending_limit');
  PERFORM rehearsal.t('L27 a return alone reached it, and nothing is owed: a higher limit opens it', NULL, NULL, nobody || 'SELECT rehearsal.has(0)' || s || 'AS ' || hugo || s || format(limit_, 1185) || s || 'AS ' || ana || s || yes || s || 'AS ' || hugo || s || format(limit_, 9000) || s || full_ || second, 'searching');
  PERFORM rehearsal.t('L28 a wait filled it by itself: a payment of 1 does not open it', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || waited || 'AS ' || ana || s || format(pay, 1, 1) || s || second, 'P0001:business_pending_limit');
  PERFORM rehearsal.t('L29 nor a higher limit', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || waited || 'AS ' || hugo || s || format(limit_, 9000) || s || second, 'P0001:business_pending_limit');
  PERFORM rehearsal.t('L30 a charge that reaches it is remembered then', NULL, NULL, 'SELECT rehearsal.owes(5000)' || s || closed, '1');
  PERFORM rehearsal.t('L31 and a return', NULL, NULL, nobody || 'SELECT rehearsal.owes(3815)' || s || 'SELECT rehearsal.has(0)' || s || 'AS ' || ana || s || yes || s || closed, '1');
  PERFORM rehearsal.t('L32 a wait counts once when it is charged', NULL, NULL, waited || 'UPDATE public.rides SET wait_time_charge_cup = 2000 RETURNING 1' || s || 'AS ' || hugo || s || format(limit_, 3999) || s || 'SELECT rehearsal.deliver(rehearsal.ride())' || s ||
    'SELECT sum(amount_cup) || ''/'' || (SELECT count(*) FROM public.business_order_blocks) FROM public.business_extras', '2000/0');
  PERFORM rehearsal.t('L33 nothing charges the debt by itself, with money in the account', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || run || 'SELECT public.settle_business_shipments()' || s || money, '100000/10000.00/0 0/0.00 0 owes 3000');
  PERFORM rehearsal.t('L34 the charged debt is paid, and a return fills the limit alone: closed', NULL, NULL, nobody || 'SELECT rehearsal.owes(515)' || s || 'SELECT rehearsal.has(0)' || s || 'AS ' || ana || s || yes || s || 'AS ' || hugo || s || format(limit_, 1185) || s ||
    full_ || 'AS ' || ana || s || format(pay, 515, 1) || s || second, 'P0001:business_pending_limit');
  PERFORM rehearsal.t('L35 closed for new shipments, and a parcel on board still comes back', NULL, NULL, nobody || 'SELECT rehearsal.owes(5000)' || s || 'AS ' || hugo || s || format(limit_, 9000) || s || 'AS ' || ana || s || yes, 'authorized');

  PERFORM rehearsal.t('L36 a wait filled it after the yes to a return that is not made: closed while there is a debt', NULL, NULL, nobody || 'SELECT rehearsal.at_shop(2, 1)' || s || 'SELECT rehearsal.owes(2000)' || s || 'SELECT rehearsal.has(0)' || s || 'AS ' || ana || s || yes || s ||
    'SELECT rehearsal.ride_is(''driver_arrived_at = now() - interval ''''30 minutes'''''', 2)' || s || failed || sure, '2000/2000/true');
  PERFORM rehearsal.t('L37 a debt that comes while it is closed has to be paid too', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || shop || gone || 'SELECT rehearsal.owes(500, 2)' || s || 'AS ' || ana || s || format(pay, 3000, 1) || s || sure, '500/0/true');

  -- ── What counts before it is charged, state by state ──
  PERFORM rehearsal.t('W1 nobody took it yet', NULL, NULL, 'SELECT rehearsal.book()' || s || sure, '0/0/false');
  PERFORM rehearsal.t('W2 the driver is on the way to the shop: no arrival', NULL, NULL, shop || 'SELECT rehearsal.ride_is(''status = ''''accepted'''', driver_arrived_at = NULL'')' || s || sure, '0/0/false');
  PERFORM rehearsal.t('W3 the driver waits at the shop, and the wait runs', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || shop || sure, '3000/2000/true');
  PERFORM rehearsal.t('W4 so nobody books', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || shop || second, 'P0001:business_pending_limit');
  PERFORM rehearsal.t('W5 a minute before it fills the limit', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || 'SELECT rehearsal.at_shop(1, 24)' || s || second, 'searching');
  PERFORM rehearsal.t('W6 at the shop without the hour of the arrival', NULL, NULL, shop || 'SELECT rehearsal.ride_is(''driver_arrived_at = NULL'')' || s || sure, '0/0/false');
  PERFORM rehearsal.t('W7 on its way without the hour of the arrival', NULL, NULL, waited || 'SELECT rehearsal.ride_is(''driver_arrived_at = NULL'')' || s || sure, '0/0/false');
  PERFORM rehearsal.t('W8 on its way without the hour of the pickup: 0, as in the charge', NULL, NULL, waited || 'SELECT rehearsal.ride_is(''pickup_at = NULL'')' || s || sure, '0/0/false');
  PERFORM rehearsal.t('W9 at the door of the recipient: the wait at the shop, and no other', NULL, NULL, waited || 'SELECT rehearsal.nobody()' || s || sure, '0/2000/false');
  PERFORM rehearsal.t('W10 and the return that was authorized', NULL, NULL, waited || 'SELECT rehearsal.nobody()' || s || 'SELECT rehearsal.has(0)' || s || 'AS ' || ana || s || yes || s || sure, '0/3185/false');
  PERFORM rehearsal.t('W11 on its way back: one is charged and the other is not', NULL, NULL, waited || 'SELECT rehearsal.nobody()' || s || 'SELECT rehearsal.has(0)' || s || 'AS ' || ana || s || yes || s || 'SELECT rehearsal.ride_is(''wait_time_charge_cup = 2000'')' || s || run || sure, '2000/1185/false');
  PERFORM rehearsal.t('W12 back at the shop: both are', NULL, NULL, waited || 'SELECT rehearsal.nobody()' || s || 'SELECT rehearsal.has(0)' || s || 'AS ' || ana || s || yes || s || 'SELECT rehearsal.ride_is(''wait_time_charge_cup = 2000'')' || s || run || 'SELECT rehearsal.deliver(rehearsal.back())' || s || sure, '3185/0/false');
  PERFORM rehearsal.t('W13 delivered, and its charge failed: the final price', NULL, NULL, waited || 'SELECT rehearsal.ride_is(''status = ''''completed'''', completed_at = now(), final_fare_cup = 1485'')' || s || sure, '0/300/false');
  PERFORM rehearsal.t('W14 the same, in dispute', NULL, NULL, waited || 'SELECT rehearsal.ride_is(''status = ''''disputed'''', completed_at = now(), final_fare_cup = 1485'')' || s || sure, '0/300/false');
  PERFORM rehearsal.t('W15 in dispute without a final price: the agreed one and the wait', NULL, NULL, waited || 'SELECT rehearsal.ride_is(''status = ''''disputed'''', final_fare_cup = NULL'')' || s || sure, '0/2000/false');
  PERFORM rehearsal.t('W16 canceled at the shop: its wait is not charged', NULL, NULL, shop || gone || sure, '0/0/false');
  PERFORM rehearsal.t('W17 but what it filled stays closed while there is a debt', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || shop || gone || second, 'P0001:business_pending_limit');
  PERFORM rehearsal.t('W18 until it is paid', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || shop || gone || 'AS ' || ana || s || format(pay, 3000, 1) || s || second, 'searching');
  PERFORM rehearsal.t('W19 with nothing owed it opens', NULL, NULL, 'AS ' || hugo || s || format(limit_, 2000) || s || shop || gone || second, 'searching');
  PERFORM rehearsal.t('W20 another driver has to come: the same as canceled', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || shop ||
    'UPDATE public.rides SET status = ''searching'', driver_id = NULL, driver_arrived_at = NULL WHERE id = rehearsal.ride() RETURNING 1' || s || second, 'P0001:business_pending_limit');
  PERFORM rehearsal.t('W21 a wait that is over is remembered when the parcel is picked up', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || shop ||
    'UPDATE public.rides SET status = ''in_progress'', pickup_at = now() WHERE id = rehearsal.ride() RETURNING 1' || s || closed, '1');
  PERFORM rehearsal.t('W22 a wait starts at the agreed hour', NULL, NULL, shop || 'SELECT rehearsal.ride_is(''is_scheduled = true, scheduled_at = now() - interval ''''10 minutes'''''')' || s || sure, '0/500/false');
  PERFORM rehearsal.t('W23 a driver waits at another shop: there is no room for a return', NULL, NULL, nobody || 'SELECT rehearsal.owes(3000)' || s || 'SELECT rehearsal.at_shop(2)' || s || 'SELECT rehearsal.has(0)' || s || 'AS ' || ana || s || yes, 'P0001:return_over_limit');
  PERFORM rehearsal.t('W24 two waits filled it with nothing owed, and one is canceled: there is nothing to pay, and it opens', NULL, NULL, shop || 'SELECT rehearsal.at_shop(2)' || s || 'AS ' || hugo || s || format(limit_, 4000) || s || 'AS ' || s || gone || sure, '0/2000/false');

  -- ── Paying ──
  PERFORM rehearsal.t('P1 what the business reads', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || 'SELECT rehearsal.owes(2000, 2)' || s || 'AS ' || ana || s || pending, '5000/0/5000/true/2');
  PERFORM rehearsal.t('P2 a payment leaves the account, with its dollars', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || 'AS ' || ana || s || format(pay, 1000, 1) || s || money, '99000/9900.00/0 0/0.00 1000 owes 2000');
  PERFORM rehearsal.t('P3 sent twice: one payment', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || 'AS ' || ana || s || format(pay, 1000, 1) || s || format(pay, 1000, 1) || s || money, '99000/9900.00/0 0/0.00 1000 owes 2000');
  PERFORM rehearsal.t('P4 the same key for another amount', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || 'AS ' || ana || s || format(pay, 1000, 1) || s || format(pay, 2000, 1), 'P0001:business_request_changed');
  PERFORM rehearsal.t('P5 more than the debt', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || 'AS ' || ana || s || format(pay, 3001, 1), 'P0001:pending_amount_changed');
  PERFORM rehearsal.t('P6 more than the balance', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || 'SELECT rehearsal.has(2999)' || s || 'AS ' || ana || s || format(pay, 3000, 1), 'P0001:business_insufficient_funds');
  PERFORM rehearsal.t('P7 an employee does not pay', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || 'AS ' || cora || s || format(pay, 3000, 1), '42501:not_corporate_admin');
  PERFORM rehearsal.t('P8 nor reads it', NULL, NULL, 'AS ' || cora || s || pending, '42501:not_corporate_admin');
  PERFORM rehearsal.t('P9 a business that owes stays in the pilot', NULL, NULL, 'SELECT rehearsal.owes(1)' || s || 'SELECT rehearsal.has(0)' || s || 'AS ' || eva || s || format('SELECT public.admin_set_business_pilot(%L, false, ''Sale del piloto'')::text', a), 'P0001:business_has_pending');
  PERFORM rehearsal.t('P10 its statement says so', NULL, NULL, 'SELECT rehearsal.owes(3000)' || s || 'AS ' || ana || s || format(pay, 1000, 1) || s || format('SELECT string_agg(kind || '':'' || amount_cup, '' '' ORDER BY kind COLLATE "C") FROM public.get_business_statement(%L) WHERE kind <> ''credit''', a), 'business_pending_payment:-1000');
  PERFORM rehearsal.t('P11 after a part of it the business still reads that it is closed', NULL, NULL, 'SELECT rehearsal.owes(5000)' || s || 'AS ' || ana || s || format(pay, 1, 1) || s || pending, '4999/0/5000/true/1');

  -- ── The trail, a year later ──
  PERFORM rehearsal.t('K1 the calls and the steps go; what was decided stays', NULL, NULL, took || year_ || 'SELECT concat_ws(''/'', (SELECT count(*) FROM public.business_parcel_events), p.state, p.reason, p.failed_contacts) FROM public.business_parcels p', '0/in_custody/nobody_there/2');
  PERFORM rehearsal.t('K2 364 days: all of it stays', NULL, NULL, took || replace(year_, '366', '364') || trail, '1');
  PERFORM rehearsal.t('K3 nobody decided yet: it stays', NULL, NULL, nobody || year_ || trail, '1');
  PERFORM rehearsal.t('K16 nor while its end is not written, with all of it charged', NULL, NULL, home || 'UPDATE public.business_parcels SET state = ''return_authorized'' RETURNING 1' || s || year_ || trail, '1');
  PERFORM rehearsal.t('K4 brought back: it goes', NULL, NULL, home || year_ || trail, '0');
  PERFORM rehearsal.t('K5 but not with a dispute of the way back, and the ride still completed', NULL, NULL, home || format(argued, 'back()', 'open') || year_ || trail, '1');
  PERFORM rehearsal.t('K9 nor of the way out', NULL, NULL, home || format(argued, 'ride()', 'open') || year_ || trail, '1');
  PERFORM rehearsal.t('K10 nor one that somebody reviews', NULL, NULL, home || format(argued, 'ride()', 'under_review') || year_ || trail, '1');
  PERFORM rehearsal.t('K11 nor one that an admin has to refund', NULL, NULL, home || format(argued, 'ride()', 'escalated') || year_ || trail, '1');
  PERFORM rehearsal.t('K12 closed: it goes', NULL, NULL, home || format(argued, 'ride()', 'resolved_rider') || format(argued, 'back()', 'closed') || year_ || trail, '0');
  PERFORM rehearsal.t('K13 and for the driver', NULL, NULL, home || format(argued, 'ride()', 'resolved_driver') || year_ || trail, '0');
  PERFORM rehearsal.t('K14 nor while the charge of the way back is not made', NULL, NULL, home || 'UPDATE public.business_holds SET status = ''active'', captured_cup = NULL, closed_at = NULL WHERE ride_id = rehearsal.back() RETURNING 1' || s || year_ || trail, '1');
  PERFORM rehearsal.t('K15 a return that was not made has no ride: it goes', NULL, NULL, nobody || 'AS ' || ana || s || yes || s || failed || 'AS ' || olga || s ||
    'SELECT public.admin_take_business_parcel(rehearsal.ride(), ''support'', ''Lo tiene Marta'')::text' || s || 'AS ' || s || year_ || trail, '0');
  PERFORM rehearsal.t('K6 nor while the return is not paid', NULL, NULL, way || 'SELECT rehearsal.has(0)' || s || 'SELECT rehearsal.nobody()' || s || 'AS ' || ana || s || yes || s || run || 'SELECT rehearsal.deliver(rehearsal.back())' || s || 'AS ' || s || year_ || trail, '1');
  PERFORM rehearsal.t('K7 a few shipments at a time, each one whole', NULL, NULL, 'SELECT rehearsal.on_way(2)' || s || 'SELECT rehearsal.nobody(2)' || s || 'SELECT rehearsal.minutes_ago(30, 2)' || s || took || 'AS ' || olga || s ||
    'SELECT public.admin_take_business_parcel(rehearsal.ride(2), ''support'', ''Lo tiene Marta'')::text' || s || 'AS ' || s || replace(year_, 'events()', 'events(1)') || trail, '1');
  PERFORM rehearsal.t('K8 the apps do not call it', ana, 'authenticated', 'SELECT public.prune_business_parcel_events()::text', '42501:permission denied for function prune_business_parcel_events');

  -- ── The job and the team ──
  PERFORM rehearsal.t('J1 29 minutes: the shop still decides', NULL, NULL, nobody || 'SELECT rehearsal.minutes_ago(29)' || s || run || state, 'waiting');
  PERFORM rehearsal.t('J2 30 minutes: support, told once', NULL, NULL, nobody || 'SELECT rehearsal.minutes_ago(30)' || s || run || run || 'SELECT state || ''/'' || (SELECT count(*) FROM public.http_calls WHERE label = ''support-parcel-alert'') FROM public.business_parcels', 'support/1');
  PERFORM rehearsal.t('J3 the shop is told when it happens', NULL, NULL, nobody || 'SELECT string_agg(right(body ->> ''user_id'', 1), '','' ORDER BY body ->> ''user_id'') FROM public.http_calls WHERE body #>> ''{data,event}'' = ''business_parcel''', '1,2,3');
  PERFORM rehearsal.t('J4 TriciGo takes the parcel: the way out is charged, and nothing else', NULL, NULL, nobody || 'SELECT rehearsal.minutes_ago(30)' || s || run || 'AS ' || olga || s ||
    'SELECT public.admin_take_business_parcel(rehearsal.ride(), ''support'', ''Lo tiene Marta en la oficina'') ->> ''state''' || s || 'SELECT public.admin_take_business_parcel(rehearsal.ride(), ''support'', ''Lo tiene Marta en la oficina'') ->> ''state''' || s ||
    'AS ' || s || 'SELECT rehearsal.money() || '' '' || p.state || '' '' || r.status FROM public.business_parcels p JOIN public.rides r ON r.id = p.ride_id', '98815/9881.50/0 1007/100.70 178 in_custody completed');
  PERFORM rehearsal.t('J5 and nobody reads that it was delivered', NULL, NULL, nobody || 'SELECT rehearsal.minutes_ago(30)' || s || run || 'AS ' || olga || s ||
    'SELECT public.admin_take_business_parcel(rehearsal.ride(), ''support'', ''Lo tiene Marta'')::text' || s || 'SELECT rehearsal.told(rehearsal.ride())', 'send-push: Tu envío no se pudo entregar | send-push: Viaje completado | send-sms: TriciGo: Tu envío no se pudo entregar. TriciGo tiene el paquete. Escríbele a soporte para recuperarlo.');
  PERFORM rehearsal.t('J6 a state that is not the one on the screen', NULL, NULL, nobody || 'AS ' || olga || s || held, 'P0001:parcel_changed');
  PERFORM rehearsal.t('J7 another person of the team has it', NULL, NULL, nobody || 'SELECT rehearsal.minutes_ago(30)' || s || run || 'AS ' || eva || s || held || s || 'AS ' || olga || s || replace(held, '''support''', '''held'''), 'P0001:ride_owned_by_other');
  PERFORM rehearsal.t('J8 the shop is not the team', NULL, NULL, nobody || 'AS ' || ana || s || held, '42501:parcel_not_allowed');
  PERFORM rehearsal.t('J9 the list of the panel', NULL, NULL, nobody || 'SELECT rehearsal.minutes_ago(30)' || s || run || 'AS ' || olga || s || 'SELECT concat_ws(''/'', business_name, kind, state, reason, report_distance_m) FROM public.admin_open_business_parcels()', 'Empresa A/delivery/support/nobody_there/0');
  PERFORM rehearsal.t('J10 and nobody else reads it', NULL, NULL, 'AS ' || ana || s || 'SELECT count(*)::text FROM public.admin_open_business_parcels()', '42501:parcel_not_allowed');
  PERFORM rehearsal.t('J11 the tables are closed to the apps', ana, 'authenticated', 'SELECT count(*)::text FROM public.business_parcels', '42501:permission denied for table business_parcels');
  PERFORM rehearsal.t('J12 and the functions open to who signs in', fede, 'authenticated', 'SELECT COALESCE(public.get_driver_parcel(gen_random_uuid())::text, ''nothing'')', 'nothing');
  PERFORM rehearsal.t('J13 but not to the public', NULL, 'anon', 'SELECT public.get_driver_parcel(gen_random_uuid())::text', '42501:permission denied for function get_driver_parcel');
END
$tests$;
