-- ============================================================
-- 00879 — the notices and the reports of the server say what is true, and an old claim loses its texts
--
-- Goes after 00875 (TG-447), and stops without it.
--
-- WHY
--   1. The team is called by push when a parcel cannot be delivered (00873) and when a business opens a claim (00875), and
--      nothing says that the shipment is of a test account: five people read it as a real one. The SOS, the tickets and
--      the disputes already start with «[Prueba]».
--   2. A money operation of the panel sent again with the same key and other data answers what the first one did
--      (money_key_reused, 00864), in «CUP». What moves in a wallet is TriciCoin everywhere else (TG-81, TG-470).
--   3. Three emails about the SMS (00556, 00710, 00712) speak as if D7 were the only provider: its balance, its token, its
--      receipts, and that without its balance nobody can sign in. Since 2026-12-25 the codes go out through Digits Cloud
--      first, and which one goes first is a row that changes without a deploy: platform_config.sms_routes.
--
--   4. What goes back to a business (business_corrections.refunded_cup, 00875) comes out of the commissions of TriciGo, and the
--      three reports of 00875 still count it as earned: 178 for a shipment that left -22 (review of 00875, R1).
--   5. The texts of a claim stay for ever: anonymize_old_rides() does not know them (review of 00875, R2).
--
-- WHAT
--   1. _business_parcel_tell_team() and open_business_claim() put «[Prueba] » first when who asked for the shipment is a
--      test account. The three callers of 00873 (the report of the driver, the half hour of the shop, a return that was
--      not made) go through the first one, so driver_report_parcel() is not touched. 00872 has no notice to the team.
--   2. _admin_money_claim() says TriciCoin.
--   3. _sms_routes() (new) reads the table as the sender does, prefixes too. check_sms_login_flow() and
--      check_sms_delivery_health() name what it says (_sms_order(), _sms_providers()), and alert_sms_insufficient_credit() says who
--      is left without SMS: everybody, the numbers of some prefixes, or nobody (_sms_numbers_on()).
--      check_sms_delivery_rate() already names who sent the failures (00869), and check_sms_digits_logins() is about the
--      +536, where what it says of D7 is true. The emails of the two balances are Edge Functions: same change, in this PR.
--   4. get_platform_earnings(), get_admin_dashboard_metrics() and _team_digest_totals() take away what each shipment gave back,
--      added up per shipment: one with two corrections is still one row.
--   5. anonymize_old_rides() clears the two texts of a claim that was resolved or rejected, of a ride of more than 730 days.
--      And the notes of the team where they are written again: the reason of a correction, which copies the resolution notes
--      of its dispute, the one of a proposal of a refund, and the one that admin_actions keeps of the three.
--      Open ones, people, states and money stay (docs/qa/tg128-retention-sweep.md).
--
--   When each notice goes out, and to whom, is as before. Each body is patched from the live one with its md5.
--
-- Rehearsal: supabase/tests/00879/run.sh
-- ============================================================

DO $needs$
BEGIN
  IF to_regprocedure('public.open_business_claim(uuid,text,text,uuid)') IS NULL THEN
    RAISE EXCEPTION '00879: apply 00875 first';
  END IF;
END
$needs$;

