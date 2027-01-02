-- Checks of the rehearsal of 00728. Run as the superuser of run.sh; the watchdog itself runs as
-- postgres (rehearsal.check is SECURITY DEFINER owned by postgres, as pg_cron runs a job as its
-- owner). The attacks run as anon, which in production can write on spatial_ref_sys.
SET client_min_messages = warning;

CREATE FUNCTION rehearsal.t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;

SELECT to_regprocedure('public.check_spatial_ref_sys()') IS NOT NULL AS has_watchdog \gset
\if :has_watchdog
\else
SELECT rehearsal.t('T1 the migration creates check_spatial_ref_sys()', false);
\endif

\if :has_watchdog
-- p_backdate moves the last email an hour back first, so the 15-minute window between emails
-- never hides the change a test makes (T16 tests the window itself).
CREATE FUNCTION rehearsal.check(p_backdate boolean DEFAULT true) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$
  UPDATE public.platform_config SET value = to_jsonb((now() - interval '1 hour')::text)
  WHERE key = 'srid_health_alerted_at' AND p_backdate;
  SELECT public.check_spatial_ref_sys();
$$;
ALTER FUNCTION rehearsal.check(boolean) OWNER TO postgres;
CREATE FUNCTION rehearsal.health() RETURNS jsonb LANGUAGE sql SECURITY DEFINER
AS $$ SELECT public.spatial_ref_sys_health_now() $$;
ALTER FUNCTION rehearsal.health() OWNER TO postgres;
CREATE FUNCTION rehearsal.cfg(p_key text) RETURNS text LANGUAGE sql
AS $$ SELECT value #>> '{}' FROM public.platform_config WHERE key = p_key $$;
-- Emails queued after request p_after, with their cron_http_post label.
CREATE FUNCTION rehearsal.mails(p_after bigint)
RETURNS TABLE (rcpt text, subject text, template text, label text, auth text)
LANGUAGE sql AS $$
  SELECT q.body ->> 'recipient_email', q.body ->> 'subject', q.body ->> 'template', c.jobname,
         q.headers ->> 'Authorization'
  FROM net.http_request_queue q LEFT JOIN public.cron_http_calls c ON c.request_id = q.id
  WHERE q.id > p_after ORDER BY q.id
$$;
CREATE FUNCTION rehearsal.qmax() RETURNS bigint LANGUAGE sql
AS $$ SELECT coalesce(max(id), 0) FROM net.http_request_queue $$;
-- The restore statement of the email, as postgres in the SQL Editor.
CREATE FUNCTION rehearsal.restore() RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
  INSERT INTO public.spatial_ref_sys (srid, auth_name, auth_srid, srtext, proj4text)
  SELECT srid, auth_name, auth_srid, srtext, proj4text FROM public.spatial_ref_sys_baseline
  ON CONFLICT (srid) DO UPDATE SET auth_name = EXCLUDED.auth_name, auth_srid = EXCLUDED.auth_srid,
  srtext = EXCLUDED.srtext, proj4text = EXCLUDED.proj4text;
$$;
ALTER FUNCTION rehearsal.restore() OWNER TO postgres;
CREATE TABLE rehearsal.mark (n bigint);

