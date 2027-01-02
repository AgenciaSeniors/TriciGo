-- 00702: a delivery's pushes talk about the package (QA R9-05).
--
-- On a delivery (rides.ride_mode = 'cargo') the sender is usually not in the car, but the server
-- pushes were the ones of a ride: "Viaje iniciado · Tu viaje ha comenzado", "Llegaste a tu destino",
-- "Viaje completado · ... ¡Gracias por viajar con TriciGo!" and, near the destination,
-- "Llegando a destino · Estás a ~2 minutos de tu destino". The passenger app got the same fix in
-- PR #1276; this is the server half, with the same wording.
--
-- Both functions are patched in place, from the live body, and only when it is the one this
-- migration knows (md5): notify_ride_status_change has been rewritten by 00694, 00697 and 00699, and
-- 00124 once lost cases by copying an old body. Each replacement is one line (newlines are chr(10)),
-- so a copy of this file with Windows line ends patches the same text. Passenger rides keep every
-- text, and the driver's pushes do not change. On a delivery, "Conductor asignado", "Viaje cancelado"
-- and the pickup proximity pushes keep their text too, as in the app.
--
-- Rehearsal: supabase/tests/00702/run.sh.

CREATE OR REPLACE FUNCTION pg_temp.replace_once(p_src text, p_old text, p_new text) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v_count int := (length(p_src) - length(replace(p_src, p_old, ''))) / length(p_old);
BEGIN
  IF v_count <> 1 THEN
    RAISE EXCEPTION '00702: expected one % in the body, found %', p_old, v_count;
  END IF;
  RETURN replace(p_src, p_old, p_new);
END
$f$;

DO $mig$
DECLARE
  c_notify_old constant text := '415b877561b83ec9c59456a5f6b53af8';
  c_notify_new constant text := '77b86ba35c66e0b7d75f1dfd7a4d4277';
  c_prox_old   constant text := 'ea7ce3f2ef2cd0be8065f9b0ffabcde1';
  c_prox_new   constant text := '4c03b6ef957a0e40c63eb20a403ed0d8';
  v_md5 text;
  v_def text;
BEGIN
  -- notify_ride_status_change: the pushes of each status change.
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure;
  IF v_md5 = c_notify_new THEN
    RAISE NOTICE '00702: notify_ride_status_change already patched';
  ELSIF v_md5 IS DISTINCT FROM c_notify_old THEN
    RAISE EXCEPTION '00702: notify_ride_status_change has an unknown body (md5 %), expected %', v_md5, c_notify_old;
  ELSE
    v_def := pg_get_functiondef('public.notify_ride_status_change()'::regprocedure);
    v_def := pg_temp.replace_once(v_def, '  v_data JSONB;' || chr(10) || 'BEGIN',
      '  v_data JSONB;' || chr(10) || '  v_is_delivery BOOLEAN;' || chr(10) || 'BEGIN');
    v_def := pg_temp.replace_once(v_def, '  v_data := jsonb_build_object(',
      '  -- 00702: a delivery (ride_mode = cargo) gets package copy; its sender is usually not in the car (QA R9-05).' || chr(10) || '  v_is_delivery := COALESCE(NEW.ride_mode, '''') = ''cargo'';' || chr(10) || '  v_data := jsonb_build_object(');
    v_def := pg_temp.replace_once(v_def, '      v_title := ''Viaje iniciado'';',
      '      v_title := CASE WHEN v_is_delivery THEN ''Tu paquete va en camino'' ELSE ''Viaje iniciado'' END;');
    v_def := pg_temp.replace_once(v_def, '      v_body := ''Tu viaje ha comenzado'';',
      '      v_body := CASE WHEN v_is_delivery THEN ''El conductor recogió tu paquete y va al destino'' ELSE ''Tu viaje ha comenzado'' END;');
    v_def := pg_temp.replace_once(v_def, '      v_title := ''Llegaste a tu destino'';',
      '      v_title := CASE WHEN v_is_delivery THEN ''Tu paquete llegó al destino'' ELSE ''Llegaste a tu destino'' END;');
    v_def := pg_temp.replace_once(v_def, '      v_body := ''Tu conductor ha llegado al punto de destino'';',
      '      v_body := CASE WHEN v_is_delivery THEN ''El conductor está entregando tu paquete'' ELSE ''Tu conductor ha llegado al punto de destino'' END;');
    v_def := pg_temp.replace_once(v_def, '      v_title := ''Viaje completado'';',
      '      v_title := CASE WHEN v_is_delivery THEN ''Paquete entregado'' ELSE ''Viaje completado'' END;');
    v_def := pg_temp.replace_once(v_def, '          || ''. ¡Gracias por viajar con TriciGo!'';',
      '          || CASE WHEN v_is_delivery THEN ''. ¡Gracias por enviar con TriciGo!'' ELSE ''. ¡Gracias por viajar con TriciGo!'' END;');
    v_def := pg_temp.replace_once(v_def, '        v_body := ''Tu viaje ha terminado. ¡Gracias!'';',
      '        v_body := CASE WHEN v_is_delivery THEN ''Tu paquete fue entregado. ¡Gracias!'' ELSE ''Tu viaje ha terminado. ¡Gracias!'' END;');
    EXECUTE v_def;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure;
    IF v_md5 IS DISTINCT FROM c_notify_new THEN
      RAISE EXCEPTION '00702: notify_ride_status_change ended with md5 %, expected %', v_md5, c_notify_new;
    END IF;
  END IF;

  -- check_proximity_notification: the "about 2 minutes away" pushes.
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.check_proximity_notification()'::regprocedure;
  IF v_md5 = c_prox_new THEN
    RAISE NOTICE '00702: check_proximity_notification already patched';
  ELSIF v_md5 IS DISTINCT FROM c_prox_old THEN
    RAISE EXCEPTION '00702: check_proximity_notification has an unknown body (md5 %), expected %', v_md5, c_prox_old;
  ELSE
    v_def := pg_get_functiondef('public.check_proximity_notification()'::regprocedure);
    v_def := pg_temp.replace_once(v_def, '         proximity_pickup_notified_at, proximity_dropoff_notified_at' || chr(10) || '  INTO v_ride',
      '         proximity_pickup_notified_at, proximity_dropoff_notified_at, ride_mode' || chr(10) || '  INTO v_ride');
    v_def := pg_temp.replace_once(v_def, '''title'',''Llegando a destino'',''body'',''Estás a ~2 minutos de tu destino''',
      '''title'',CASE WHEN v_ride.ride_mode = ''cargo'' THEN ''Tu paquete está por llegar'' ELSE ''Llegando a destino'' END,''body'',CASE WHEN v_ride.ride_mode = ''cargo'' THEN ''Llega al destino en unos 2 minutos'' ELSE ''Estás a ~2 minutos de tu destino'' END');
    EXECUTE v_def;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.check_proximity_notification()'::regprocedure;
    IF v_md5 IS DISTINCT FROM c_prox_new THEN
      RAISE EXCEPTION '00702: check_proximity_notification ended with md5 %, expected %', v_md5, c_prox_new;
    END IF;
  END IF;

  -- CREATE OR REPLACE keeps the grants. Both are trigger functions: no client may call them.
  IF has_function_privilege('anon', 'public.notify_ride_status_change()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.notify_ride_status_change()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.check_proximity_notification()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_proximity_notification()', 'EXECUTE') THEN
    RAISE EXCEPTION '00702: a client can execute one of the push trigger functions';
  END IF;
END
$mig$;
