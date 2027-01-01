-- Checks of the rehearsal of 00879. A check that does not hold inserts a row into rehearsal._t_fail.
CREATE FUNCTION pg_temp.is_so(p_name text, p_ok boolean, p_got text DEFAULT NULL) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail SELECT p_name, p_got WHERE p_ok IS NOT TRUE $$;
-- Each group undoes what it wrote: what stays is its list of checks.

-- ── The parcel nobody received ──
DO $t$
DECLARE
  v_title text[];
  v_to    jsonb;
  v_body  text;
BEGIN
  INSERT INTO public.users (id, full_name, role, is_active, is_test) VALUES
    ('a0000000-0000-4000-8000-000000000001', 'Ana Real', 'customer', true, false),
    ('a0000000-0000-4000-8000-000000000002', 'Tito Prueba', 'customer', true, true),
    ('a0000000-0000-4000-8000-000000000003', 'Olga', 'operator', true, false),
    ('a0000000-0000-4000-8000-000000000004', 'Eva', 'admin', true, false),
    ('a0000000-0000-4000-8000-000000000005', 'Gone', 'admin', false, false),
    ('a0000000-0000-4000-8000-000000000006', 'Marta', 'marketing', true, false);
  INSERT INTO public.rides (id, customer_id, dropoff_address) VALUES
    ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Calle 10 #5'),
    ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'Calle 10 #5'),
    ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000002', NULL),
    ('b0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-0000000000ff', 'Calle 10 #5');
  TRUNCATE net.http_request_queue;
  PERFORM public._business_parcel_tell_team(r.id, 'El negocio no respondió en 30 minutos.') FROM public.rides r ORDER BY r.id;
  SELECT array_agg(q.body ->> 'title' ORDER BY q.id), (array_agg(q.body -> 'user_ids' ORDER BY q.id))[2], (array_agg(q.body ->> 'body' ORDER BY q.id))[2]
    INTO v_title, v_to, v_body FROM net.http_request_queue q;
  PERFORM pg_temp.is_so('T1 a real shipment: as before', v_title[1] = 'Paquete sin entregar · Calle 10 #5', v_title[1]);
  PERFORM pg_temp.is_so('T2 one of a test account says so first', v_title[2] = '[Prueba] Paquete sin entregar · Calle 10 #5', v_title[2]);
  PERFORM pg_temp.is_so('T3 also without an address', v_title[3] = '[Prueba] Paquete sin entregar · sin dirección', v_title[3]);
  PERFORM pg_temp.is_so('T4 nobody knows who asked for it: it is told all the same', v_title[4] = 'Paquete sin entregar · Calle 10 #5', v_title[4]);
  PERFORM pg_temp.is_so('T5 to the same people', jsonb_array_length(v_to) = 2 AND v_to @> '["a0000000-0000-4000-8000-000000000003", "a0000000-0000-4000-8000-000000000004"]', v_to::text);
  PERFORM pg_temp.is_so('T6 and with the same text', v_body = 'El negocio no respondió en 30 minutos. · Envío b0000000', v_body);
END
$t$;

-- ── The money operation sent twice ──
DO $t$
DECLARE
  v_key  uuid := 'c0000000-0000-4000-8000-000000000001';
  v_text text;
  v_code text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000004', true);
  PERFORM public._admin_money_claim(v_key, 'adjust', '{"amount_cup": 12500, "user_id": "a0000000-0000-4000-8000-000000000001"}');
  UPDATE public.admin_money_receipts SET answer = '{"ok": true}' WHERE request_id = v_key;
  PERFORM pg_temp.is_so('M1 the same one again answers the first', public._admin_money_claim(v_key, 'adjust', '{"amount_cup": 12500, "user_id": "a0000000-0000-4000-8000-000000000001"}') = '{"ok": true, "repeated": true}');
  BEGIN
    PERFORM public._admin_money_claim(v_key, 'adjust', '{"amount_cup": 300, "user_id": "a0000000-0000-4000-8000-000000000001"}');
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_text = MESSAGE_TEXT, v_code = PG_EXCEPTION_DETAIL;
  END;
  PERFORM pg_temp.is_so('M2 another amount: what was done, in TriciCoin', v_text = 'Este movimiento ya se hizo (12,500 TriciCoin a Ana R.). Cierra la ventana y revisa el saldo antes de hacer otro.', v_text);
  PERFORM pg_temp.is_so('M3 with the same code', v_code = 'money_key_reused', v_code);
END
$t$;