-- T1: objects, permissions, job, seed.
DO $t$
BEGIN
  PERFORM rehearsal.t('T1a the backup holds row 4326 as it was',
    (SELECT md5(srtext) || md5(proj4text) || auth_name || auth_srid FROM public.spatial_ref_sys_baseline WHERE srid = 4326)
      = 'b15bafbdc1d2d38b9f1e31bd95f3082e723f5f14abf4ef619865a2c068974932EPSG4326');
  PERFORM rehearsal.t('T1b the backup holds only row 4326', (SELECT count(*) FROM public.spatial_ref_sys_baseline) = 1);
  PERFORM rehearsal.t('T1c anon/authenticated cannot read the backup',
    NOT has_table_privilege('anon', 'public.spatial_ref_sys_baseline', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.spatial_ref_sys_baseline', 'SELECT')
    AND has_table_privilege('service_role', 'public.spatial_ref_sys_baseline', 'SELECT'));
  PERFORM rehearsal.t('T1d clients cannot run the watchdog',
    NOT has_function_privilege('anon', 'public.check_spatial_ref_sys()', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.check_spatial_ref_sys()', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.spatial_ref_sys_health_now()', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public._spatial_ref_sys_grants()', 'EXECUTE'));
  PERFORM rehearsal.t('T1e the job runs every 5 minutes',
    EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-spatial-ref-sys' AND schedule = '3-58/5 * * * *'
                                     AND command = 'SELECT public.check_spatial_ref_sys();'));
  PERFORM rehearsal.t('T1f seed: ok and the grants of 2026-12-06',
    rehearsal.cfg('srid_health_status') = 'ok' AND rehearsal.cfg('srid_grants_status') = 'anon=rawdD authenticated=rawdD'
    AND rehearsal.cfg('srid_problems_status') = '',
    rehearsal.cfg('srid_health_status') || ' / ' || rehearsal.cfg('srid_grants_status'));
  PERFORM rehearsal.t('T1g the applies sent nothing', rehearsal.qmax() = 0);
END
$t$;

-- T2: intact table, first run: ok, no email, telemetry written.
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  UPDATE public.platform_config SET value = to_jsonb('old'::text) WHERE key = 'srid_health_at';
  r := rehearsal.check();
  PERFORM rehearsal.t('T2a intact: ok, nothing to say', r ->> 'status' = 'ok' AND (r ->> 'emails_sent')::int = 0, r::text);
  PERFORM rehearsal.t('T2b intact: no email', NOT EXISTS (SELECT 1 FROM rehearsal.mails(q)));
  PERFORM rehearsal.t('T2c the detail says it', rehearsal.cfg('srid_health_detail')
    = 'fila 4326 intacta · 8500 filas · permisos anon=rawdD authenticated=rawdD (anon y authenticated pueden escribir)',
    rehearsal.cfg('srid_health_detail'));
  PERFORM rehearsal.t('T2d the heartbeat moves', rehearsal.cfg('srid_health_at') <> 'old');
END
$t$;

-- T3: anon deletes row 4326.
SET ROLE anon;
DELETE FROM public.spatial_ref_sys WHERE srid = 4326;
RESET ROLE;
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  INSERT INTO rehearsal.mark VALUES (q);
  r := rehearsal.check();
  PERFORM rehearsal.t('T3a deleted row: failing', r ->> 'status' = 'failing'
    AND (r -> 'problems') ? 'falta la fila del SRID 4326', r::text);
  PERFORM rehearsal.t('T3b one email per recipient, with its label',
    (SELECT count(*) FROM rehearsal.mails(q) WHERE label = 'srid-health-alert') = 2
    AND (SELECT array_agg(rcpt ORDER BY rcpt) FROM rehearsal.mails(q)) = ARRAY['dueno@example.com', 'ops@example.com']);
  PERFORM rehearsal.t('T3c subject and body',
    (SELECT bool_and(subject = '[TriciGo] spatial_ref_sys alterada: la búsqueda y el despacho pueden fallar'
                     AND template LIKE '%falta la fila del SRID 4326%'
                     AND template LIKE '%FROM public.spatial_ref_sys_baseline ON CONFLICT (srid) DO UPDATE%'
                     AND template LIKE '%Cannot find SRID (4326)%'
                     AND auth = 'Bearer test-key') FROM rehearsal.mails(q)));
  PERFORM rehearsal.t('T3d the status records the alert', rehearsal.cfg('srid_health_status') = 'failing');
  PERFORM rehearsal.t('T3e the detail names the problem', rehearsal.cfg('srid_health_detail') LIKE 'falta la fila del SRID 4326 · 8499 filas%',
    rehearsal.cfg('srid_health_detail'));
END
$t$;

-- T4: still broken: no second email.
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T4 still broken: no repeat', r ->> 'status' = 'failing' AND NOT EXISTS (SELECT 1 FROM rehearsal.mails(q)), r::text);
END
$t$;

-- T5: restored with the statement of the email: recovery email.
SELECT rehearsal.restore();
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T5a restored: ok', r ->> 'status' = 'ok' AND r ->> 'previous' = 'failing', r::text);
  PERFORM rehearsal.t('T5b one recovery email per recipient',
    (SELECT count(*) FROM rehearsal.mails(q) WHERE subject = '[TriciGo] spatial_ref_sys recuperada' AND label = 'srid-health-alert') = 2
    AND (SELECT count(*) FROM rehearsal.mails(q)) = 2);
  PERFORM rehearsal.t('T5c the recovery has no restore instructions',
    (SELECT bool_and(template NOT LIKE '%ON CONFLICT%') FROM rehearsal.mails(q)));
  PERFORM rehearsal.t('T5d status back to ok', rehearsal.cfg('srid_health_status') = 'ok');
END
$t$;

-- T6: each field of row 4326 that anon can change is seen (read-only check, no email).
SET ROLE anon;
UPDATE public.spatial_ref_sys SET srtext = srtext || ' ' WHERE srid = 4326;
RESET ROLE;
SELECT rehearsal.t('T6a srtext', (rehearsal.health() -> 'problems') = '["cambió srtext de la fila 4326"]', rehearsal.health()::text);
SELECT rehearsal.restore();
SET ROLE anon;
UPDATE public.spatial_ref_sys SET proj4text = '+proj=longlat +ellps=intl +no_defs' WHERE srid = 4326;
RESET ROLE;
SELECT rehearsal.t('T6b proj4text', (rehearsal.health() -> 'problems') = '["cambió proj4text de la fila 4326"]', rehearsal.health()::text);
SELECT rehearsal.restore();
SET ROLE anon;
UPDATE public.spatial_ref_sys SET auth_srid = 4269 WHERE srid = 4326;
RESET ROLE;
SELECT rehearsal.t('T6c auth_srid', (rehearsal.health() -> 'problems') = '["cambió auth_name o auth_srid de la fila 4326"]', rehearsal.health()::text);
SELECT rehearsal.restore();
SET ROLE anon;
UPDATE public.spatial_ref_sys SET srtext = NULL WHERE srid = 4326;
RESET ROLE;
SELECT rehearsal.t('T6d srtext set to NULL', (rehearsal.health() -> 'problems') = '["cambió srtext de la fila 4326"]', rehearsal.health()::text);
SELECT rehearsal.restore();
SELECT rehearsal.t('T6e restored after the edits', rehearsal.health() ->> 'status' = 'ok', rehearsal.health()::text);

-- T7: anon deletes 600 other rows: row 4326 intact, but the table shrank under 8000.
SET ROLE anon;
DELETE FROM public.spatial_ref_sys WHERE srid BETWEEN 5000 AND 5599;
RESET ROLE;
SELECT rehearsal.t('T7a 7900 rows: failing',
  rehearsal.health() ->> 'status' = 'failing'
  AND (rehearsal.health() -> 'problems') = '["quedan 7900 filas (el 2026-12-06 había 8500)"]', rehearsal.health()::text);
INSERT INTO public.spatial_ref_sys (srid, auth_name, auth_srid, srtext, proj4text)
SELECT g, 'EPSG', g, 'filler ' || g, '+proj=filler' FROM generate_series(5000, 5599) AS g;
SELECT rehearsal.t('T7b 8500 rows again: ok', rehearsal.health() ->> 'status' = 'ok', rehearsal.health()::text);

-- T8: Supabase revokes the writes (as the owner): good-news email, status stays ok.
SET ROLE supabase_admin;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.spatial_ref_sys FROM anon, authenticated;
RESET ROLE;
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T8a revoked: still ok, new grants', r ->> 'status' = 'ok' AND r ->> 'grants' = 'anon=r authenticated=r', r::text);
  PERFORM rehearsal.t('T8b the email says Supabase closed it',
    (SELECT count(*) FROM rehearsal.mails(q)
      WHERE subject = '[TriciGo] Supabase quitó la escritura de anon y authenticated en spatial_ref_sys'
        AND template LIKE '%TG-27 se puede cerrar%' AND template LIKE '%antes: anon=rawdD authenticated=rawdD%') = 2
    AND (SELECT count(*) FROM rehearsal.mails(q)) = 2);
  PERFORM rehearsal.t('T8c grants recorded', rehearsal.cfg('srid_grants_status') = 'anon=r authenticated=r'
    AND rehearsal.cfg('srid_health_status') = 'ok');
  PERFORM rehearsal.t('T8d the detail says no writes', rehearsal.cfg('srid_health_detail') LIKE '%(sin escritura para anon ni authenticated)');
  r := rehearsal.check();
  PERFORM rehearsal.t('T8e no repeat', (r ->> 'emails_sent')::int = 0, r::text);
END
$t$;

-- T19: after the good news, a write on a single column is still a write: not good news again.
SET ROLE supabase_admin;
GRANT UPDATE (srtext) ON public.spatial_ref_sys TO anon;
RESET ROLE;
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T19a a column UPDATE counts as w', r ->> 'grants' = 'anon=rw authenticated=r', r::text);
  PERFORM rehearsal.t('T19b the email says the writes came back, not good news',
    (SELECT count(*) FROM rehearsal.mails(q)
      WHERE subject = '[TriciGo] Cambiaron los permisos de spatial_ref_sys'
        AND template LIKE '%volvieron a poder escribir%' AND template NOT LIKE '%TG-27 se puede cerrar%') = 2
    AND (SELECT count(*) FROM rehearsal.mails(q)) = 2);
END
$t$;
SET ROLE supabase_admin;
REVOKE UPDATE (srtext) ON public.spatial_ref_sys FROM anon;
RESET ROLE;
SELECT rehearsal.t('T19c closed again: the good news again',
  rehearsal.check() ->> 'subject' = '[TriciGo] Supabase quitó la escritura de anon y authenticated en spatial_ref_sys');

-- T9: a write granted to PUBLIC counts for anon and authenticated too.
SET ROLE supabase_admin;
GRANT DELETE ON public.spatial_ref_sys TO PUBLIC;
RESET ROLE;
SELECT rehearsal.t('T9 PUBLIC DELETE opens the writes',
  rehearsal.health() ->> 'grants' = 'anon=rd authenticated=rd' AND (rehearsal.health() ->> 'write_open')::boolean, rehearsal.health()::text);
SET ROLE supabase_admin;
REVOKE DELETE ON public.spatial_ref_sys FROM PUBLIC;
RESET ROLE;

-- T10: the writes come back: an email that says so.
SET ROLE supabase_admin;
GRANT INSERT, UPDATE, DELETE, TRUNCATE ON public.spatial_ref_sys TO anon, authenticated;
RESET ROLE;
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T10a reopened', r ->> 'grants' = 'anon=rawdD authenticated=rawdD' AND r ->> 'status' = 'ok', r::text);
  PERFORM rehearsal.t('T10b the email says the writes came back',
    (SELECT count(*) FROM rehearsal.mails(q)
      WHERE subject = '[TriciGo] Cambiaron los permisos de spatial_ref_sys'
        AND template LIKE '%volvieron a poder escribir%' AND template LIKE '%Antes: <code>anon=r authenticated=r</code>%') = 2);
END
$t$;

-- T11: no recipients: the change is kept pending and sent once there are.
UPDATE public.platform_config SET value = '""'::jsonb WHERE key = 'business_notification_email';
SET ROLE anon;
DELETE FROM public.spatial_ref_sys WHERE srid = 4326;
RESET ROLE;
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T11a no recipients: pending, nothing sent',
    (r ->> 'pending')::boolean AND (r ->> 'emails_sent')::int = 0 AND NOT EXISTS (SELECT 1 FROM rehearsal.mails(q)), r::text);
  PERFORM rehearsal.t('T11b the status keeps what the team knows', rehearsal.cfg('srid_health_status') = 'ok');
  PERFORM rehearsal.t('T11c the detail says it is pending', rehearsal.cfg('srid_health_detail') LIKE '%aviso pendiente%');
END
$t$;
UPDATE public.platform_config SET value = '"ops@example.com"'::jsonb WHERE key = 'business_notification_email';
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T11d with a recipient again: the alert goes out',
    r ->> 'status' = 'failing' AND (SELECT count(*) FROM rehearsal.mails(q) WHERE rcpt = 'ops@example.com') = 1
    AND (SELECT count(*) FROM rehearsal.mails(q)) = 1, r::text);
