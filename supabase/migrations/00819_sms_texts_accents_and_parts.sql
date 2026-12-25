-- 00819: the SMS that the database sends, with their accents and in as few parts as possible (TG-3,
-- decision of Eduardo of 2026-11-27: correct accents in UCS-2, no GSM-7, the long ones shorter).
--
-- send-sms sends UCS-2 unless it is told otherwise: 70 characters in one part, 67 per part when it is
-- split. So "acepto", "llego" and "cancelo", which read as "I accept", saved nothing.
--
--   notify_ride_status_sms               accents and "¡Gracias!"                      1 part, as before
--   notify_delivery_recipient_on_accept  "TriciGo: Ana te envía un paquete. Síguelo:
--                                        <link> Código para recibirlo: 0420"          3 parts -> 2
--   notify_trusted_contacts_on_accept    "Ana P. pidió un viaje con TriciGo. Síguelo
--                                        en tiempo real: <link>"                      2 parts with any name
--   notify_trusted_contacts_on_sos       "ALERTA SOS · TriciGo: Ana P. necesita
--                                        ayuda. Su viaje: <link> Policía: 106"        3 parts -> 2 (1 without a link)
--
-- "Necesita ayuda" and not "pidió ayuda", which reads as if TriciGo were already dealing with it.
--
-- What left the package SMS: the recipient's own name, which is typed by the sender, and "ETA ~25 min",
-- which is the length of the trip and not the time until the package arrives. "Código para recibirlo"
-- is how the message that the sender shares from the app calls it. The contact of a rider used to read
-- "ha iniciado un viaje" when a driver had just accepted it.
--
-- Who gets each SMS, the caps (00743), the test accounts (00718) and the filters of the names (00635,
-- 00715) do not change. notify_trusted_contacts_on_complete already was one part, with its accents.
--
-- The four functions are patched in place, from the live body, and only when it is the one this
-- migration knows (md5). Each line break of a text is chr(10), so a copy of this file with Windows
-- line ends patches the same text. Nothing depends on this migration, and it depends on no other
-- pending one.
--
-- Rehearsal: supabase/tests/00819/run.sh.

CREATE OR REPLACE FUNCTION pg_temp.replace_once(p_src text, p_old text, p_new text) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v_count int := (length(p_src) - length(replace(p_src, p_old, ''))) / length(p_old);
BEGIN
  IF v_count <> 1 THEN
    RAISE EXCEPTION '00819: expected one % in the body, found %', p_old, v_count;
  END IF;
  RETURN replace(p_src, p_old, p_new);
END
$f$;

DO $mig$
DECLARE
  f     record;
  r     record;
  v_md5 text;
  v_def text;