-- ── Nobody gets in with the code ──
-- email ROUTES -> the email of an outage with that value of sms_routes (NULL: there is no row), and no trace of it stays.
CREATE FUNCTION pg_temp.email(p_routes jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_email text;
BEGIN
  BEGIN
    DELETE FROM public.platform_config WHERE key = 'sms_routes' OR (key LIKE 'sms_login_%' AND key NOT LIKE 'sms_login_watch_%');
    INSERT INTO public.platform_config (key, value) SELECT 'sms_routes', p_routes WHERE p_routes IS NOT NULL;
    TRUNCATE public.rate_limits, public.otp_codes, net.http_request_queue, public.cron_http_calls, public.sms_deliveries;
    INSERT INTO public.rate_limits (key, window_start, count) SELECT 'send-sms-otp:phone:+5355000' || g, now() - interval '30 minutes', 1 FROM generate_series(1, 5) g;
    INSERT INTO public.sms_deliveries (request_id, provider, status, created_at) VALUES ('1', 'digits', 'delivered', now()), ('2', 'digits', 'delivered', now()),
      ('3', 'digits', 'sent', now()), ('4', 'd7', 'un_delivered', now()), ('5', 'd7', 'delivered', now() - interval '2 hours');
    PERFORM public.check_sms_login_flow();
    SELECT string_agg(DISTINCT q.body ->> 'template', '##') INTO v_email FROM net.http_request_queue q WHERE q.url LIKE '%/send-email';
    RAISE EXCEPTION USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN RETURN v_email;
  END;
END $$;
DO $t$
DECLARE
  v_two text := pg_temp.email('{"+536": ["digits", "d7"], "default": ["digits", "d7"]}');
  v_one text := pg_temp.email('{"default": ["digits"]}');
  r    record;
BEGIN
  PERFORM pg_temp.is_so('S1 the order of the route table', v_two LIKE '%Los códigos salen por%>Digits Cloud, después D7</td>%', v_two);
  PERFORM pg_temp.is_so('S2 the receipts of each one, of the last hour', v_two LIKE '%Acuses de Digits Cloud en la última hora%>delivered: 2 · sent: 1</td>%' AND v_two LIKE '%Acuses de D7 en la última hora%>un_delivered: 1</td>%', v_two);
  PERFORM pg_temp.is_so('S3 and its balance', v_two LIKE '%Último saldo leído de Digits Cloud%>$42.5</td>%' AND v_two LIKE '%Último saldo leído de D7%>$13.473</td>%', v_two);
  PERFORM pg_temp.is_so('S4 where to look at the balance, in that order', v_two LIKE '%<b>El saldo</b>: Digits Cloud en <code>portal.totp.digits-cloud.com</code>, D7 en <code>app.d7networks.com</code>.%', v_two);
  PERFORM pg_temp.is_so('S5 D7 first when the table says so', pg_temp.email('{"default": ["d7", "digits"]}') LIKE '%>D7, después Digits Cloud</td>%');
  PERFORM pg_temp.is_so('S6 without D7 in the route, D7 is not named', v_one LIKE '%>Digits Cloud</td>%' AND v_one NOT LIKE '%D7%', v_one);
  PERFORM pg_temp.is_so('S7 the table as the panel saves it, a text', pg_temp.email(to_jsonb('{"default": ["digits", "d7"]}'::text)) LIKE '%>Digits Cloud, después D7</td>%');
  -- The sender uses D7 in all of these (_shared/sms.ts), and the email goes out.
  FOR r IN SELECT * FROM (VALUES ('no row', NULL::jsonb), ('a broken text', '"{default: digits"'), ('no default', '{"+536": ["digits"]}'), ('a default that is not a list', '{"default": "digits"}'),
      ('an empty list', '{"default": []}'), ('a provider nobody knows', '{"default": ["prelude"]}'), ('a number', '7')) v(what, routes) LOOP
    PERFORM pg_temp.is_so('S8 D7, with ' || r.what, pg_temp.email(r.routes) LIKE '%Los códigos salen por%>D7</td>%', pg_temp.email(r.routes));
  END LOOP;
  PERFORM pg_temp.is_so('S9 one that nobody knows is left out', pg_temp.email('{"default": ["prelude", "digits"]}') LIKE '%>Digits Cloud</td>%');
END
$t$;
-- No receipts and no balance: the email still goes out.
DO $t$
DECLARE v_email text;
BEGIN
  DELETE FROM public.platform_config WHERE key IN ('sms_digits_balance_usd', 'sms_login_status', 'sms_login_alerted_status', 'sms_login_alerted_at');
  INSERT INTO public.platform_config (key, value) VALUES ('sms_routes', '{"default": ["digits", "d7"]}');
  TRUNCATE net.http_request_queue;
  INSERT INTO public.rate_limits (key, window_start, count) SELECT 'send-sms-otp:phone:+5355000' || g, now() - interval '30 minutes', 1 FROM generate_series(1, 5) g;
  PERFORM public.check_sms_login_flow();
  SELECT min(q.body ->> 'template') INTO v_email FROM net.http_request_queue q WHERE q.url LIKE '%/send-email';
  PERFORM pg_temp.is_so('S10 nothing read yet', v_email LIKE '%Acuses de Digits Cloud en la última hora%>ninguno</td>%' AND v_email LIKE '%Último saldo leído de Digits Cloud%>$?</td>%', v_email);
END
$t$;

-- ── Who may call them, as before ──
SELECT pg_temp.is_so('G1 nobody of the apps calls ' || p.proname, NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
  AND p.prosecdef AND position(chr(13) IN p.prosrc) = 0)
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('_business_parcel_tell_team', '_admin_money_claim', 'check_sms_login_flow');