END
$t$;

-- T12: no vault key: a change makes the run fail (so check_cron_sql_failures sees it); no change does not.
SELECT rehearsal.restore();
SET rehearsal.service_key = 'none';
DO $t$
DECLARE r jsonb; v_raised boolean := false; v_detail text;
BEGIN
  BEGIN
    r := rehearsal.check();
  EXCEPTION WHEN raise_exception THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  END;
  PERFORM rehearsal.t('T12a a change without the key fails the run', v_raised AND v_detail = 'srid_health_no_service_key', coalesce(r::text, v_detail));
  PERFORM rehearsal.t('T12b and leaves the status as it was', rehearsal.cfg('srid_health_status') = 'failing');
END
$t$;
RESET rehearsal.service_key;
DO $t$
DECLARE r jsonb;
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T12c with the key, the recovery goes out', r ->> 'status' = 'ok' AND (r ->> 'emails_sent')::int = 1, r::text);
END
$t$;
SET rehearsal.service_key = 'none';
SELECT rehearsal.t('T12d no change and no key: the run succeeds', (rehearsal.check() ->> 'emails_sent')::int = 0);
RESET rehearsal.service_key;

-- T13: the backup is checked too, and a tampered backup is never offered as the restore source.
UPDATE public.spatial_ref_sys_baseline SET proj4text = '+proj=longlat +ellps=intl' WHERE srid = 4326;
SELECT rehearsal.t('T13a a tampered backup fails',
  (rehearsal.health() -> 'problems') = '["la copia spatial_ref_sys_baseline no coincide con la fila de 2026-12-06"]', rehearsal.health()::text);
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T13b the alert says not to restore from it',
    r ->> 'status' = 'failing' AND (SELECT count(*) FROM rehearsal.mails(q)
      WHERE template LIKE '%No restaures desde la copia%' AND template NOT LIKE '%ON CONFLICT%') = 1, r::text);