BEGIN
  FOR f IN
    SELECT * FROM (VALUES
      ('notify_ride_status_sms', '50830d9e7aeb8b728922086e28068bda', '723b357bd4b6e80c07bbe9fb891d9fb4'),
      ('notify_delivery_recipient_on_accept', '7f3f313226cfa3f5a07fa28155b3225f', '359013040c380773d0fbc6731735cc89'),
      ('notify_trusted_contacts_on_accept', '551b3f811153770dc2d9e685b568784d', '4f3f5ad6be2147b2168935e8713f0517'),
      ('notify_trusted_contacts_on_sos', '180cc8b0d72f98ce0b0d1c2d9fc0d412', '122bd8578a4768ca1e2c798004fcb351')
    ) AS b(name, old_md5, new_md5)
  LOOP
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = ('public.' || f.name || '()')::regprocedure;
    IF v_md5 = f.new_md5 THEN
      RAISE NOTICE '00819: % already patched', f.name;
      CONTINUE;
    ELSIF v_md5 IS DISTINCT FROM f.old_md5 THEN
      RAISE EXCEPTION '00819: % has an unknown body (md5 %), expected %', f.name, v_md5, f.old_md5;
    END IF;
    v_def := pg_get_functiondef(('public.' || f.name || '()')::regprocedure);
    FOR r IN
      SELECT e.old_text, e.new_text FROM (VALUES
      ('notify_ride_status_sms', 1,
       '  CASE NEW.status' || chr(10),
       '  -- 00819: with their accents; an SMS goes out in UCS-2 anyway (70 characters in one part), so they cost nothing.' || chr(10) ||
       '  CASE NEW.status' || chr(10)),
      ('notify_ride_status_sms', 2,
       '''TriciGo: Un conductor acepto tu viaje.''',
       '''TriciGo: Un conductor aceptó tu viaje.'''),
      ('notify_ride_status_sms', 3,
       '''TriciGo: Tu conductor llego al punto de recogida.''',
       '''TriciGo: Tu conductor llegó al punto de recogida.'''),
      ('notify_ride_status_sms', 4,
       '''TriciGo: Tu paquete fue entregado. Gracias!''',
       '''TriciGo: Tu paquete fue entregado. ¡Gracias!'''),
      ('notify_ride_status_sms', 5,
       '''TriciGo: Viaje completado. Gracias!''',
       '''TriciGo: Viaje completado. ¡Gracias!'''),
      ('notify_ride_status_sms', 6,
       '''TriciGo: El pasajero cancelo el viaje.''',
       '''TriciGo: El pasajero canceló el viaje.'''),
      ('notify_delivery_recipient_on_accept', 1,
       '  v_recipient_first TEXT;' || chr(10),
       ''),
      ('notify_delivery_recipient_on_accept', 2,
       '  v_eta_s INTEGER;' || chr(10) ||
       '  v_eta_label TEXT;' || chr(10),
       ''),
      ('notify_delivery_recipient_on_accept', 3,
       '  RETURNING share_token, estimated_duration_s' || chr(10) ||
       '  INTO v_share_token, v_eta_s;',
       '  RETURNING share_token' || chr(10) ||
       '  INTO v_share_token;'),
      ('notify_delivery_recipient_on_accept', 4,
       '  -- 00718: the names reach a third party. First word only, letters only' || chr(10) ||
       '  -- (_third_party_person_name, 00635): the recipient''s is typed by the sender.' || chr(10),
       '  -- 00718: the name reaches a third party. First word only, letters only' || chr(10) ||
       '  -- (_third_party_person_name, 00635).' || chr(10)),
      ('notify_delivery_recipient_on_accept', 5,
       '         split_part(COALESCE(public._third_party_person_name(dd.recipient_name), ''''), '' '', 1),' || chr(10),
       ''),
      ('notify_delivery_recipient_on_accept', 6,
       '  INTO v_recipient_phone, v_recipient_first, v_customer_first, v_otp',
       '  INTO v_recipient_phone, v_customer_first, v_otp'),
      ('notify_delivery_recipient_on_accept', 7,
       '  v_eta_label := CASE' || chr(10) ||
       '    WHEN v_eta_s IS NOT NULL AND v_eta_s > 0 THEN ''~'' || CEIL(v_eta_s / 60.0)::text || '' min''' || chr(10) ||
       '    ELSE NULL' || chr(10) ||
       '  END;' || chr(10) || chr(10),
       ''),
      ('notify_delivery_recipient_on_accept', 8,
       '  v_body := COALESCE(NULLIF(v_recipient_first, ''''), ''Hola'') || '', '' ||' || chr(10) ||
       '            COALESCE(NULLIF(v_customer_first, ''''), ''un contacto'') ||' || chr(10) ||
       '            '' te envia un paquete via TriciGo.'' ||' || chr(10) ||
       '            CASE WHEN v_eta_label IS NOT NULL THEN '' ETA '' || v_eta_label || ''.'' ELSE '''' END ||' || chr(10) ||
       '            '' Sigue tu envio: https://tricigo.com/track/share/'' || v_share_token ||' || chr(10) ||
       '            CASE WHEN v_otp IS NOT NULL AND v_otp <> '''' THEN '' Codigo para recibir: '' || v_otp ELSE '''' END;',
       '  -- 00819: two parts of UCS-2 (134 characters) with a name of up to 10 letters. The recipient''s' || chr(10) ||
       '  -- own name and the minutes of the trip are out: they took it to three.' || chr(10) ||
       '  v_body := ''TriciGo: '' || COALESCE(NULLIF(v_customer_first, ''''), ''Alguien'') ||' || chr(10) ||
       '            '' te envía un paquete. Síguelo: https://tricigo.com/track/share/'' || v_share_token ||' || chr(10) ||
       '            CASE WHEN v_otp IS NOT NULL AND v_otp <> '''' THEN '' Código para recibirlo: '' || v_otp ELSE '''' END;'),
      ('notify_trusted_contacts_on_accept', 1,
       '      v_sms_body := COALESCE(v_rider_name, ''Alguien'') || '' ha iniciado un viaje con TriciGo. Sigue en tiempo real: '' || v_share_url;',
       '      -- 00819: two parts of UCS-2 with any name. It goes out when a driver accepts: the ride has not started yet.' || chr(10) ||
       '      v_sms_body := COALESCE(v_rider_name, ''Alguien'') || '' pidió un viaje con TriciGo. Síguelo en tiempo real: '' || v_share_url;'),
      ('notify_trusted_contacts_on_sos', 1,
       '    v_sms_body := ''ALERTA SOS · TriciGo: '' ||',
       '    -- 00819: two parts of UCS-2 with a name of up to 16 characters, one without the link.' || chr(10) ||
       '    v_sms_body := ''ALERTA SOS · TriciGo: '' ||'),
      ('notify_trusted_contacts_on_sos', 2,
       ''' activó el botón de emergencia.''',
       ''' necesita ayuda.'''),
      ('notify_trusted_contacts_on_sos', 3,
       ''' Síguelo en: ''',
       ''' Su viaje: '''),
      ('notify_trusted_contacts_on_sos', 4,
       ''' Llama al 106 si es urgente.''',
       ''' Policía: 106''')
      ) AS e(name, n, old_text, new_text)
      WHERE e.name = f.name ORDER BY e.n
    LOOP
      v_def := pg_temp.replace_once(v_def, r.old_text, r.new_text);
    END LOOP;
    EXECUTE v_def;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = ('public.' || f.name || '()')::regprocedure;
    IF v_md5 IS DISTINCT FROM f.new_md5 THEN
      RAISE EXCEPTION '00819: % ended with md5 %, expected %', f.name, v_md5, f.new_md5;
    END IF;
  END LOOP;
END
$mig$;
