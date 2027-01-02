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
  INSERT INTO public.rides (id, customer_id, dropoff_address, pickup_at) VALUES
    ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Calle 10 #5', now()),
    ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'Calle 10 #5', now()),
    ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000002', NULL, now()),
    ('b0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-0000000000ff', 'Calle 10 #5', now());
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

-- ── The claim of a business ──
DO $t$
DECLARE
  v_title text[];
  v_again jsonb;
BEGIN
  TRUNCATE net.http_request_queue;
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000001', true);
  PERFORM public.open_business_claim(r.id, 'damaged', 'La caja llegó rota', ('c1' || substr(r.id::text, 3))::uuid) FROM public.rides r WHERE r.id::text NOT LIKE '%3' ORDER BY r.id;
  v_again := public.open_business_claim('b0000000-0000-4000-8000-000000000002', 'damaged', 'La caja llegó rota', 'c1000000-0000-4000-8000-000000000002');
  SELECT array_agg((q.body ->> 'title') || ' / ' || (q.body ->> 'body') ORDER BY q.id) INTO v_title FROM net.http_request_queue q;
  PERFORM pg_temp.is_so('C1 a real shipment: as before', v_title[1] = 'Reclamo de un negocio / Paquete dañado · Envío b0000000', v_title[1]);
  PERFORM pg_temp.is_so('C2 one of a test account says so first', v_title[2] = '[Prueba] Reclamo de un negocio / Paquete dañado · Envío b0000000', v_title[2]);
  PERFORM pg_temp.is_so('C3 nobody knows who asked for it: it is told all the same', v_title[3] = 'Reclamo de un negocio / Paquete dañado · Envío b0000000', v_title[3]);
  PERFORM pg_temp.is_so('C4 sent twice: one claim and one notice', cardinality(v_title) = 3 AND v_again ->> 'repeated' = 'true', v_again::text);
END
$t$;

-- ── The texts of an old claim ──
DO $t$
DECLARE
  v_old  text;
  v_runs text;
BEGIN
  INSERT INTO public.rides (id, customer_id, status, created_at)
  SELECT ('d0000000-0000-4000-8000-00000000000' || n)::uuid, 'a0000000-0000-4000-8000-000000000001', CASE n WHEN 6 THEN 'in_progress' ELSE 'completed' END,
         now() - CASE WHEN n = 5 THEN interval '729 days' ELSE interval '731 days' END FROM generate_series(1, 6) n;
  INSERT INTO public.business_claims (id, ride_id, corporate_account_id, kind, description, status, opened_by, handled_by, answer, closed_at)
  SELECT ('e0000000-0000-4000-8000-00000000000' || n)::uuid, ('d0000000-0000-4000-8000-00000000000' || n)::uuid, 'aaaaaaaa-0000-4000-8000-00000000000a', 'lost',
         'Ana, de Calle 10 #5, no lo recibió', st, 'a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000004',
         CASE WHEN st IN ('resolved', 'rejected') THEN 'Hablamos con Ana' END, CASE WHEN st IN ('resolved', 'rejected') THEN now() - interval '700 days' END
  FROM unnest(ARRAY['resolved', 'rejected', 'open', 'reviewing', 'resolved', 'resolved']) WITH ORDINALITY AS x(st, n);
  SELECT string_agg(to_jsonb(c)::text, E'\n' ORDER BY c.id) INTO v_old FROM public.business_claims c WHERE c.id::text LIKE 'e0%';
  v_runs := concat_ws('/', public.anonymize_old_rides() ->> 'claims_cleared', public.anonymize_old_rides() ->> 'claims_cleared');
  PERFORM pg_temp.is_so('R1 the two texts of a closed claim of an old shipment', (SELECT bool_and(c.description = 'ANONYMIZED' AND c.answer = 'ANONYMIZED')
    FROM public.business_claims c WHERE c.id::text ~ '^e0.*[12]$'), (SELECT string_agg(c.description || '/' || c.answer, ', ') FROM public.business_claims c WHERE c.id::text ~ '^e0.*[12]$'));
  PERFORM pg_temp.is_so('R2 nothing else of it, and nothing of the open ones, a recent one or a ride still going',
    (SELECT string_agg(to_jsonb(c)::text, E'\n' ORDER BY c.id) FROM public.business_claims c WHERE c.id::text LIKE 'e0%')
      = (SELECT string_agg(CASE WHEN l.n <= 2 THEN replace(replace(l.was, 'Ana, de Calle 10 #5, no lo recibió', 'ANONYMIZED'), 'Hablamos con Ana', 'ANONYMIZED') ELSE l.was END, E'\n' ORDER BY l.n)
           FROM string_to_table(v_old, E'\n') WITH ORDINALITY AS l(was, n)) AND v_runs IS NOT NULL);
  PERFORM pg_temp.is_so('R3 it says how many, and the second time none', v_runs = '2/0', v_runs);