-- The route table of the SMS, platform_config.sms_routes, as _shared/sms.ts reads it: 'default' or a prefix of at most 6
-- digits, and its providers in order. What is written wrong is left out, and without a default list D7 sends.
CREATE OR REPLACE FUNCTION public._sms_routes()
 RETURNS TABLE (prefix text, chain text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_table jsonb;
BEGIN
  BEGIN
    SELECT (c.value #>> '{}')::jsonb INTO v_table FROM public.platform_config c WHERE c.key = 'sms_routes';
  EXCEPTION WHEN OTHERS THEN
    v_table := NULL;  -- a broken table does not stop the email that says that something is broken
  END;
  IF jsonb_typeof(v_table) IS DISTINCT FROM 'object' THEN
    v_table := '{}';
  END IF;
  RETURN QUERY
  WITH lists AS MATERIALIZED (
    SELECT t.key AS k, ARRAY(
        SELECT e.v #>> '{}' FROM jsonb_array_elements(t.value) WITH ORDINALITY AS e(v, place)
         WHERE e.v IN ('"digits"', '"d7"') GROUP BY 1 ORDER BY min(e.place)) AS who
      FROM jsonb_each(v_table) t
     WHERE jsonb_typeof(t.value) = 'array' AND (t.key = 'default' OR t.key ~ '^[+][0-9]{1,6}$'))
  SELECT l.k, l.who FROM lists l WHERE cardinality(l.who) > 0
  UNION ALL
  SELECT 'default', ARRAY['d7'] WHERE NOT EXISTS (SELECT 1 FROM lists l WHERE l.k = 'default' AND cardinality(l.who) > 0);
END;
$function$;
COMMENT ON FUNCTION public._sms_routes() IS
  '00879: platform_config.sms_routes as _shared/sms.ts reads it. There is always a default. No grants.';
REVOKE ALL ON FUNCTION public._sms_routes() FROM PUBLIC, anon, authenticated, service_role;

-- The numbers that have no other provider (p_only), or that this one sends first, in words: 'todos los números', 'los +535 y
-- +537', 'todos los números, salvo los +535', or '' when there are none. The longest prefix wins, so one counts only where it says
-- something else than what is around it. The same as numbersOn() of _shared/sms-reach.ts: change both.
CREATE OR REPLACE FUNCTION public._sms_numbers_on(p_provider text, p_only boolean)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH t AS MATERIALIZED (
    SELECT r.prefix, CASE WHEN p_only THEN p_provider = ALL (r.chain) ELSE p_provider = r.chain[1] END AS hit FROM public._sms_routes() r),
  changes AS MATERIALIZED (
    SELECT a.prefix FROM t a
     WHERE a.prefix <> 'default' AND a.hit <> COALESCE(
       (SELECT b.hit FROM t b WHERE b.prefix <> a.prefix AND starts_with(a.prefix, b.prefix) ORDER BY length(b.prefix) DESC LIMIT 1),
       (SELECT b.hit FROM t b WHERE b.prefix = 'default'))),
  levels AS (
    SELECT x.level, array_agg(x.prefix ORDER BY x.prefix COLLATE "C") AS p
      FROM (SELECT a.prefix, (SELECT count(*) FROM changes b WHERE starts_with(a.prefix, b.prefix)) AS level FROM changes a) x GROUP BY x.level)
  SELECT concat_ws(', salvo ', (SELECT 'todos los números' FROM t WHERE t.prefix = 'default' AND t.hit),
    (SELECT string_agg('los ' || CASE WHEN cardinality(l.p) = 1 THEN l.p[1]
        ELSE array_to_string(l.p[:cardinality(l.p) - 1], ', ') || ' y ' || l.p[cardinality(l.p)] END, ', salvo ' ORDER BY l.level) FROM levels l));
$function$;
COMMENT ON FUNCTION public._sms_numbers_on(text, boolean) IS
  '00879: which numbers only have this provider, or have it first, in words for the emails to the team. No grants.';
REVOKE ALL ON FUNCTION public._sms_numbers_on(text, boolean) FROM PUBLIC, anon, authenticated, service_role;

-- The providers of those routes, the ones of 'default' first. Each one with what an email to the team has to say about it. A new
-- provider is one more row of VALUES, and one more name in _sms_routes().
CREATE OR REPLACE FUNCTION public._sms_providers()
 RETURNS TABLE (ord integer, id text, name text, portal text, secrets text, balance text, last_hour text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT (row_number() OVER (ORDER BY r.place, p.id))::integer, p.id, p.name, p.portal, p.secrets,
         '$' || COALESCE((SELECT c.value #>> '{}' FROM public.platform_config c WHERE c.key = p.balance_key), '?'),
         COALESCE((SELECT string_agg(s.status || ': ' || s.n::text, ' · ' ORDER BY s.n DESC, s.status)
                     FROM (SELECT d.status, count(*) AS n FROM public.sms_deliveries d
                            WHERE d.provider = p.id AND d.created_at > now() - interval '1 hour' GROUP BY d.status) s), 'ninguno')
    FROM (SELECT u.who, min(u.place + CASE WHEN t.prefix = 'default' THEN 0 ELSE 100 END) AS place
            FROM public._sms_routes() t, unnest(t.chain) WITH ORDINALITY AS u(who, place) GROUP BY u.who) r
    JOIN (VALUES ('digits'::text, 'Digits Cloud'::text, 'portal.totp.digits-cloud.com'::text, 'DIGITS_PUBLIC_KEY, DIGITS_SECRET_KEY'::text, 'sms_digits_balance_usd'::text),
                 ('d7', 'D7', 'app.d7networks.com', 'D7_API_TOKEN', 'sms_balance_usd')) AS p(id, name, portal, secrets, balance_key) ON p.id = r.who;
$function$;
COMMENT ON FUNCTION public._sms_providers() IS
  '00879: the providers of the SMS in the order of platform_config.sms_routes, with their portal, secrets, last balance and receipts of the last hour, for the emails to the team. No grants.';
REVOKE ALL ON FUNCTION public._sms_providers() FROM PUBLIC, anon, authenticated, service_role;

-- 'Digits Cloud, después D7', and the prefixes that do not go that way: '; los +535, D7'.
CREATE OR REPLACE FUNCTION public._sms_order()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH t AS MATERIALIZED (
    SELECT r.prefix, r.chain, (SELECT string_agg(p.name, ', después ' ORDER BY array_position(r.chain, p.id))
                                 FROM public._sms_providers() p WHERE p.id = ANY (r.chain)) AS words FROM public._sms_routes() r)
  SELECT d.words || COALESCE((
      SELECT string_agg('; los ' || a.prefix || ', ' || a.words, '' ORDER BY a.prefix COLLATE "C") FROM t a
       WHERE a.prefix <> 'default' AND a.chain <> COALESCE(
         (SELECT b.chain FROM t b WHERE b.prefix <> a.prefix AND starts_with(a.prefix, b.prefix) ORDER BY length(b.prefix) DESC LIMIT 1), d.chain)), '')
    FROM t d WHERE d.prefix = 'default';
$function$;
COMMENT ON FUNCTION public._sms_order() IS
  '00879: who sends the SMS and in which order, in words, with the prefixes that go another way. No grants.';
REVOKE ALL ON FUNCTION public._sms_order() FROM PUBLIC, anon, authenticated, service_role;

DO $patch$
DECLARE
  r     record;
  v_md5 text;
  v_def text;
  v_old text;
BEGIN
  -- Pasted from Windows, this file has carriage returns: none stays in a body.
  FOR v_def IN SELECT pg_get_functiondef(p.oid) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('_sms_routes', '_sms_numbers_on', '_sms_providers', '_sms_order') AND position(chr(13) IN p.prosrc) > 0 LOOP
    EXECUTE replace(v_def, chr(13), '');
  END LOOP;

  FOR r IN SELECT * FROM (VALUES
    ('public._business_parcel_tell_team(uuid,text)', '595cb6f32523a243a347a05df8585eda', 'a7a8a20e49dcaa1438a9199ff31721d9', 1,
     ARRAY[$o$    'Paquete sin entregar · ' || left($o$, $o$  FROM public.rides r WHERE r.id = p_ride_id;$o$],
     ARRAY[$n$    CASE WHEN c.is_test THEN '[Prueba] ' ELSE '' END ||  -- 00879
    'Paquete sin entregar · ' || left($n$, $n$  FROM public.rides r LEFT JOIN public.users c ON c.id = r.customer_id WHERE r.id = p_ride_id;$n$]),
    ('public.open_business_claim(uuid,text,text,uuid)', '9fbd25abd9a9fe583515edddcefd0b55', 'af7b9f76743c6ffbaa5b3ac7670af25c', 1,
     ARRAY[$o$      'Reclamo de un negocio', CASE p_kind$o$],
     ARRAY[$n$      CASE WHEN (SELECT u.is_test FROM public.users u WHERE u.id = v_ride.customer_id) THEN '[Prueba] ' ELSE '' END ||  -- 00879
      'Reclamo de un negocio', CASE p_kind$n$]),
    ('public._admin_money_claim(uuid,text,jsonb)', '547e7440b66159ba5ca33c778428dc48', '97a030d65f201f0c1e8fd01d19a02f93', 1,
     ARRAY[$o$          || ' CUP',
$o$],
     ARRAY[$n$          || ' TriciCoin',  -- 00879
$n$]),
    ('public.check_sms_login_flow()', '9c4f124253be31679508106a9b83ff3c', 'cd2990460d099e645623c1826f3034a8', 1,
     ARRAY[$o$  v_dlr        text;
  v_balance    text;
$o$, $o$      SELECT string_agg(status || ': ' || n::text, ' · ' ORDER BY n DESC) INTO v_dlr
        FROM (SELECT status, count(*) AS n FROM sms_deliveries
               WHERE created_at > v_now - interval '1 hour' GROUP BY status) s;
      SELECT value #>> '{}' INTO v_balance FROM platform_config WHERE key = 'sms_balance_usd';
$o$, $o$        || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Acuses de D7 en la última hora</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || public._html_escape(COALESCE(v_dlr, 'ninguno')) || '</td></tr>'
        || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Último saldo leído</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">$' || public._html_escape(COALESCE(v_balance, '?')) || '</td></tr>'
$o$, $o$        || '<li><b>Saldo de D7</b> en <code>app.d7networks.com</code>. Sin saldo, D7 acepta los mensajes y no los entrega.</li>'
$o$, $o$        || 'cambió o se cortó (pasó el 26-11). Eso lo arregla soporte de D7.</li>'
        || '<li><b>verify-otp</b>: si los acuses dicen <code>sent</code> y no hay errores de D7, mira los logs de la función.</li>'
$o$],
     ARRAY[$n$  v_order      text;  -- 00879: who sends the codes, as sms_routes says
  v_rows       text;
  v_portals    text;
$n$, $n$      SELECT public._sms_order(),
             string_agg('<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Acuses de ' || p.name || ' en la última hora</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || public._html_escape(p.last_hour) || '</td></tr>'
               || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Último saldo leído de ' || p.name || '</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || public._html_escape(p.balance) || '</td></tr>', '' ORDER BY p.ord),
             string_agg(p.name || ' en <code>' || p.portal || '</code>', ', ' ORDER BY p.ord)
        INTO v_order, v_rows, v_portals FROM public._sms_providers() p;
$n$, $n$        || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Los códigos salen por</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || v_order || '</td></tr>'
        || v_rows
$n$, $n$        || '<li><b>El saldo</b>: ' || v_portals || '. Un proveedor sin saldo puede aceptar los mensajes y no entregarlos.</li>'
$n$, $n$        || 'cambió o se cortó. Eso lo arregla el soporte del proveedor que mandó esos mensajes.</li>'
        || '<li><b>verify-otp</b>: si los acuses dicen <code>sent</code> y ningún proveedor da errores, mira los logs de la función.</li>'
$n$]),
    ('public.check_sms_delivery_health()', 'bf6f70fa0eccf6204f901585a6231ff3', 'd7594d6679d4c6a6b8fff7663dd53d53', 1,
     ARRAY[$o$  v_sent           int := 0;
BEGIN
$o$, $o$      IF v_status = 'down' THEN
$o$, $o$          || '<p>Las últimas <b>' || v_muestra::text || ' solicitudes de código fallaron todas</b>. '
$o$, $o$          || '<li><b>Saldo en D7</b> (<code>app.d7networks.com</code>) — es prepago y es la causa más común. '
          || 'A ~$0.07 por SMS a Cuba, ~140 SMS por cada $10.</li>'
          || '<li><b>Token</b> <code>D7_API_TOKEN</code> en los secrets de Edge Functions, por si fue rotado o revocado.</li>'
          || '<li><b>Logs de la Edge Function</b> <code>send-sms-otp</code>: la línea <code>[d7] send:</code> trae '
          || 'el status y el payload <code>errors</code> exactos que devolvió D7.</li>'
$o$],
     ARRAY[$n$  v_sent           int := 0;
  v_order          text;  -- 00879: who sends the codes, as sms_routes says
  v_portals        text;
  v_secrets        text;
  v_logs           text;
BEGIN
$n$, $n$      IF v_status = 'down' THEN
        SELECT public._sms_order(),
               string_agg(p.name || ' (' || public._html_escape(p.balance) || ' en la última lectura) en <code>' || p.portal || '</code>', ', ' ORDER BY p.ord),
               string_agg(p.secrets, ', ' ORDER BY p.ord), string_agg('<code>[' || p.id || ']</code>', ', ' ORDER BY p.ord)
          INTO v_order, v_portals, v_secrets, v_logs FROM public._sms_providers() p;
$n$, $n$          || '<p>Las últimas <b>' || v_muestra::text || ' solicitudes de código fallaron todas</b>: ningún proveedor '
          || 'aceptó el mensaje (' || v_order || '). '
$n$, $n$          || '<li><b>El saldo</b>, que es prepago: ' || v_portals || '.</li>'
          || '<li><b>Las claves</b> en los secrets de Edge Functions, por si alguna fue rotada o revocada: <code>' || v_secrets || '</code>.</li>'
          || '<li><b>Logs de la Edge Function</b> <code>send-sms-otp</code>: las líneas ' || v_logs || ' y <code>[sms]</code> traen '
          || 'lo que respondió cada proveedor.</li>'
$n$]),
    ('public.alert_sms_insufficient_credit(text,numeric)', 'ff4d0ef846e4d798e1cca57a1cbfc1ce', '952096024dea61ca15f2e2f6c2739fe8', 1,
     ARRAY[$o$  v_sent       int := 0;
BEGIN
$o$, $o$  v_subject := '[TriciGo] D7 se quedó sin saldo: los SMS se aceptan y no se entregan';
$o$, $o$    || 'no los entrega porque la cuenta no tiene saldo. Mientras dure, <b>nadie puede iniciar '
    || 'sesión por teléfono</b>, y tampoco salen el <b>SOS</b> ni el link de viaje a contactos de confianza.</p>'
$o$],
     ARRAY[$n$  v_sent       int := 0;
  v_only       text := public._sms_numbers_on('d7', true);   -- 00879: the numbers that only D7 sends to
  v_first      text := public._sms_numbers_on('d7', false);  -- and the ones it sends first
BEGIN
$n$, $n$  v_subject := '[TriciGo] ' || CASE WHEN v_only NOT IN ('', 'todos los números') THEN 'D7 se quedó sin saldo: sin SMS para ' || v_only
                                    WHEN v_first = '' THEN 'D7, la reserva de los SMS, se quedó sin saldo'
                                    ELSE 'D7 se quedó sin saldo: los SMS se aceptan y no se entregan' END;
$n$, $n$    || 'no los entrega porque la cuenta no tiene saldo. '
    || CASE WHEN v_only = 'todos los números' THEN 'Mientras dure, <b>nadie puede iniciar '
         || 'sesión por teléfono</b>, y tampoco salen el <b>SOS</b> ni el link de viaje a contactos de confianza.</p>'
       WHEN v_only <> '' THEN 'Mientras dure, <b>' || v_only || '</b> no reciben <b>ningún SMS</b>, porque no tienen otro proveedor: '
         || 'ni el código de entrada, ni el <b>SOS</b>, ni el link de viaje a contactos de confianza. Los demás tienen otro, pero el que pasa a D7 <b>se pierde</b>.</p>'
       WHEN v_first <> '' THEN 'D7 manda primero los SMS de <b>' || v_first || '</b>: <b>se pierden</b> hasta que el vigilante del saldo lo lea '
         || '(cada 30 minutos) y pasen a Digits Cloud. Son los códigos de entrada, el <b>SOS</b> y el link de viaje a contactos de confianza.</p>'
       ELSE 'Los SMS salen primero por <b>Digits Cloud</b>, así que los demás siguen llegando. Pero el que pasa a D7 '
         || '<b>se pierde</b>, sea un código, un <b>SOS</b> o el link de viaje a un contacto de confianza.</p>' END
$n$]),
    ('public.get_platform_earnings()', '96e9b62a4aa48bb6f09c82d9fa878621', '7003cbba063952ff7500b40dc940e752', 3,
     ARRAY[$o$SUM(rps.commission_amount - COALESCE(x.amount_cup - x.paid_cup + x.forgiven_cup, 0))$o$],
     ARRAY[$n$SUM(rps.commission_amount - COALESCE(x.amount_cup - x.paid_cup + x.forgiven_cup, 0)
        - COALESCE((SELECT sum(b.refunded_cup) FROM public.business_corrections b WHERE b.ride_id = rps.ride_id), 0))  -- 00879$n$]),
    ('public.get_admin_dashboard_metrics()', '1f1a9ca6e1ebaa54f6cb4e77f3a80d1a', 'f9d30843d2a640f0fc870136ad230602', 1,
     ARRAY[$o$COALESCE(SUM(rps.commission_amount - COALESCE(x.amount_cup - x.paid_cup + x.forgiven_cup, 0)), 0)::bigint INTO v_commission$o$],
     ARRAY[$n$COALESCE(SUM(rps.commission_amount - COALESCE(x.amount_cup - x.paid_cup + x.forgiven_cup, 0)
        - COALESCE((SELECT sum(b.refunded_cup) FROM public.business_corrections b WHERE b.ride_id = rps.ride_id), 0))  -- 00879
      , 0)::bigint INTO v_commission$n$]),
    ('public._team_digest_totals(date)', 'c45d987e10f00e48c63f0e8be29b3f4e', '83b470754c9a686df58e031edb33484d', 1,
     ARRAY[$o$sum(s.commission_amount - COALESCE(x.amount_cup - x.paid_cup + x.forgiven_cup, 0)), 0) FROM$o$],
     ARRAY[$n$sum(s.commission_amount - COALESCE(x.amount_cup - x.paid_cup + x.forgiven_cup, 0)
        - COALESCE((SELECT sum(b.refunded_cup) FROM public.business_corrections b WHERE b.ride_id = s.ride_id), 0))  -- 00879
      , 0) FROM$n$]),
    ('public.anonymize_old_rides()', '568c179a10bc1c28e29508c5a0e48980', 'a52e62709639cca65556d68afb3745c2', 1,
     ARRAY[$o$  v_disputes bigint;
$o$, $o$  WITH x AS (
    UPDATE public.lost_items l SET$o$, $o$    'lost_items_cleared', v_lost,
$o$],
     ARRAY[$n$  v_disputes bigint;
  v_claims bigint;  -- 00879
  v_corrections bigint;
  v_escalations bigint;
  v_team_notes bigint;
$n$, $n$  -- 00879: the claims of a business that were answered. The answer stays NOT NULL in a closed one (00875).
  WITH x AS (
    UPDATE public.business_claims b SET description = 'ANONYMIZED', answer = 'ANONYMIZED'
    WHERE b.ride_id = ANY (v_old) AND b.status IN ('resolved', 'rejected')
      AND (b.description <> 'ANONYMIZED' OR b.answer IS DISTINCT FROM 'ANONYMIZED')
    RETURNING b.id
  ) SELECT COUNT(*) INTO v_claims FROM x;

  -- 00879: the same notes of the team, where they are written again. A correction that comes from a dispute has its
  -- resolution notes (00875); a proposal of a refund becomes them (00673); and the trail of the team copies them all.
  WITH x AS (
    UPDATE public.business_corrections c SET reason = 'ANONYMIZED'
    WHERE c.ride_id = ANY (v_old) AND c.reason <> 'ANONYMIZED'
    RETURNING c.request_key
  ) SELECT COUNT(*) INTO v_corrections FROM x;

  WITH x AS (
    UPDATE public.ride_dispute_escalations e SET reason = 'ANONYMIZED'
    FROM public.ride_disputes d
    WHERE d.id = e.dispute_id AND d.ride_id = ANY (v_old) AND d.status IN ('resolved_rider', 'resolved_driver', 'closed')
      AND e.status <> 'pending' AND e.reason <> 'ANONYMIZED'
    RETURNING e.id
  ) SELECT COUNT(*) INTO v_escalations FROM x;

  WITH x AS (
    UPDATE public.admin_actions a SET reason = NULL
    WHERE a.reason IS NOT NULL
      AND ((a.target_type = 'ride' AND a.action = 'business_correction' AND a.target_id IN (SELECT o.id::text FROM unnest(v_old) o(id)))
        OR (a.target_type = 'business_claim' AND a.target_id IN (SELECT b.id::text FROM public.business_claims b
              WHERE b.ride_id = ANY (v_old) AND b.status IN ('resolved', 'rejected')))
        OR (a.target_type = 'ride_dispute' AND a.target_id IN (SELECT d.id::text FROM public.ride_disputes d
              WHERE d.ride_id = ANY (v_old) AND d.status IN ('resolved_rider', 'resolved_driver', 'closed'))))
    RETURNING a.id
  ) SELECT COUNT(*) INTO v_team_notes FROM x;

  WITH x AS (
    UPDATE public.lost_items l SET$n$, $n$    'claims_cleared', v_claims,
    'corrections_cleared', v_corrections,
    'escalations_cleared', v_escalations,
    'team_notes_cleared', v_team_notes,
    'lost_items_cleared', v_lost,
$n$])
  ) AS t(fn, before_md5, after_md5, times, old_texts, new_texts)
  LOOP
    IF to_regprocedure(r.fn) IS NULL THEN
      RAISE EXCEPTION '00879: % does not exist: apply the migration that makes it first', r.fn;
    END IF;
    SELECT md5(p.prosrc), pg_get_functiondef(p.oid) INTO v_md5, v_def FROM pg_proc p WHERE p.oid = r.fn::regprocedure;
    CONTINUE WHEN v_md5 = r.after_md5;  -- applied before
    IF v_md5 <> r.before_md5 THEN
      RAISE EXCEPTION '00879: % has a body this migration does not know (md5 %)', r.fn, v_md5;
    END IF;
    FOR i IN 1 .. cardinality(r.old_texts) LOOP
      v_old := replace(r.old_texts[i], chr(13), '');
      IF (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) * r.times THEN
        RAISE EXCEPTION '00879: text % of % is not there % time(s)', i, r.fn, r.times;
      END IF;
      v_def := replace(v_def, v_old, replace(r.new_texts[i], chr(13), ''));
    END LOOP;
    EXECUTE v_def;
    SELECT md5(p.prosrc) INTO v_md5 FROM pg_proc p WHERE p.oid = r.fn::regprocedure;
    IF v_md5 <> r.after_md5 THEN
      RAISE EXCEPTION '00879: % was not changed as expected (md5 %)', r.fn, v_md5;
    END IF;
  END LOOP;
END
$patch$;
