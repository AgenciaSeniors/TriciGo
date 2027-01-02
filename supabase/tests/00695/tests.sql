-- Checks of the 00695 rehearsal. Each check that does not hold inserts a row into rehearsal._t_fail.
DO $t$
DECLARE
  c_plain   constant uuid := 'f1a2b3c4-0000-0000-0000-000000000001';
  c_long    constant uuid := 'f1a2b3c4-0000-0000-0000-000000000002';
  c_blank   constant uuid := 'f1a2b3c4-0000-0000-0000-000000000003';
  c_cargo   constant uuid := 'f1a2b3c4-0000-0000-0000-000000000004';
  v_text    jsonb;
  v_pickup  text;
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._support_alert_text(uuid,text)'::regprocedure)
     NOT IN ('9ed7dc5fc6d2e26f76e94c0a5fd2a3f1', 'ac6b21fefbdce73a32ce41d25dd775ec') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T0 _support_alert_text is the 00683 body or the 00695 one', NULL);
  END IF;

  -- T1, T2. Help: the pickup in the title; vehicle, code, wait and destination in the body.
  v_text := public._support_alert_text(c_plain, 'help');
  IF v_text->>'title' IS DISTINCT FROM 'Pide ayuda · Calle 23 e/ L y M, Vedado' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 the help title names the pickup', v_text->>'title');
  END IF;
  IF v_text->>'body' IS DISTINCT FROM 'Moto · F1A2B3C4 · Espera 3 min · Destino: Hotel Nacional de Cuba' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 the body has the vehicle, the code, the wait and the destination', v_text->>'body');
  END IF;

  -- T3. A ride waiting with no driver.
  v_text := public._support_alert_text(c_plain, 'waiting');
  IF v_text->>'title' IS DISTINCT FROM 'Sin conductor · Calle 23 e/ L y M, Vedado' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 the no-driver title names the pickup', v_text->>'title');
  END IF;

  -- T4. A long pickup is cut to 50 characters, the last one an ellipsis.
  v_text := public._support_alert_text(c_long, 'help');
  v_pickup := substr(v_text->>'title', char_length('Pide ayuda · ') + 1);
  IF char_length(v_pickup) <> 50 OR right(v_pickup, 1) <> '…'
     OR v_pickup <> left('Avenida Salvador Allende entre Calle Infanta y Calle Belascoaín, Centro Habana', 49) || '…' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 a long pickup is cut to 50 characters', v_text->>'title');
  END IF;

  -- T5. Blank addresses still give a title and a body.
  v_text := public._support_alert_text(c_blank, 'help');
  IF v_text->>'title' IS DISTINCT FROM 'Pide ayuda · recogida sin dirección'
     OR v_text->>'body' NOT LIKE '% · Destino: —' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 blank addresses', v_text::text);
  END IF;

  -- T6. A delivery keeps its label in the body.
  v_text := public._support_alert_text(c_cargo, 'help');
  IF v_text->>'body' NOT LIKE 'Envío · Moto · F1A2B3C4 · %' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T6 a delivery says so in the body', v_text->>'body');
  END IF;

  -- T7. No client may run it.
  IF has_function_privilege('anon', 'public._support_alert_text(uuid,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._support_alert_text(uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public._support_alert_text(uuid,text)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T7 only the server runs _support_alert_text', NULL);
  END IF;
END
$t$;