END
$t$;

-- ── The notes of the team, written again ──
-- Shipments of before: 1 old, 5 recent, 6 old and still going. Each one has a correction, a dispute that was resolved with its
-- proposal, and a dispute that is still open. What 00792 does with the dispute itself is checked there.
DO $t$
DECLARE
  c_note CONSTANT text := 'Ana dice que no había nadie en Calle 10 #5';
  v_was  text;
  v_is   text;
  v_runs text;
BEGIN
  INSERT INTO public.ride_disputes (id, ride_id, status, description)
  SELECT ('f' || k || '000000-0000-4000-8000-00000000000' || n)::uuid, ('d0000000-0000-4000-8000-00000000000' || n)::uuid, CASE k WHEN 1 THEN 'resolved_rider' ELSE 'escalated' END, 'x'
  FROM unnest(ARRAY[1, 5, 6]) n, generate_series(1, 2) k;
  INSERT INTO public.ride_dispute_escalations (id, dispute_id, status, reason)
  SELECT d.id, d.id, CASE d.status WHEN 'escalated' THEN 'pending' ELSE 'refunded' END, c_note FROM public.ride_disputes d WHERE d.id::text LIKE 'f%';
  INSERT INTO public.business_corrections (request_key, ride_id, amount_cup, reason, dispute_id)
  SELECT d.id, d.ride_id, 200, c_note, d.id FROM public.ride_disputes d WHERE d.id::text LIKE 'f1%';
  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, reason, new_values)
  SELECT 'a0000000-0000-4000-8000-000000000004', a.action, a.type, a.id, c_note, '{"amount": 200}' FROM (
    SELECT 'business_correction' AS action, 'ride' AS type, r.id::text AS id FROM public.rides r WHERE r.id::text ~ '^d0.*[156]$'
    UNION ALL SELECT 'business_claim', 'business_claim', c.id::text FROM public.business_claims c WHERE c.id::text LIKE 'e0%'
    UNION ALL SELECT x, 'ride_dispute', d.id::text FROM public.ride_disputes d, unnest(ARRAY['dispute_escalated', 'dispute_escalation_refunded']) x WHERE d.id::text LIKE 'f%'
    UNION ALL SELECT 'support_release_ride', 'ride', 'd0000000-0000-4000-8000-000000000001') a;
  CREATE VIEW pg_temp.notes AS
    SELECT 'correction ' || c.ride_id AS what, c.reason, to_jsonb(c) - 'reason' AS rest FROM public.business_corrections c
    UNION ALL SELECT 'proposal ' || e.id, e.reason, to_jsonb(e) - 'reason' FROM public.ride_dispute_escalations e
    UNION ALL SELECT a.action || ' ' || a.target_id, a.reason, to_jsonb(a) - 'reason' FROM public.admin_actions a;
  SELECT string_agg(rest::text, E'\n' ORDER BY what) INTO v_was FROM pg_temp.notes;
  SELECT string_agg(concat_ws('/', r ->> 'corrections_cleared', r ->> 'escalations_cleared', r ->> 'team_notes_cleared'), ' ') INTO v_runs
    FROM (SELECT public.anonymize_old_rides() AS r FROM generate_series(1, 2)) x;
  -- 1 correction; 1 proposal; and of the trail the correction, the claims 1 and 2, and the two rows of the closed dispute.
  PERFORM pg_temp.is_so('R4 how many, and the second time none', v_runs = '1/1/5 0/0/0', v_runs);
  SELECT string_agg(what, ', ' ORDER BY what COLLATE "C") INTO v_is FROM pg_temp.notes WHERE reason IS DISTINCT FROM c_note;
  PERFORM pg_temp.is_so('R5 only the ones of what is old and closed', v_is = concat_ws(', ', 'business_claim e0000000-0000-4000-8000-000000000001', 'business_claim e0000000-0000-4000-8000-000000000002',
    'business_correction d0000000-0000-4000-8000-000000000001', 'correction d0000000-0000-4000-8000-000000000001', 'dispute_escalated f1000000-0000-4000-8000-000000000001',
    'dispute_escalation_refunded f1000000-0000-4000-8000-000000000001', 'proposal f1000000-0000-4000-8000-000000000001'), v_is);
  PERFORM pg_temp.is_so('R6 no trace of the text in them', NOT EXISTS (SELECT 1 FROM pg_temp.notes n WHERE n.reason NOT IN (c_note, 'ANONYMIZED')) AND v_runs <> '');
  SELECT string_agg(rest::text, E'\n' ORDER BY what) INTO v_is FROM pg_temp.notes;
  PERFORM pg_temp.is_so('R7 who, when, what and how much stay', v_is = v_was);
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