END
$t$;
UPDATE public.spatial_ref_sys_baseline SET proj4text = '+proj=longlat +datum=WGS84 +no_defs ' WHERE srid = 4326;
SELECT rehearsal.t('T13c fixed: recovery', rehearsal.check() ->> 'subject' = '[TriciGo] spatial_ref_sys recuperada');

-- T14: while row 4326 is already missing, the table is renamed by its owner and comes back:
-- "sigue alterada" both times, never the good news, and no "volvieron" paragraph after "sin tabla".
SET ROLE anon;
DELETE FROM public.spatial_ref_sys WHERE srid = 4326;
RESET ROLE;
SELECT rehearsal.t('T14a row missing: alert',
  rehearsal.check() ->> 'subject' = '[TriciGo] spatial_ref_sys alterada: la búsqueda y el despacho pueden fallar');
SET ROLE supabase_admin;
ALTER TABLE public.spatial_ref_sys RENAME TO spatial_ref_sys_gone;
RESET ROLE;
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T14b missing table: still failing, no error', r ->> 'status' = 'failing'
    AND (r -> 'problems') ? 'la tabla public.spatial_ref_sys no existe' AND r ->> 'grants' = 'sin tabla', r::text);
  PERFORM rehearsal.t('T14c the email is "sigue alterada", not the good news',
    (SELECT count(*) FROM rehearsal.mails(q) WHERE subject = '[TriciGo] spatial_ref_sys sigue alterada: cambió lo que falla') = 1
    AND (SELECT count(*) FROM rehearsal.mails(q)) = 1);
