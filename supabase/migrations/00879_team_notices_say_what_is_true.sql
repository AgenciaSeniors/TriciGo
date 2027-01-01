-- ============================================================
-- 00879 — three texts of the server say what is true
--
-- WHY
--   1. The team is called by push when a parcel cannot be delivered (00873), and nothing says that the shipment is of a test
--      account: five people read it as a real one. The SOS, the tickets and the disputes already start with «[Prueba]».
--   2. A money operation of the panel sent again with the same key and other data answers what the first one did
--      (money_key_reused, 00864), in «CUP». What moves in a wallet is TriciCoin everywhere else (TG-81, TG-470).
--   3. The email about nobody getting in with the code (00710, 00712) says D7, its receipts and its balance. Since
--      2026-12-25 the codes go out through Digits Cloud first, and which one goes first is a row that changes without a
--      deploy: platform_config.sms_routes.
--
-- WHAT
--   1. _business_parcel_tell_team() puts «[Prueba] » first when who asked for the shipment is a test account. The three
--      callers of 00873 (the report of the driver, the half hour of the shop, a return that was not made) go through it,
--      so driver_report_parcel() is not touched. 00872 has no notice to the team.
--   2. _admin_money_claim() says TriciCoin.
--   3. check_sms_login_flow() reads the route of every number in the order it is tried, with the receipts, the last
--      balance and the portal of each provider. Without a table that can be read it says D7, which is what the sender
--      does (_shared/sms.ts). When it sends, and to whom, is as before.
--
--   Only texts: no table, no permission and no signature changes. Each body is patched from the live one with its md5.
--
-- Rehearsal: supabase/tests/00879/run.sh
-- ============================================================

DO $patch$
DECLARE
  r     record;
  v_md5 text;
  v_def text;
  v_old text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public._business_parcel_tell_team(uuid,text)', '595cb6f32523a243a347a05df8585eda', 'a7a8a20e49dcaa1438a9199ff31721d9',
     ARRAY[$o$    'Paquete sin entregar · ' || left($o$, $o$  FROM public.rides r WHERE r.id = p_ride_id;$o$],
     ARRAY[$n$    CASE WHEN c.is_test THEN '[Prueba] ' ELSE '' END ||  -- 00879
    'Paquete sin entregar · ' || left($n$, $n$  FROM public.rides r LEFT JOIN public.users c ON c.id = r.customer_id WHERE r.id = p_ride_id;$n$]),
    ('public._admin_money_claim(uuid,text,jsonb)', '547e7440b66159ba5ca33c778428dc48', '97a030d65f201f0c1e8fd01d19a02f93',
     ARRAY[$o$          || ' CUP',
$o$],
     ARRAY[$n$          || ' TriciCoin',  -- 00879
$n$]),
    ('public.check_sms_login_flow()', '9c4f124253be31679508106a9b83ff3c', '5d06ea2744d3d53afad9385e6235bd18',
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
     ARRAY[$n$  v_route      text[];  -- 00879
  v_order      text;
  v_rows       text;
  v_portals    text;
$n$, $n$      -- 00879: who sends the codes is in the route table, in the order they are tried. Without a list that can be
      -- read, D7, as _shared/sms.ts does. Each one has its own receipts, balance and portal.
      BEGIN
        SELECT ARRAY(SELECT jsonb_array_elements_text((value #>> '{}')::jsonb -> 'default')) INTO v_route
          FROM platform_config WHERE key = 'sms_routes';
      EXCEPTION WHEN OTHERS THEN
        v_route := NULL;
      END;
      IF NOT COALESCE(v_route && ARRAY['digits', 'd7'], false) THEN
        v_route := ARRAY['d7'];
      END IF;
      SELECT string_agg(p.name, ', después ' ORDER BY r.ord),
             string_agg('<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Acuses de ' || p.name || ' en la última hora</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">'
               || public._html_escape(COALESCE((SELECT string_agg(s.status || ': ' || s.n::text, ' · ' ORDER BY s.n DESC, s.status)
                    FROM (SELECT d.status, count(*) AS n FROM sms_deliveries d
                           WHERE d.provider = p.id AND d.created_at > v_now - interval '1 hour' GROUP BY d.status) s), 'ninguno')) || '</td></tr>'
               || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Último saldo leído de ' || p.name || '</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">$'
               || public._html_escape(COALESCE((SELECT c.value #>> '{}' FROM platform_config c WHERE c.key = p.balance_key), '?')) || '</td></tr>', '' ORDER BY r.ord),
             string_agg(p.name || ' en <code>' || p.portal || '</code>', ', ' ORDER BY r.ord)
        INTO v_order, v_rows, v_portals
        FROM unnest(v_route) WITH ORDINALITY AS r(id, ord)
        JOIN (VALUES ('digits', 'Digits Cloud', 'sms_digits_balance_usd', 'portal.totp.digits-cloud.com'),
                     ('d7', 'D7', 'sms_balance_usd', 'app.d7networks.com')) AS p(id, name, balance_key, portal) ON p.id = r.id;
$n$, $n$        || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Los códigos salen por</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || v_order || '</td></tr>'
        || v_rows
$n$, $n$        || '<li><b>El saldo</b>: ' || v_portals || '. Un proveedor sin saldo puede aceptar los mensajes y no entregarlos.</li>'
$n$, $n$        || 'cambió o se cortó. Eso lo arregla el soporte del proveedor que mandó esos mensajes.</li>'
        || '<li><b>verify-otp</b>: si los acuses dicen <code>sent</code> y ningún proveedor da errores, mira los logs de la función.</li>'
$n$])
  ) AS t(fn, before_md5, after_md5, old_texts, new_texts)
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
      v_old := replace(r.old_texts[i], chr(13), '');  -- pasted from Windows, this file has carriage returns
      IF (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) THEN
        RAISE EXCEPTION '00879: text % of % is not there exactly once', i, r.fn;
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