-- ── The emails about the SMS ──
-- email ROUTES WHICH -> the email that one of the three sends with that value of sms_routes (NULL: there is no row), and no
-- trace of it stays.
CREATE FUNCTION pg_temp.email(p_routes jsonb, p_which text DEFAULT 'login') RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_email text;
BEGIN
  BEGIN
    DELETE FROM public.platform_config WHERE key IN ('sms_routes', 'sms_health_status', 'sms_credit_alerted_at') OR (key LIKE 'sms_login_%' AND key NOT LIKE 'sms_login_watch_%');
    INSERT INTO public.platform_config (key, value) SELECT 'sms_routes', p_routes WHERE p_routes IS NOT NULL;
    TRUNCATE public.rate_limits, public.otp_codes, net.http_request_queue, public.cron_http_calls, public.sms_deliveries;
    INSERT INTO public.rate_limits (key, window_start, count) SELECT 'send-sms-otp:phone:+5355000' || g, now() - interval '30 minutes', CASE p_which WHEN 'health' THEN 0 ELSE 1 END FROM generate_series(1, 5) g;
    INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, created_at, sent_at) VALUES ('1', '', 'digits', 'delivered', now(), now()), ('2', '', 'digits', 'delivered', now(), now()),
      ('3', '', 'digits', 'sent', now(), now()), ('4', '', 'd7', 'un_delivered', now(), now()), ('5', '', 'd7', 'delivered', now() - interval '2 hours', now() - interval '2 hours');
    CASE p_which WHEN 'login' THEN PERFORM public.check_sms_login_flow();
      WHEN 'health' THEN PERFORM public.check_sms_delivery_health();
      ELSE PERFORM public.alert_sms_insufficient_credit('00000000-0000-4000-8000-000000000001', 0.1); END CASE;
    SELECT string_agg(DISTINCT (q.body ->> 'subject') || (q.body ->> 'template'), '##') INTO v_email FROM net.http_request_queue q WHERE q.url LIKE '%/send-email';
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
  FOR r IN SELECT * FROM (VALUES ('no row', NULL::jsonb), ('a broken text', '"{default: digits"'),   ('a default that is not a list', '{"default": "digits"}'),
      ('an empty list', '{"default": []}'), ('a provider nobody knows', '{"default": ["prelude"]}'), ('a number', '7')) v(what, routes) LOOP
    PERFORM pg_temp.is_so('S8 D7, with ' || r.what, pg_temp.email(r.routes) LIKE '%Los códigos salen por%>D7</td>%', pg_temp.email(r.routes));
  END LOOP;
  PERFORM pg_temp.is_so('S8 D7, with no default: and the prefix that has one', pg_temp.email('{"+536": ["digits"]}') LIKE '%Los códigos salen por%>D7; los +536, Digits Cloud</td>%');
  PERFORM pg_temp.is_so('S11 a prefix that goes another way, and its provider', pg_temp.email('{"default": ["digits"], "+535": ["d7"]}') LIKE '%>Digits Cloud; los +535, D7</td>%Acuses de D7 en la última hora%app.d7networks.com%');
  PERFORM pg_temp.is_so('S9 one that nobody knows is left out', pg_temp.email('{"default": ["prelude", "digits"]}') LIKE '%>Digits Cloud</td>%');
END
$t$;
DO $t$
DECLARE
  v_two text := pg_temp.email('{"default": ["digits", "d7"]}', 'health');
  v_d7  text := pg_temp.email(NULL, 'health');
