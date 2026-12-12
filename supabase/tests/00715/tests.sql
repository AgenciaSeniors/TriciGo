-- Checks of the rehearsal of 00715. Each case creates a rider with a name, three trusted contacts
-- (auto_share, is_emergency, neither) and maybe a ride, inserts an incident, and reads the SMS the
-- real trigger queued (net._calls, the stub of net.http_post). Without the migration the name
-- cases (H) get the raw full name and run.sh none fails; with it they pass. The kept cases (K)
-- show that the rest of the SMS, its recipients and the non-SOS incidents do not change.
CREATE TEMP TABLE _case (name text PRIMARY KEY, incident uuid NOT NULL);

CREATE OR REPLACE FUNCTION pg_temp.expect(p_name text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('got %L, want %L', p_got, p_want));
  END IF;
END
$f$;

-- The distinct SMS bodies queued for a case (one line each) and how many SMS there were.
CREATE OR REPLACE FUNCTION pg_temp.bodies(p_name text) RETURNS text LANGUAGE sql AS $f$
  SELECT string_agg(DISTINCT c.body->>'body', E'\n') FROM net._calls c JOIN _case k ON c.body->>'incident_id' = k.incident::text
  WHERE k.name = p_name AND c.body->>'event_type' = 'sos_alert' AND c.url LIKE '%/send-sms'
$f$;
CREATE OR REPLACE FUNCTION pg_temp.sms_count(p_name text) RETURNS text LANGUAGE sql AS $f$
  SELECT count(*)::text FROM net._calls c JOIN _case k ON c.body->>'incident_id' = k.incident::text
  WHERE k.name = p_name AND c.url LIKE '%/send-sms'
$f$;
CREATE OR REPLACE FUNCTION pg_temp.phones(p_name text) RETURNS text LANGUAGE sql AS $f$
  SELECT string_agg(c.body->>'phone', ',' ORDER BY c.body->>'phone') FROM net._calls c JOIN _case k ON c.body->>'incident_id' = k.incident::text
  WHERE k.name = p_name AND c.url LIKE '%/send-sms'
$f$;

-- Creates the rider, the contacts and the ride (when p_token is given), then inserts the incident
-- as p_role. Returns nothing: the SMS are read afterwards.
CREATE OR REPLACE FUNCTION pg_temp.report(p_name text, p_full_name text, p_token text, p_type text, p_role text)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  v_rider uuid := gen_random_uuid();
  v_ride uuid;
  v_incident uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.users (id, full_name) VALUES (v_rider, p_full_name);
  INSERT INTO public.trusted_contacts (user_id, name, phone, auto_share, is_emergency) VALUES
    (v_rider, 'Ana Gómez', '55550122', true, false),
    (v_rider, 'Luis Díaz', '55550133', false, true),
    (v_rider, 'Eva Ruiz', '55550144', false, false);
  IF p_token IS NOT NULL THEN
    v_ride := gen_random_uuid();
    INSERT INTO public.rides (id, share_token) VALUES (v_ride, p_token);
  END IF;
  INSERT INTO _case (name, incident) VALUES (p_name, v_incident);
  IF p_role IS NOT NULL THEN
    EXECUTE format('SET LOCAL ROLE %I', p_role);
  END IF;
  INSERT INTO public.incident_reports (id, type, reported_by, ride_id)
  VALUES (v_incident, p_type::public.incident_type, v_rider, v_ride);
  RESET ROLE;
END
$f$;

SELECT pg_temp.report('H1', 'Maria Perez visita http://evil.example y paga aqui', 'tok-h1', 'sos', NULL);
SELECT pg_temp.report('H2', '!!! 1234 ???', NULL, 'sos', NULL);
SELECT pg_temp.report('H3', 'María José Pérez', 'tok-h3', 'sos', NULL);
SELECT pg_temp.report('H4', 'Transferir 500 CUP al 55551234 ya', NULL, 'sos', 'authenticated');
SELECT pg_temp.report('K1', 'Ana', 'tok-k1', 'sos', NULL);
SELECT pg_temp.report('K2', NULL, NULL, 'sos', NULL);
SELECT pg_temp.report('K3', 'Maria Perez', 'tok-k3', 'safety_concern', NULL);

-- H: the name is the first word and the initial of the second, letters only.
SELECT pg_temp.expect('H1 a name with a link becomes first name and initial', pg_temp.bodies('H1'),
  'ALERTA SOS · TriciGo: Maria P. activó el botón de emergencia. Síguelo en: https://tricigo.com/track/share/tok-h1 Llama al 106 si es urgente.');
SELECT pg_temp.expect('H2 a name with no letters falls back to "Un contacto tuyo"', pg_temp.bodies('H2'),
  'ALERTA SOS · TriciGo: Un contacto tuyo activó el botón de emergencia. Llama al 106 si es urgente.');
SELECT pg_temp.expect('H3 accents stay', pg_temp.bodies('H3'),
  'ALERTA SOS · TriciGo: María J. activó el botón de emergencia. Síguelo en: https://tricigo.com/track/share/tok-h3 Llama al 106 si es urgente.');
SELECT pg_temp.expect('H4 a client reporting the SOS also gets the filtered name', pg_temp.bodies('H4'),
  'ALERTA SOS · TriciGo: Transferir C. activó el botón de emergencia. Llama al 106 si es urgente.');

-- K: what must not change.
SELECT pg_temp.expect('K1 a one-word name stays as it is', pg_temp.bodies('K1'),
  'ALERTA SOS · TriciGo: Ana activó el botón de emergencia. Síguelo en: https://tricigo.com/track/share/tok-k1 Llama al 106 si es urgente.');
SELECT pg_temp.expect('K2 a rider with no name keeps the fallback', pg_temp.bodies('K2'),
  'ALERTA SOS · TriciGo: Un contacto tuyo activó el botón de emergencia. Llama al 106 si es urgente.');
SELECT pg_temp.expect('K3 an incident that is not an SOS sends nothing', pg_temp.sms_count('K3'), '0');
SELECT pg_temp.expect('K4 the SMS go to the auto_share and is_emergency contacts only', pg_temp.phones('H1'), '+5355550122,+5355550133');
SELECT pg_temp.expect('K5 one SMS per contact', pg_temp.sms_count('H4'), '2');
