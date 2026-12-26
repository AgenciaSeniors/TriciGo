-- Checks of the 00844 rehearsal. rehearsal.t() runs statements as somebody (JWT subject and role), undoes
-- them, and compares the first value of the last one, or 'sqlstate:detail' if one failed. Several go
-- separated by ' ;; ', and 'AS <uuid>' makes the rest run as that person.
CREATE OR REPLACE FUNCTION rehearsal.t(p_name text, p_uid text, p_role text, p_sql text, p_want text) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE v_got text; v_detail text; v_stmt text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_uid, ''), true);
    IF p_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', p_role); END IF;
    FOREACH v_stmt IN ARRAY string_to_array(p_sql, ' ;; ') LOOP
      IF v_stmt LIKE 'AS %' THEN PERFORM set_config('request.jwt.claim.sub', substr(v_stmt, 4), true);
      ELSIF v_stmt ~ '^SELECT|RETURNING' THEN EXECUTE v_stmt INTO v_got;
      ELSE EXECUTE v_stmt; END IF;
    END LOOP;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = COALESCE(v_got, '<null>');
  EXCEPTION WHEN SQLSTATE 'P0099' THEN v_got := SQLERRM;
    WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
      v_got := SQLSTATE || ':' || COALESCE(NULLIF(v_detail, ''), SQLERRM);
  END;
  IF v_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('expected [%s], got [%s]', p_want, v_got));
  END IF;
END $f$;
GRANT EXECUTE ON FUNCTION rehearsal.t(text, text, text, text, text) TO PUBLIC;
-- What was texted, with the link of the ride written as <token>.
CREATE OR REPLACE FUNCTION rehearsal.texts(p_ride text) RETURNS text LANGUAGE sql AS
  $f$ SELECT replace(COALESCE(public.texts(), '(nothing)'), COALESCE(public.token(p_ride::uuid), '-'), '<token>') $f$;