BEGIN
  PERFORM pg_temp.is_so('H1 nobody took the message, and who they are', v_two LIKE '%ningún proveedor aceptó el mensaje (Digits Cloud, después D7). %', v_two);
  PERFORM pg_temp.is_so('H2 the balance of each one', v_two LIKE '%prepago: Digits Cloud ($42.5 en la última lectura) en <code>portal.totp.digits-cloud.com</code>, D7 ($13.473 en la última lectura) en <code>app.d7networks.com</code>.%', v_two);
  PERFORM pg_temp.is_so('H3 the secrets and the log of each one', v_two LIKE '%<code>DIGITS_PUBLIC_KEY, DIGITS_SECRET_KEY, D7_API_TOKEN</code>%' AND v_two LIKE '%las líneas <code>[digits]</code>, <code>[d7]</code> y <code>[sms]</code>%', v_two);
  PERFORM pg_temp.is_so('H4 only D7 without a table', v_d7 LIKE '%el mensaje (D7). %' AND v_d7 NOT LIKE '%igits%', v_d7);
  v_two := pg_temp.email('{"default": ["digits", "d7"]}', 'credit');
  PERFORM pg_temp.is_so('A1 D7 is the reserve: nobody is told that no one can sign in', v_two LIKE '[TriciGo] D7, la reserva de los SMS, se quedó sin saldo<%' AND v_two LIKE '%salen primero por <b>Digits Cloud</b>%' AND v_two NOT LIKE '%nadie puede iniciar%', v_two);
  PERFORM pg_temp.is_so('A2 out of the route it is not the first either', pg_temp.email('{"default": ["digits"]}', 'credit') LIKE '%salen primero por <b>Digits Cloud</b>%');
  v_d7 := pg_temp.email('{"default": ["d7", "digits"]}', 'credit');
  PERFORM pg_temp.is_so('A3 D7 is the first, and there is another: until the balance is read', v_d7 LIKE '[TriciGo] D7 se quedó sin saldo: los SMS se aceptan y no se entregan<%' AND v_d7 LIKE '%primero los SMS de <b>todos los números</b>: <b>se pierden</b> hasta%pasen a Digits Cloud%' AND v_d7 NOT LIKE '%nadie puede iniciar%', v_d7);
  v_d7 := pg_temp.email(NULL, 'credit');
  PERFORM pg_temp.is_so('A4 D7 alone, without a table: as before', v_d7 LIKE '[TriciGo] D7 se quedó sin saldo: los SMS se aceptan y no se entregan<%' AND v_d7 LIKE '%<b>nadie puede iniciar sesión por teléfono</b>%' AND v_d7 NOT LIKE '%igits%', v_d7);
  v_d7 := pg_temp.email('{"default": ["digits", "d7"], "+535": ["d7"]}', 'credit');
  PERFORM pg_temp.is_so('A5 a prefix that only has D7: who is left without SMS', v_d7 LIKE '[TriciGo] D7 se quedó sin saldo: sin SMS para los +535<%' AND v_d7 LIKE '%<b>los +535</b> no reciben <b>ningún SMS</b>%Los demás tienen otro%' AND v_d7 NOT LIKE '%los demás siguen llegando%', v_d7);
  PERFORM pg_temp.is_so('A6 a prefix with both, and one written wrong: the same as with the table of today', pg_temp.email('{"default": ["digits", "d7"], "+535": ["digits", "d7"], "535": ["d7"]}', 'credit') = v_two);
END
$t$;
-- The cases of ../../functions/_shared/sms-reach.test.ts: SQL and the Edge Functions say the same.
CREATE TEMP TABLE reach (what text, routes text, provider text, which text, words text);
\copy reach FROM 'reach.psv' WITH (FORMAT csv, DELIMITER '|', QUOTE E'\x01', FORCE_NOT_NULL (words))
DO $t$
DECLARE r record; v_got text;
BEGIN
  PERFORM pg_temp.is_so('Q0 the cases are there', (SELECT count(*) FROM reach) >= 16);
  FOR r IN SELECT * FROM reach LOOP
    BEGIN
      DELETE FROM public.platform_config WHERE key = 'sms_routes';
      INSERT INTO public.platform_config (key, value) VALUES ('sms_routes', r.routes::jsonb);
      v_got := public._sms_numbers_on(r.provider, r.which = 'only');
      RAISE EXCEPTION USING ERRCODE = 'P0099';
    EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL;
      WHEN undefined_function THEN v_got := 'there is no function';
    END;
    PERFORM pg_temp.is_so('Q1 ' || r.what, v_got = r.words, v_got);
  END LOOP;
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
SELECT pg_temp.is_so('G1 nobody of the apps calls ' || f.name, p.oid IS NOT NULL AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
  AND p.prosecdef AND position(chr(13) IN p.prosrc) = 0)
FROM unnest(ARRAY['_sms_providers', '_sms_routes', '_sms_numbers_on', '_sms_order', '_business_parcel_tell_team', '_admin_money_claim', 'check_sms_login_flow', 'check_sms_delivery_health', 'alert_sms_insufficient_credit']) f(name)
LEFT JOIN pg_proc p ON p.pronamespace = 'public'::regnamespace AND p.proname = f.name;
SELECT pg_temp.is_so('G2 the shop still opens a claim', has_function_privilege('authenticated', 'public.open_business_claim(uuid,text,text,uuid)', 'EXECUTE') AND NOT has_function_privilege('anon', 'public.open_business_claim(uuid,text,text,uuid)', 'EXECUTE'));
SELECT pg_temp.is_so('G3 not even the server calls ' || f.fn, NOT has_function_privilege('service_role', to_regprocedure(f.fn), 'EXECUTE'))
FROM unnest(ARRAY['public._sms_providers()', 'public._sms_routes()', 'public._sms_numbers_on(text,boolean)', 'public._sms_order()']) f(fn);