END
$t$;
SET ROLE supabase_admin;
ALTER TABLE public.spatial_ref_sys_gone RENAME TO spatial_ref_sys;
RESET ROLE;
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T14d back, row still missing: "sigue alterada" without "volvieron"',
    r ->> 'grants' = 'anon=rawdD authenticated=rawdD'
    AND (SELECT count(*) FROM rehearsal.mails(q) WHERE subject = '[TriciGo] spatial_ref_sys sigue alterada: cambió lo que falla'
           AND template NOT LIKE '%volvieron a poder escribir%' AND template LIKE '%ON CONFLICT%') = 1, r::text);
END
$t$;
SELECT rehearsal.restore();
SELECT rehearsal.t('T14e restored: recovery', rehearsal.check() ->> 'subject' = '[TriciGo] spatial_ref_sys recuperada');

-- T16: at most one email every 15 minutes; a change inside the window waits and is sent after it.
SET ROLE anon;
DELETE FROM public.spatial_ref_sys WHERE srid = 4326;
RESET ROLE;
SELECT rehearsal.t('T16a alert', rehearsal.check() ->> 'status' = 'failing');
SELECT rehearsal.restore();
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check(false);
  PERFORM rehearsal.t('T16b inside the window: pending, nothing sent',
    (r ->> 'pending')::boolean AND NOT EXISTS (SELECT 1 FROM rehearsal.mails(q))
    AND rehearsal.cfg('srid_health_status') = 'failing'
    AND rehearsal.cfg('srid_health_detail') LIKE '%aviso en espera%', r::text);
  r := rehearsal.check();
  PERFORM rehearsal.t('T16c after the window: the recovery goes out',
    r ->> 'subject' = '[TriciGo] spatial_ref_sys recuperada' AND (SELECT count(*) FROM rehearsal.mails(q)) = 1, r::text);
END
$t$;