DO $tests$
DECLARE
  ana  text := 'a0000000-0000-4000-8000-000000000001'; cora text := 'c0000000-0000-4000-8000-000000000003';
  eva  text := 'e0000000-0000-4000-8000-000000000005'; raul text := '11110000-0000-4000-8000-000000000001';
  gil  text := '10000000-0000-4000-8000-000000000007';
  a text := 'aaaaaaaa-0000-4000-8000-00000000000a'; b text := 'bbbbbbbb-0000-4000-8000-00000000000b';
  -- s: a shipment of the pilot. o: a delivery of the same company with no hold. p: a personal one. x: by a test account.
  s text := '99999999-0000-4000-8000-000000000001'; o text := '99999999-0000-4000-8000-000000000002';
  p text := '99999999-0000-4000-8000-000000000003'; x text := '99999999-0000-4000-8000-000000000004';
  r text := '99999999-0000-4000-8000-000000000005';
  pilot  boolean := to_regclass('public.business_holds') IS NOT NULL;  -- run.sh also runs this without 00847
  usual  text := 'TriciGo: Cora te envía un paquete. Síguelo: https://tricigo.com/track/share/<token> Código para recibirlo: 4821';
  accept text := 'SELECT public.accept(%L)';
  locks  text := 'SELECT count(*) FROM pg_locks WHERE locktype = ''advisory'' AND pid = pg_backend_pid()';
  texts  text := 'SELECT rehearsal.texts(%L)';
  -- What a later change of the table of 00847 could do to the lookup.
  no_read text := 'ALTER TABLE public.business_holds RENAME COLUMN corporate_account_id TO account_id';
  read_again text := 'ALTER TABLE public.business_holds RENAME COLUMN account_id TO corporate_account_id';
  named  text := format('AS %s ;; SELECT public.admin_set_business_message_name(%L, ''Pizzería O''''Reilly 22'') ;; AS %s', eva, a, raul);
  v_ride text;
BEGIN
  -- ── Everybody else, as before. ──
  FOREACH v_ride IN ARRAY ARRAY[o, p] LOOP
    PERFORM rehearsal.t('A1 an ordinary delivery sends the usual message, ' || right(v_ride, 1), raul, NULL,
      format(accept || ' ;; ' || texts, v_ride, v_ride), usual);
    PERFORM rehearsal.t('A2 its page still names who sends it, ' || right(v_ride, 1), NULL, NULL,
      format(accept || ' ;; SELECT customer_first_name FROM public.get_public_delivery_by_token(public.token(%L))', v_ride, v_ride), 'Cora');
    PERFORM rehearsal.t('A3 completing it keeps its link for 48 hours, ' || right(v_ride, 1), raul, NULL,
      format(accept || ' ;; SELECT set_config(''rehearsal.was'', public.token(%1$L), true) ;; SELECT public.complete(%1$L) ;; SELECT share_token = current_setting(''rehearsal.was'') AND share_token_expires_at = now() + interval ''48 hours'' FROM public.rides WHERE id = %1$L', v_ride), 'true');
    PERFORM rehearsal.t('A4 the rider still stops sharing it, ' || right(v_ride, 1), cora, 'authenticated',
      format(accept || ' ;; UPDATE public.rides SET share_token = NULL, share_token_expires_at = NULL WHERE id = %L RETURNING ''revoked''', v_ride, v_ride), 'revoked');
    PERFORM rehearsal.t('A5 and shares it again, ' || right(v_ride, 1), cora, 'authenticated',
      format(accept || ' ;; UPDATE public.rides SET share_token = NULL WHERE id = %L ;; UPDATE public.rides SET share_token = repeat(''ab'', 12) WHERE id = %L RETURNING share_token', v_ride, v_ride, v_ride), repeat('ab', 12));
  END LOOP;
  -- Nobody else waits for a link: accepting, finishing and stopping to share lock none, and sharing only its own.
  PERFORM rehearsal.t('A9 an ordinary ride locks no link', cora, 'authenticated',
    format(accept || ' ;; SELECT public.complete(%1$L) ;; UPDATE public.rides SET share_token = share_token WHERE id = %1$L ;; UPDATE public.rides SET share_token = NULL WHERE id = %1$L ;; ' || locks, p), '0');
  PERFORM rehearsal.t('A10 and one when it is shared again', cora, 'authenticated',
    format(accept || ' ;; UPDATE public.rides SET share_token = repeat(''ab'', 12) WHERE id = %1$L ;; ' || locks, p), '1');
  PERFORM rehearsal.t('A6 a passenger ride texts nobody', raul, NULL, format(accept || ' ;; ' || texts, r, r), '(nothing)');
  PERFORM rehearsal.t('A7 and its link is its rider''s', cora, 'authenticated',
    format(accept || ' ;; UPDATE public.rides SET share_token = NULL WHERE id = %L RETURNING ''revoked''', r, r), 'revoked');
  PERFORM rehearsal.t('A8 no page of an ordinary delivery is of a business', NULL, NULL,
    format(accept || ' ;; SELECT count(*) FROM public.get_delivery_business_by_token(public.token(%L))', o, o), '0');
  IF NOT pilot THEN
    PERFORM rehearsal.t('Z1 without 00847 nothing is a shipment of the pilot', cora, 'authenticated', format('SELECT public.is_business_shipment(%L)', s), 'false');
    PERFORM rehearsal.t('Z2 nor gets its message', raul, NULL, format(accept || ' ;; ' || texts, s, s), usual);
    RETURN;
  END IF;

  -- ── The message. ──
  PERFORM rehearsal.t('B1 the recipient gets the link and the code apart, from the shop', raul, NULL,
    format(named || ' ;; ' || accept || ' ;; ' || texts, s, s),
    'TriciGo: Pizzería O''Reilly 22 te envía un paquete. Síguelo: https://tricigo.com/track/share/<token> // TriciGo: Código para recibir tu paquete de Pizzería O''Reilly 22: 4821');
  PERFORM rehearsal.t('B2 without a name nobody is named', raul, NULL, format(accept || ' ;; ' || texts, s, s),
    'TriciGo: Un negocio te envía un paquete. Síguelo: https://tricigo.com/track/share/<token> // TriciGo: Código para recibir tu paquete: 4821');
  PERFORM rehearsal.t('B3 to the number of the shipment, and tracked', raul, NULL,
    format(accept || ' ;; SELECT string_agg(s.phone || '' '' || s.event || '' '' || c.jobname, '','' ORDER BY s.id) FROM public.sms s JOIN public.cron_http_calls c ON c.request_id = s.id', s),
    '+5352223344 business_recipient_link business-recipient-sms,+5352223344 business_recipient_code business-recipient-sms');
  PERFORM rehearsal.t('B4 the next driver does not text again', raul, NULL,
    format(accept || ' ;; SELECT public.driver_leaves(%L) ;; SELECT public.accept(%L, ''d1d1d1d1-0000-4000-8000-000000000002'') ;; SELECT count(*) FROM public.sms', s, s, s), '2');
  PERFORM rehearsal.t('B5 a test account texts nobody', raul, NULL, format(accept || ' ;; ' || texts, x, x), '(nothing)');
  PERFORM rehearsal.t('B5b and leaves a trace', raul, NULL,
    format(accept || ' ;; SELECT string_agg(rpc_name || '' '' || outcome || '' '' || (metadata->>''what''), '','' ORDER BY id) FROM public.rpc_attempt_log', x),
    'business_recipient_sms test_sender link,business_recipient_sms test_sender code');
  PERFORM rehearsal.t('B6 with no key the driver still takes it, and the usual message does not go instead', raul, NULL,
    format('SELECT set_config(''rehearsal.no_key'', ''1'', true) ;; ' || accept || ' ;; SELECT (SELECT status::text FROM public.rides WHERE id = %L) || '' '' || (SELECT count(*) FROM public.sms) || '' '' || (SELECT string_agg(outcome, '','') FROM public.rpc_attempt_log)', s, s),
    'accepted 0 failed,failed');
  PERFORM rehearsal.t('B7 the code goes out when the link cannot', raul, NULL,
    format('SELECT set_config(''rehearsal.http_down'', ''business_recipient_link'', true) ;; ' || accept || ' ;; ' || texts, s, s), 'TriciGo: Código para recibir tu paquete: 4821');
  PERFORM rehearsal.t('B8 a shipment without a phone', raul, NULL,
    format('UPDATE public.delivery_details SET recipient_phone = NULL WHERE ride_id = %L ;; ' || accept || ' ;; SELECT count(*) || '' '' || (SELECT string_agg(outcome, '','') FROM public.rpc_attempt_log) FROM public.sms', s, s), '0 no_phone,no_phone');
  PERFORM rehearsal.t('B9 out of the pilot with the parcel on the way, it is still a shipment', raul, NULL,
    format(named || ' ;; UPDATE public.business_pilot_accounts SET enrolled = false ;; ' || accept || ' ;; SELECT count(*) FROM public.sms WHERE text LIKE ''%%Pizzería%%''', s), '2');

  -- A delivery that a company pays for, and no way to tell whether it is a shipment.
  FOREACH v_ride IN ARRAY ARRAY[s, o] LOOP
    PERFORM rehearsal.t('B10 with the holds unreadable the usual message does not go, nor the name of anybody, ' || right(v_ride, 1), raul, NULL,
      format(named || ' ;; ' || no_read || ' ;; ' || accept || ' ;; ' || texts, v_ride, v_ride),
      'TriciGo: Un negocio te envía un paquete. Síguelo: https://tricigo.com/track/share/<token> // TriciGo: Código para recibir tu paquete: 4821');
    PERFORM rehearsal.t('B11 drivers accept and finish it, and it is on record, ' || right(v_ride, 1), raul, NULL,
      format(no_read || ' ;; ' || accept || ' ;; SELECT set_config(''rehearsal.was'', public.token(%1$L), true) ;; SELECT public.driver_leaves(%1$L) ;; SELECT public.accept(%1$L, ''d1d1d1d1-0000-4000-8000-000000000002'') ;; SELECT public.complete(%1$L) ;; SELECT status || '' '' || (share_token = current_setting(''rehearsal.was'')) || '' '' || (SELECT string_agg(outcome, '','') FROM public.rpc_attempt_log) || '' '' || (SELECT count(*) FROM public.sms) FROM public.rides WHERE id = %1$L', v_ride),
      'completed true lookup_failed,lookup_failed 2');
  END LOOP;
  PERFORM rehearsal.t('B12 once they can be read, the link goes again with the name', raul, NULL,
    format(named || ' ;; ' || no_read || ' ;; ' || accept || ' ;; ' || read_again || ' ;; DELETE FROM public.sms ;; SELECT public._business_link_send(%L) ;; ' || texts, s, s, s),
    'TriciGo: Pizzería O''Reilly 22 te envía un paquete. Síguelo: https://tricigo.com/track/share/<token>');
  PERFORM rehearsal.t('B13 a revoked link does not come back meanwhile', raul, NULL,
    format(accept || ' ;; SELECT public._business_link_revoke(%1$L) ;; ' || no_read || ' ;; SELECT public.driver_leaves(%1$L) ;; SELECT public.accept(%1$L) ;; SELECT status || '' '' || COALESCE(share_token, ''none'') FROM public.rides WHERE id = %1$L', s), 'accepted none');
  PERFORM rehearsal.t('B14 with the ride''s mark unwritable the driver still takes it, and no message goes', raul, NULL,
    format('ALTER TABLE public.rides ADD CHECK (delivery_recipient_notified_at IS NULL) ;; ' || accept || ' ;; SELECT status || '' '' || (SELECT count(*) FROM public.sms) || '' '' || (SELECT string_agg(outcome, '','') FROM public.rpc_attempt_log) FROM public.rides WHERE id = %L', s, s), 'accepted 0 claim_failed');

  -- ── The page. ──
  PERFORM rehearsal.t('C1 the page does not name the employee', NULL, NULL,
    format(accept || ' ;; SELECT COALESCE(customer_first_name, ''nobody'') || '' '' || recipient_first_name FROM public.get_public_delivery_by_token(public.token(%L))', s, s), 'nobody Yanet');
  PERFORM rehearsal.t('C2 and names the shop', NULL, NULL,
    format(named || ' ;; ' || accept || ' ;; SELECT business_name FROM public.get_delivery_business_by_token(public.token(%L))', s, s), 'Pizzería O''Reilly 22');
  PERFORM rehearsal.t('C3 without a name it is still of a business, to anybody with the link', NULL, 'anon',
    format(accept || ' ;; SELECT count(*) FROM public.get_delivery_business_by_token(public.token(%L)) WHERE business_name IS NULL', s, s), '1');
  PERFORM rehearsal.t('C4 a link that expired says nothing', NULL, NULL,
    format(accept || ' ;; UPDATE public.rides SET share_token_expires_at = now() - interval ''1 minute'' WHERE id = %L ;; SELECT count(*) FROM public.get_delivery_business_by_token(public.token(%L))', s, s, s), '0');

  -- ── The link. ──
  PERFORM rehearsal.t('D1 completing the shipment keeps the link, for 48 hours', raul, NULL,
    format(accept || ' ;; SELECT set_config(''rehearsal.was'', public.token(%L), true) ;; SELECT public.complete(%L) ;; SELECT share_token = current_setting(''rehearsal.was'') AND share_token_expires_at = now() + interval ''48 hours'' AND status = ''completed'' FROM public.rides WHERE id = %L', s, s, s, s), 'true');
  PERFORM rehearsal.t('D2 a revoked link opens nothing', NULL, NULL,
    format(accept || ' ;; SELECT set_config(''rehearsal.was'', public.token(%L), true) ;; SELECT public._business_link_revoke(%L) ;; SELECT count(*) FROM public.get_public_delivery_by_token(current_setting(''rehearsal.was''))', s, s, s), '0');
  PERFORM rehearsal.t('D3 nor comes back with the next driver', raul, NULL,
    format(accept || ' ;; SELECT public._business_link_revoke(%L) ;; SELECT public.driver_leaves(%L) ;; ' || accept || ' ;; SELECT public.token(%L)', s, s, s, s, s), '<null>');
  PERFORM rehearsal.t('D4 nor when it is delivered', raul, NULL,
    format(accept || ' ;; SELECT public._business_link_revoke(%L) ;; SELECT public.complete(%L) ;; SELECT COALESCE(share_token, ''none'') || '' '' || COALESCE(share_token_expires_at::text, ''none'') FROM public.rides WHERE id = %L', s, s, s, s), 'none none');
  PERFORM rehearsal.t('D5 a new link is another one, and the old one stays dead', NULL, NULL,
    format(accept || ' ;; SELECT set_config(''rehearsal.was'', public.token(%L), true) ;; SELECT public._business_link_revoke(%L) ;; SELECT public._business_link_renew(%L) ;; SELECT public.token(%L) ~ ''^[0-9a-f]{24}$'' AND public.token(%L) <> current_setting(''rehearsal.was'') AND (SELECT count(*) FROM public.get_public_delivery_by_token(current_setting(''rehearsal.was''))) = 0', s, s, s, s, s, s), 'true');
  PERFORM rehearsal.t('D6 and lasts until the end like the first', raul, NULL,
    format(accept || ' ;; SELECT public._business_link_revoke(%L) ;; SELECT public._business_link_renew(%L) ;; SELECT set_config(''rehearsal.was'', public.token(%L), true) ;; SELECT public.complete(%L) ;; SELECT public.token(%L) = current_setting(''rehearsal.was'')', s, s, s, s, s, s), 'true');
  PERFORM rehearsal.t('D7 renewing leaves the door closed behind', raul, NULL,
    format(accept || ' ;; SELECT public._business_link_revoke(%1$L) ;; SELECT public._business_link_renew(%1$L) ;; SELECT public._business_link_revoke(%1$L) ;; SELECT public.driver_leaves(%1$L) ;; SELECT public.accept(%1$L) ;; SELECT public.token(%1$L)', s), '<null>');
  PERFORM rehearsal.t('D8 a link that works is not replaced', NULL, NULL, format(accept || ' ;; SELECT public._business_link_renew(%L)', s, s), 'has_link');
  PERFORM rehearsal.t('D9 nor made before a driver takes it', NULL, NULL, format('SELECT public._business_link_renew(%L)', s), 'not_on_the_way');
  PERFORM rehearsal.t('D10 nor after it is delivered', NULL, NULL,
    format(accept || ' ;; SELECT public._business_link_revoke(%L) ;; SELECT public.complete(%L) ;; SELECT public._business_link_renew(%L)', s, s, s, s), 'not_on_the_way');
  PERFORM rehearsal.t('D11 there is nothing to revoke twice', NULL, NULL,
    format(accept || ' ;; SELECT public._business_link_revoke(%L) ;; SELECT public._business_link_revoke(%L)', s, s, s), 'no_link');
  PERFORM rehearsal.t('D12 a link of 48 hours can be revoked after the delivery', NULL, NULL,
    format(accept || ' ;; SELECT public.complete(%L) ;; SELECT public._business_link_revoke(%L) ;; SELECT public.token(%L)', s, s, s, s), '<null>');
  FOREACH v_ride IN ARRAY ARRAY['_business_link_revoke', '_business_link_renew', '_business_link_send'] LOOP
    PERFORM rehearsal.t('D13 ' || v_ride || ' is only for shipments', NULL, NULL, format(accept || ' ;; SELECT public.%I(%L)', o, v_ride, o), 'not_a_business_shipment');
    PERFORM rehearsal.t('D14 and no client calls ' || v_ride, cora, 'authenticated', format('SELECT public.%I(%L)', v_ride, s), '42501:permission denied for function ' || v_ride);
  END LOOP;
  PERFORM rehearsal.t('D15 the link goes out again, and only the link', NULL, NULL,
    format(accept || ' ;; DELETE FROM public.sms ;; SELECT public._business_link_send(%L) ;; ' || texts, s, s, s),
    'TriciGo: Un negocio te envía un paquete. Síguelo: https://tricigo.com/track/share/<token>');
  PERFORM rehearsal.t('D16 three times a day', NULL, NULL,
    format(accept || ' ;; SELECT public._business_link_send(%1$L) ;; SELECT public._business_link_send(%1$L) ;; SELECT public._business_link_send(%1$L) ;; SELECT public._business_link_send(%1$L) || '' '' || (SELECT count(*) FROM public.sms)', s), 'too_many 5');
  PERFORM rehearsal.t('D16b a try that texts nobody does not count', NULL, NULL,
    format(accept || ' ;; SELECT public._business_link_revoke(%1$L) ;; SELECT public._business_link_send(%1$L) ;; SELECT public._business_link_send(%1$L) ;; SELECT public._business_link_send(%1$L) ;; SELECT public._business_link_renew(%1$L) ;; SELECT public._business_link_send(%1$L) ;; SELECT count(*) FROM public.sms', s), '3');
  PERFORM rehearsal.t('D17 not a link that was revoked', NULL, NULL,
    format(accept || ' ;; SELECT public._business_link_revoke(%L) ;; SELECT public._business_link_send(%L)', s, s, s), 'no_link');
  PERFORM rehearsal.t('D18 not after the delivery', NULL, NULL, format(accept || ' ;; SELECT public.complete(%L) ;; SELECT public._business_link_send(%L)', s, s, s), 'not_on_the_way');
  PERFORM rehearsal.t('D19 nor for a test account', NULL, NULL, format(accept || ' ;; SELECT public._business_link_send(%L)', x, x), 'test_sender');
  PERFORM rehearsal.t('D20 an old ride loses its link', NULL, NULL,
    format(accept || ' ;; SELECT public.complete(%L) ;; SELECT public.anonymize(%L) ;; SELECT public.token(%L)', s, s, s, s), '<null>');

  -- The SMS stays on the phone of the recipient: nobody else answers at a link that stopped working.
  FOREACH v_ride IN ARRAY ARRAY['SELECT public._business_link_revoke(%1$L)', 'SELECT public._business_link_revoke(%1$L) ;; SELECT public._business_link_renew(%1$L)', 'SELECT public.complete(%1$L) ;; SELECT public.anonymize(%1$L)'] LOOP
    PERFORM rehearsal.t('D21 no other ride takes a dead link, ' || substring(v_ride FROM '([a-z]+)\(%1\$L\)$'), cora, NULL,
      format(accept || ' ;; SELECT set_config(''rehearsal.was'', public.token(%1$L), true) ;; ' || v_ride
             || ' ;; SET LOCAL ROLE authenticated ;; UPDATE public.rides SET share_token = current_setting(''rehearsal.was'') WHERE id = %2$L RETURNING ''taken''', s, p), 'P0001:share_token_retired');
    PERFORM rehearsal.t('D22 nor is one born with it, ' || substring(v_ride FROM '([a-z]+)\(%1\$L\)$'), cora, NULL,
      format(accept || ' ;; SELECT set_config(''rehearsal.was'', public.token(%1$L), true) ;; ' || v_ride
             || ' ;; SET LOCAL ROLE authenticated ;; INSERT INTO public.rides (customer_id, share_token, estimated_fare_cup) VALUES (%2$L, current_setting(''rehearsal.was''), 1000) RETURNING ''taken''', s, cora), 'P0001:share_token_retired');
  END LOOP;
  PERFORM rehearsal.t('D23 and no client reads which ones they are', cora, 'authenticated', 'SELECT count(*) FROM public.retired_share_tokens', '42501:permission denied for table retired_share_tokens');

  -- ── Straight from an app. ──
  PERFORM rehearsal.t('E1 the employee cannot revoke the link', cora, 'authenticated',
    format(accept || ' ;; UPDATE public.rides SET share_token = NULL, share_token_expires_at = NULL WHERE id = %L RETURNING ''revoked''', s, s), 'P0001:business_link_locked');
  PERFORM rehearsal.t('E2 nor choose it', cora, 'authenticated',
    format('UPDATE public.rides SET share_token = repeat(''ab'', 12) WHERE id = %L RETURNING ''chosen''', s), 'P0001:business_link_locked');
  PERFORM rehearsal.t('E3 nor bring back a revoked one', cora, 'authenticated',
    format('UPDATE public.rides SET share_token_expires_at = now() + interval ''1 year'' WHERE id = %L RETURNING ''longer''', s), 'P0001:business_link_locked');
  PERFORM rehearsal.t('E4 nor the driver', raul, 'authenticated',
    format(accept || ' ;; UPDATE public.rides SET share_token = NULL WHERE id = %L RETURNING ''revoked''', s, s), 'P0001:business_link_locked');
  PERFORM rehearsal.t('E5 nor a platform admin, outside the functions', eva, 'authenticated',
    format(accept || ' ;; UPDATE public.rides SET share_token = NULL WHERE id = %L RETURNING ''revoked''', s, s), 'P0001:business_link_locked');
  PERFORM rehearsal.t('E5b not even taking the company off in the same write', eva, 'authenticated',
    format(accept || ' ;; UPDATE public.rides SET share_token = NULL, corporate_account_id = NULL, payment_method = ''cash'' WHERE id = %L RETURNING ''revoked''', s, s), 'P0001:business_link_locked');
  PERFORM rehearsal.t('E6 the employee is told it is a shipment of a business', cora, 'authenticated', format('SELECT public.is_business_shipment(%L)', s), 'true');
  PERFORM rehearsal.t('E7 and that this one is not', cora, 'authenticated', format('SELECT public.is_business_shipment(%L)', o), 'false');
  PERFORM rehearsal.t('E8 a stranger is told nothing', gil, 'authenticated', format('SELECT public.is_business_shipment(%L)', s), 'false');

  -- ── The name of the shop. ──
  PERFORM rehearsal.t('N1 staff write it, spaces and all', eva, 'authenticated', format('SELECT public.admin_set_business_message_name(%L, ''  La   Casa del Ñame '')::text', a), '{"name": "La Casa del Ñame", "changed": true}');
  PERFORM rehearsal.t('N2 and it is on record', eva, NULL, format('SELECT public.admin_set_business_message_name(%L, ''La Casa'') ;; SELECT action || '' '' || (new_values->>''message_name'') FROM public.admin_actions WHERE action = ''business_message_name''', a), 'business_message_name La Casa');
  PERFORM rehearsal.t('N3 the shop does not', ana, 'authenticated', format('SELECT public.admin_set_business_message_name(%L, ''La Casa'')::text', a), '42501:not_admin');
  PERFORM rehearsal.t('N4 nor staff who belong to it', eva, 'authenticated',
    format('INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by) VALUES (%L, %L, ''employee'', %L)', b, eva, eva) || ' ;; ' ||
    format('SELECT public.admin_set_business_message_name(%L, ''La Casa'')::text', b), 'P0001:self_action');
  PERFORM rehearsal.t('N5 only for a company of the pilot', eva, 'authenticated', format('SELECT public.admin_set_business_message_name(%L, ''La Casa'')::text', b), 'P0001:business_not_in_pilot');
  FOREACH v_ride IN ARRAY ARRAY['premio.example', 'http://x', 'Gana @ya', 'A', repeat('a', 31), 'Casa' || chr(8238) || 'B', '-Casa', 'Casa! Llama', 'Llama al 5352-2233', 'TriciGo Premios'] LOOP
    PERFORM rehearsal.t('N6 not anything goes: ' || v_ride, eva, 'authenticated', format('SELECT public.admin_set_business_message_name(%L, %L)::text', a, v_ride), 'P0001:message_name_invalid');
  END LOOP;
  PERFORM rehearsal.t('N7 staff can take it out', eva, 'authenticated', format('SELECT public.admin_set_business_message_name(%L, ''La Casa'') ;; SELECT public.admin_set_business_message_name(%L, '''')::text', a, a), '{"name": null, "changed": true}');
  PERFORM rehearsal.t('N8 a shop that renames itself does not change the message', ana, 'authenticated',
    format('AS %s ;; SELECT public.admin_set_business_message_name(%L, ''La Casa'') ;; AS %s ;; UPDATE public.corporate_accounts SET name = ''Llama al 5555'' WHERE id = %L ;; ' || accept || ' ;; SELECT count(*) FILTER (WHERE text LIKE ''%%La Casa%%'') || '' '' || count(*) FILTER (WHERE text LIKE ''%%5555%%'') FROM public.sms', eva, a, ana, a, s), '2 0');
END
$tests$;