-- T17: what fails changes while it stays failing: one email each time, then the recovery.
SET ROLE anon;
DELETE FROM public.spatial_ref_sys WHERE srid = 4326;
RESET ROLE;
SELECT rehearsal.t('T17a alert', rehearsal.check() ->> 'status' = 'failing');
SET ROLE anon;
DELETE FROM public.spatial_ref_sys WHERE srid BETWEEN 5000 AND 5599;
RESET ROLE;
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T17b a new problem while failing: "sigue alterada" with both',
    (SELECT count(*) FROM rehearsal.mails(q) WHERE subject = '[TriciGo] spatial_ref_sys sigue alterada: cambió lo que falla'
       AND template LIKE '%falta la fila del SRID 4326%' AND template LIKE '%quedan 7899 filas%') = 1, r::text);
END
$t$;
SELECT rehearsal.restore();
SELECT rehearsal.t('T17c the row back, rows still missing: "sigue alterada"',
  rehearsal.check() ->> 'subject' = '[TriciGo] spatial_ref_sys sigue alterada: cambió lo que falla'
  AND rehearsal.cfg('srid_problems_status') = 'quedan 7900 filas (el 2026-12-06 había 8500)', rehearsal.cfg('srid_problems_status'));
INSERT INTO public.spatial_ref_sys (srid, auth_name, auth_srid, srtext, proj4text)
SELECT g, 'EPSG', g, 'filler ' || g, '+proj=filler' FROM generate_series(5000, 5599) AS g;
SELECT rehearsal.t('T17d all back: recovery', rehearsal.check() ->> 'subject' = '[TriciGo] spatial_ref_sys recuperada'
  AND rehearsal.cfg('srid_problems_status') = '');

-- T18: losing SELECT breaks geography like losing the row: an alert, never the good news.
SET ROLE supabase_admin;
REVOKE ALL ON public.spatial_ref_sys FROM anon, authenticated, PUBLIC;
RESET ROLE;
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T18a no SELECT: failing', r ->> 'status' = 'failing' AND r ->> 'grants' = 'anon= authenticated='
    AND (r -> 'problems') ? 'anon o authenticated ya no pueden leer la tabla', r::text);
  PERFORM rehearsal.t('T18b the email is the alert',
    (SELECT count(*) FROM rehearsal.mails(q)
      WHERE subject = '[TriciGo] spatial_ref_sys alterada: la búsqueda y el despacho pueden fallar'
        AND template NOT LIKE '%TG-27 se puede cerrar%') = 1);
END
$t$;
SET ROLE supabase_admin;
GRANT ALL ON public.spatial_ref_sys TO anon, authenticated;
GRANT SELECT ON public.spatial_ref_sys TO PUBLIC;
RESET ROLE;
SELECT rehearsal.t('T18c grants back: recovery', rehearsal.check() ->> 'subject' = '[TriciGo] spatial_ref_sys recuperada');

-- T20: the writes are revoked while the table is still broken: "Cambiaron los permisos", not the good news.
SET ROLE anon;
DELETE FROM public.spatial_ref_sys WHERE srid = 4326;
RESET ROLE;
SELECT rehearsal.t('T20a alert', rehearsal.check() ->> 'status' = 'failing');
SET ROLE supabase_admin;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.spatial_ref_sys FROM anon, authenticated;
RESET ROLE;
DO $t$
DECLARE r jsonb; q bigint := rehearsal.qmax();
BEGIN
  r := rehearsal.check();
  PERFORM rehearsal.t('T20b read-only while broken: no good news',
    r ->> 'grants' = 'anon=r authenticated=r'
    AND (SELECT count(*) FROM rehearsal.mails(q)
      WHERE subject = '[TriciGo] Cambiaron los permisos de spatial_ref_sys'
        AND template LIKE '%La tabla sigue alterada.%' AND template LIKE '%ON CONFLICT%'
        AND template NOT LIKE '%TG-27 se puede cerrar%') = 1, r::text);
END
$t$;
SELECT rehearsal.restore();
SELECT rehearsal.t('T20c restored: recovery', rehearsal.check() ->> 'subject' = '[TriciGo] spatial_ref_sys recuperada');

-- T15: every email body is a full page.
SELECT rehearsal.t('T15 the bodies are complete',
  (SELECT bool_and(template LIKE '<!DOCTYPE html>%</body></html>') FROM rehearsal.mails(0)));
\endif
