-- ============================================================
-- 00728: watchdog for public.spatial_ref_sys (TG-27)
--
-- public.spatial_ref_sys is PostGIS's table of coordinate systems. Its owner
-- is supabase_admin, and anon and authenticated hold every privilege on it
-- (arwdDxtm, granted by supabase_admin). It sits in public, so the Data API
-- exposes it: anyone with the publishable key can UPDATE or DELETE a row. We
-- cannot revoke that (postgres is not the owner and has no GRANT OPTION); it
-- was asked of Supabase in ticket SU-480720 on 2026-10-03.
--
-- TriciGo uses one SRID, 4326 (177 uses in the migrations, no other). Without
-- its row, every geography distance fails with "Cannot find SRID (4326) in
-- spatial_ref_sys" (checked with PostGIS 3.5.6: ST_Distance and ST_DWithin on
-- geography): place search near the rider, the address of the pin and driver
-- dispatch. The geography cast itself keeps working. A role that cannot read
-- the table fails the same way ("permission denied for table spatial_ref_sys").
--
-- What this adds:
--   A. public.spatial_ref_sys_baseline: a copy of row 4326 as it is today, to
--      restore it with one statement. The copy is taken only when the live row
--      is the one measured in production on 2026-12-06; otherwise the
--      migration aborts instead of keeping a tampered row as the reference.
--   B. spatial_ref_sys_health_now(): read-only. Row 4326 exists, its
--      auth_name/auth_srid are EPSG/4326 and the md5 of srtext and proj4text
--      are the ones measured on 2026-12-06 (PostGIS 3.3.7); the table keeps at
--      least 8000 rows (8500 that day); anon and authenticated can still read
--      it; the backup still matches. It also reports what anon and
--      authenticated can do (r=SELECT, a=INSERT, w=UPDATE, d=DELETE,
--      D=TRUNCATE; a and w also count a grant on a single column):
--      'anon=rawdD authenticated=rawdD' today, 'anon=r authenticated=r' once
--      Supabase revokes the writes.
--   C. check_spatial_ref_sys(): every 5 minutes (job check-spatial-ref-sys).
--      One email to business_notification_email when something changes: ok
--      <-> failing, what is failing while it stays failing, or the permissions
--      of anon/authenticated. The "Supabase closed it" email goes out only
--      with the table intact and the permissions exactly
--      'anon=r authenticated=r'. At most one email every 15 minutes: a change
--      inside that window waits and goes out with the state of that moment
--      (anon can flip the row back and forth; this keeps it to 4 emails an
--      hour). Sent with cron_http_post, label srid-health-alert, never raw
--      net.http_post. State in platform_config: srid_health_status,
--      srid_problems_status and srid_grants_status hold what the team was
--      last told (written only when an email was queued, so a change with no
--      recipients or inside the window is retried); srid_health_detail,
--      srid_health_at and srid_health_alerted_at are telemetry (not audited:
--      00606).
--
-- Known limit, the same as the other watchdogs except 00712: an email that
-- send-email rejects is not retried. check_cron_http_failures reports the
-- srid-health-alert failures, through send-email too.
--
-- Why every 5 minutes: the check reads one row by primary key and counts
-- 8500 rows (7 ms in production), and it emails only on a change, so the
-- cadence changes nothing but how long dispatch can be broken before anyone
-- knows. No EXCEPTION WHEN OTHERS anywhere (00640): if the check breaks, its
-- own run fails in cron.job_run_details and check_cron_sql_failures says so.
-- Rehearsal: supabase/tests/00728/run.sh.
-- ============================================================

-- ── A. Backup of row 4326 ────────────────────────────────────────────────────
-- Lock table: RLS without policies. Only service_role reads it; postgres (the
-- owner) restores from it.
CREATE TABLE IF NOT EXISTS public.spatial_ref_sys_baseline (
  srid      integer PRIMARY KEY,
  auth_name varchar(256),
  auth_srid integer,
  srtext    varchar(2048),
  proj4text varchar(2048),
  copied_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.spatial_ref_sys_baseline ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.spatial_ref_sys_baseline FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.spatial_ref_sys_baseline TO service_role;
COMMENT ON TABLE public.spatial_ref_sys_baseline IS
  '00728: copy of row 4326 of spatial_ref_sys taken on apply, to restore it. Checked by spatial_ref_sys_health_now().';

DO $copy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.spatial_ref_sys_baseline WHERE srid = 4326) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.spatial_ref_sys
      WHERE srid = 4326 AND auth_name = 'EPSG' AND auth_srid = 4326
        AND md5(srtext) = 'b15bafbdc1d2d38b9f1e31bd95f3082e'
        AND md5(proj4text) = '723f5f14abf4ef619865a2c068974932') THEN
      RAISE EXCEPTION '00728: row 4326 of spatial_ref_sys is missing or is not the one measured on 2026-12-06; it was not copied. Check it before applying.';
    END IF;
    INSERT INTO public.spatial_ref_sys_baseline (srid, auth_name, auth_srid, srtext, proj4text)
    SELECT srid, auth_name, auth_srid, srtext, proj4text
    FROM public.spatial_ref_sys WHERE srid = 4326;
  END IF;
END
$copy$;

-- ── B. What the table looks like now ─────────────────────────────────────────
-- INSERT and UPDATE use has_any_column_privilege: a grant on one column is a write too.
-- DELETE and TRUNCATE only exist for the whole table.
CREATE OR REPLACE FUNCTION public._spatial_ref_sys_grants()
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_out text;
BEGIN
  IF to_regclass('public.spatial_ref_sys') IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT string_agg(r.role || '=' || concat_ws('',
           CASE WHEN has_table_privilege(r.role, 'public.spatial_ref_sys', 'SELECT')        THEN 'r' END,
           CASE WHEN has_any_column_privilege(r.role, 'public.spatial_ref_sys', 'INSERT')   THEN 'a' END,
           CASE WHEN has_any_column_privilege(r.role, 'public.spatial_ref_sys', 'UPDATE')   THEN 'w' END,
           CASE WHEN has_table_privilege(r.role, 'public.spatial_ref_sys', 'DELETE')        THEN 'd' END,
           CASE WHEN has_table_privilege(r.role, 'public.spatial_ref_sys', 'TRUNCATE')      THEN 'D' END),
         ' ' ORDER BY r.role)
    INTO v_out
  FROM unnest(ARRAY['anon', 'authenticated']) AS r(role);
  RETURN v_out;
END;
$function$;

COMMENT ON FUNCTION public._spatial_ref_sys_grants() IS
  '00728: what anon and authenticated can do on spatial_ref_sys (r=SELECT a=INSERT w=UPDATE d=DELETE D=TRUNCATE).';

CREATE OR REPLACE FUNCTION public.spatial_ref_sys_health_now()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  -- Row 4326 in production on 2026-12-06 (PostGIS 3.3.7; the same in 3.5.6).
  c_srtext_md5 constant text    := 'b15bafbdc1d2d38b9f1e31bd95f3082e';
  c_proj4_md5  constant text    := '723f5f14abf4ef619865a2c068974932';
  c_min_rows   constant integer := 8000;  -- 8500 rows that day; PostGIS upgrades only add rows
  v_problems   jsonb := '[]'::jsonb;
  v_auth_name  text;
  v_auth_srid  integer;
  v_srtext_md5 text;
  v_proj4_md5  text;
  v_rows       bigint := 0;
  v_grants     text;
BEGIN
  IF to_regclass('public.spatial_ref_sys') IS NULL THEN
    v_problems := v_problems || to_jsonb('la tabla public.spatial_ref_sys no existe'::text);
  ELSE
    SELECT auth_name, auth_srid, md5(srtext), md5(proj4text)
      INTO v_auth_name, v_auth_srid, v_srtext_md5, v_proj4_md5
    FROM public.spatial_ref_sys WHERE srid = 4326;
    IF NOT FOUND THEN
      v_problems := v_problems || to_jsonb('falta la fila del SRID 4326'::text);
    ELSE
      IF v_auth_name IS DISTINCT FROM 'EPSG' OR v_auth_srid IS DISTINCT FROM 4326 THEN
        v_problems := v_problems || to_jsonb('cambió auth_name o auth_srid de la fila 4326'::text);
      END IF;
      IF v_srtext_md5 IS DISTINCT FROM c_srtext_md5 THEN
        v_problems := v_problems || to_jsonb('cambió srtext de la fila 4326'::text);
      END IF;
      IF v_proj4_md5 IS DISTINCT FROM c_proj4_md5 THEN
        v_problems := v_problems || to_jsonb('cambió proj4text de la fila 4326'::text);
      END IF;
    END IF;

    SELECT count(*) INTO v_rows FROM public.spatial_ref_sys;
    IF v_rows < c_min_rows THEN
      v_problems := v_problems || to_jsonb(format('quedan %s filas (el 2026-12-06 había 8500)', v_rows));
    END IF;

    -- PostGIS reads the row as the caller: without SELECT, a geography distance run as them fails.
    IF NOT has_table_privilege('anon', 'public.spatial_ref_sys', 'SELECT')
       OR NOT has_table_privilege('authenticated', 'public.spatial_ref_sys', 'SELECT') THEN
      v_problems := v_problems || to_jsonb('anon o authenticated ya no pueden leer la tabla'::text);
    END IF;

    v_grants := public._spatial_ref_sys_grants();
  END IF;

  -- The backup is the restore source: if it no longer matches, a restore would be wrong.
  IF to_regclass('public.spatial_ref_sys_baseline') IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.spatial_ref_sys_baseline
       WHERE srid = 4326 AND auth_name = 'EPSG' AND auth_srid = 4326
         AND md5(srtext) = c_srtext_md5 AND md5(proj4text) = c_proj4_md5) THEN
    v_problems := v_problems || to_jsonb('la copia spatial_ref_sys_baseline no coincide con la fila de 2026-12-06'::text);
  END IF;

  RETURN jsonb_build_object(
    'status',     CASE WHEN jsonb_array_length(v_problems) > 0 THEN 'failing' ELSE 'ok' END,
    'problems',   v_problems,
    'rows',       v_rows,
    'grants',     v_grants,
    -- After the '=' of a role, never in its name: 'anon' and 'authenticated' hold an a and a d.
    'write_open', COALESCE(v_grants ~ '=r?[awdD]', false));
END;
$function$;

COMMENT ON FUNCTION public.spatial_ref_sys_health_now() IS
  '00728: read-only state of spatial_ref_sys (row 4326, row count, read access, backup, permissions of anon/authenticated).';

-- ── C. The check ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.check_spatial_ref_sys()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  -- What anon and authenticated could do on 2026-12-06: the state before any email.
  c_seed_grants constant text     := 'anon=rawdD authenticated=rawdD';
  c_read_only   constant text     := 'anon=r authenticated=r';
  c_cooldown    constant interval := interval '15 minutes';
  c_backup_bad  constant text     := 'la copia spatial_ref_sys_baseline no coincide con la fila de 2026-12-06';
  v_now          jsonb := public.spatial_ref_sys_health_now();
  v_status       text  := v_now ->> 'status';
  v_grants       text  := COALESCE(v_now ->> 'grants', 'sin tabla');
  v_write_open   boolean := (v_now ->> 'write_open')::boolean;
  v_prev         text;
  v_prev_probs   text;
  v_prev_grants  text;
  v_alerted_raw  text;
  v_alerted_at   timestamptz;
  v_status_chg   boolean;
  v_probs_chg    boolean;
  v_grants_chg   boolean;
  v_problems     text;
  v_items        text;
  v_detail       text;
  v_to_raw       text;
  v_key          text;
  v_headers      jsonb;
  v_rcpt         text;
  v_subject      text;
  v_title        text;
  v_color        text;
  v_intro        text;
  v_extra        text := '';
  v_html         text;
  v_sent         integer := 0;
  v_pending      boolean := false;
BEGIN
  SELECT value #>> '{}' INTO v_prev        FROM platform_config WHERE key = 'srid_health_status';
  SELECT value #>> '{}' INTO v_prev_probs  FROM platform_config WHERE key = 'srid_problems_status';
  SELECT value #>> '{}' INTO v_prev_grants FROM platform_config WHERE key = 'srid_grants_status';
  SELECT value #>> '{}' INTO v_alerted_raw FROM platform_config WHERE key = 'srid_health_alerted_at';
  v_prev        := COALESCE(v_prev, 'ok');
  v_prev_probs  := COALESCE(v_prev_probs, '');
  v_prev_grants := COALESCE(v_prev_grants, c_seed_grants);
  v_alerted_at  := CASE WHEN v_alerted_raw ~ '^[0-9]{4}-' THEN v_alerted_raw::timestamptz END;

  SELECT string_agg(p, ' · ' ORDER BY ord), string_agg('<li>' || public._html_escape(p) || '</li>', '' ORDER BY ord)
    INTO v_problems, v_items
  FROM jsonb_array_elements_text(v_now -> 'problems') WITH ORDINALITY AS t(p, ord);

  v_detail := COALESCE(v_problems, 'fila 4326 intacta')
    || ' · ' || (v_now ->> 'rows') || ' filas · permisos ' || v_grants
    || CASE WHEN v_write_open THEN ' (anon y authenticated pueden escribir)'
            ELSE ' (sin escritura para anon ni authenticated)' END;

  v_status_chg := v_status IS DISTINCT FROM v_prev;
  v_probs_chg  := COALESCE(v_problems, '') IS DISTINCT FROM v_prev_probs;
  v_grants_chg := v_grants IS DISTINCT FROM v_prev_grants;

  IF v_status_chg OR v_probs_chg OR v_grants_chg THEN
    SELECT value #>> '{}' INTO v_to_raw FROM platform_config WHERE key = 'business_notification_email';
    IF v_to_raw IS NULL OR position('@' IN v_to_raw) = 0 THEN
      -- Nobody to tell: keep the old state so the next run with recipients sends it.
      v_pending := true;
      v_detail := v_detail || ' · aviso pendiente: business_notification_email no tiene direcciones';
    ELSIF v_alerted_at > now() - c_cooldown THEN
      -- Another email went out less than 15 minutes ago: this one waits, with the state of then.
      v_pending := true;
      v_detail := v_detail || ' · aviso en espera: el anterior salió hace menos de 15 minutos';
    ELSE
      v_key := get_service_role_key();
      IF v_key IS NULL THEN
        -- Without the key the email would die in a 401 that nobody sees.
        RAISE EXCEPTION 'check_spatial_ref_sys: no service role key in the vault'
          USING DETAIL = 'srid_health_no_service_key';
      END IF;
      v_headers := jsonb_build_object('Content-Type', 'application/json',
                                      'Authorization', 'Bearer ' || v_key, 'apikey', v_key);

      IF v_status_chg AND v_status = 'failing' THEN
        v_subject := '[TriciGo] spatial_ref_sys alterada: la búsqueda y el despacho pueden fallar';
        v_title   := 'spatial_ref_sys alterada';
        v_color   := '#dc2626';
        v_intro   := 'La tabla de sistemas de coordenadas de PostGIS ya no es la de siempre. '
          || 'Sin la fila 4326, toda distancia con <code>geography</code> falla con '
          || '<code>Cannot find SRID (4326) in spatial_ref_sys</code>: la búsqueda de lugares cercanos, '
          || 'la dirección del pin y el despacho de conductores.';
      ELSIF v_status_chg THEN
        v_subject := '[TriciGo] spatial_ref_sys recuperada';
        v_title   := 'spatial_ref_sys recuperada';
        v_color   := '#16a34a';
        v_intro   := 'La fila del SRID 4326 vuelve a ser la de siempre y la tabla tiene sus filas.';
      ELSIF v_probs_chg THEN
        v_subject := '[TriciGo] spatial_ref_sys sigue alterada: cambió lo que falla';
        v_title   := 'spatial_ref_sys sigue alterada';
        v_color   := '#dc2626';
        v_intro   := 'La tabla sigue sin ser la de siempre, y cambió lo que falla. Esto es lo que falla ahora:';
      ELSIF v_status = 'ok' AND v_grants = c_read_only THEN
        v_subject := '[TriciGo] Supabase quitó la escritura de anon y authenticated en spatial_ref_sys';
        v_title   := 'spatial_ref_sys ya no se puede escribir desde la API';
        v_color   := '#16a34a';
        v_intro   := 'anon y authenticated ya no pueden escribir en <code>public.spatial_ref_sys</code>, '
          || 'y siguen pudiendo leerla: el pedido del ticket SU-480720 está hecho, y TG-27 se puede cerrar.';
      ELSE
        v_subject := '[TriciGo] Cambiaron los permisos de spatial_ref_sys';
        v_title   := 'Cambiaron los permisos de spatial_ref_sys';
        v_color   := '#d97706';
        v_intro   := 'Cambiaron los permisos de anon o authenticated sobre <code>public.spatial_ref_sys</code>'
          || CASE WHEN v_write_open THEN ', y todavía pueden escribir en ella.' ELSE '.' END
          || CASE WHEN v_status = 'failing' THEN ' La tabla sigue alterada.' ELSE '' END;
      END IF;

      IF v_status = 'failing' AND (v_now -> 'problems') ? c_backup_bad THEN
        v_extra := '<p><b>No restaures desde la copia:</b> <code>spatial_ref_sys_baseline</code> tampoco es la '
          || 'de 2026-12-06. Solo <code>postgres</code> o <code>service_role</code> pueden escribirla: hay que '
          || 'ver quién la cambió antes de tocar nada.</p>';
      ELSIF v_status = 'failing' THEN
        v_extra := '<p><b>Para restaurar la fila 4326</b> desde la copia que guardó la migración 00728 '
          || '(en el SQL Editor, como <code>postgres</code>):</p>'
          || '<pre style="background:#f4f4f5;padding:12px;font-size:12px;white-space:pre-wrap">'
          || public._html_escape('INSERT INTO public.spatial_ref_sys (srid, auth_name, auth_srid, srtext, proj4text) '
               || 'SELECT srid, auth_name, auth_srid, srtext, proj4text FROM public.spatial_ref_sys_baseline '
               || 'ON CONFLICT (srid) DO UPDATE SET auth_name = EXCLUDED.auth_name, auth_srid = EXCLUDED.auth_srid, '
               || 'srtext = EXCLUDED.srtext, proj4text = EXCLUDED.proj4text;')
          || '</pre>'
          || '<p>La copia tiene solo la fila 4326, la única que usa TriciGo. Si faltan otras filas, '
          || 'hay que pedírselas a Supabase. Los pedidos que la cambiaron quedan en <code>edge_logs</code> '
          || '(24 h): filtrar <code>request.path</code> por <code>/rest/v1/spatial_ref_sys</code>.</p>';
      END IF;
      IF v_grants_chg AND v_write_open AND v_prev_grants <> 'sin tabla' AND v_prev_grants !~ '=r?[awdD]' THEN
        v_extra := v_extra || '<p><b>anon o authenticated volvieron a poder escribir</b> en la tabla. '
          || 'Antes: <code>' || public._html_escape(v_prev_grants) || '</code>.</p>';
      END IF;

      v_html := '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:620px;margin:0 auto;padding:24px;color:#111">'
        || '<h2 style="color:' || v_color || ';border-bottom:2px solid ' || v_color || ';padding-bottom:8px">'
        || public._html_escape(v_title) || '</h2>'
        || '<p>' || v_intro || '</p>'
        || COALESCE('<ul>' || v_items || '</ul>', '')
        || '<table style="width:100%;border-collapse:collapse;margin:16px 0">'
        || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Estado</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">'
        || CASE WHEN v_status = 'failing' THEN 'falla' ELSE 'bien' END || '</td></tr>'
        || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Filas</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">'
        || public._html_escape(v_now ->> 'rows') || '</td></tr>'
        || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Permisos de anon y authenticated</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right;font-family:monospace">'
        || public._html_escape(v_grants)
        || CASE WHEN v_grants_chg THEN '<br><span style="color:#666">antes: ' || public._html_escape(v_prev_grants) || '</span>' ELSE '' END
        || '</td></tr></table>'
        || v_extra
        || '<p style="color:#777;font-size:12px">r = leer, a = insertar, w = cambiar, d = borrar, D = vaciar. '
        || 'Estado ahora: <code>SELECT public.spatial_ref_sys_health_now();</code></p>'
        || '<p style="color:#777;font-size:12px">Vigilante de spatial_ref_sys (00728, TG-27). Llega un correo solo '
        || 'cuando cambia algo, y como mucho uno cada 15 minutos. No respondas.</p></body></html>';

      FOR v_rcpt IN
        SELECT btrim(x) FROM unnest(string_to_array(v_to_raw, ',')) AS t(x) WHERE position('@' IN x) > 0
      LOOP
        PERFORM public.cron_http_post('srid-health-alert',
          url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
          headers := v_headers,
          body    := jsonb_build_object('recipient_email', v_rcpt, 'subject', v_subject,
                                        'template', v_html, 'data', '{}'::jsonb));
        v_sent := v_sent + 1;
      END LOOP;

      INSERT INTO platform_config (key, value) VALUES
        ('srid_health_status',     to_jsonb(v_status)),
        ('srid_problems_status',   to_jsonb(COALESCE(v_problems, ''))),
        ('srid_grants_status',     to_jsonb(v_grants)),
        ('srid_health_alerted_at', to_jsonb(now()::text))
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    END IF;
  END IF;

  INSERT INTO platform_config (key, value) VALUES
    ('srid_health_detail', to_jsonb(v_detail)),
    ('srid_health_at',     to_jsonb(now()::text))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  RETURN jsonb_build_object('status', v_status, 'grants', v_grants, 'previous', v_prev,
                            'previous_grants', v_prev_grants, 'problems', v_now -> 'problems',
                            'emails_sent', v_sent, 'pending', v_pending, 'subject', v_subject);
END;
$function$;

COMMENT ON FUNCTION public.check_spatial_ref_sys() IS
  '00728: job check-spatial-ref-sys. Emails business_notification_email when spatial_ref_sys breaks, '
  'changes while broken, recovers, or when the permissions of anon/authenticated change (at most one every 15 min).';

REVOKE ALL ON FUNCTION public._spatial_ref_sys_grants()     FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.spatial_ref_sys_health_now()  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_spatial_ref_sys()       FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._spatial_ref_sys_grants()    TO service_role;
GRANT EXECUTE ON FUNCTION public.spatial_ref_sys_health_now() TO service_role;
GRANT EXECUTE ON FUNCTION public.check_spatial_ref_sys()      TO service_role;

-- Seed what the team "knows" today, so applying this sends nothing when the
-- table is as measured, and the first run emails if it is not (a row changed
-- since, or Supabase already revoked the writes). A second apply keeps the
-- state the watchdog has.
INSERT INTO public.platform_config (key, value) VALUES
  ('srid_health_status',   to_jsonb('ok'::text)),
  ('srid_problems_status', to_jsonb(''::text)),
  ('srid_grants_status',   to_jsonb('anon=rawdD authenticated=rawdD'::text)),
  ('srid_health_detail',   to_jsonb('sembrado por la migración 00728'::text)),
  ('srid_health_at',       to_jsonb(now()::text))
ON CONFLICT (key) DO NOTHING;

-- Minutes 3, 8, 13, ...: off the :00/:15/:30/:45 jobs and notify-dead-driver-alert (1-59/5).
-- Pure SQL: no cron_http_post for the job itself.
SELECT cron.unschedule('check-spatial-ref-sys') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-spatial-ref-sys');
SELECT cron.schedule('check-spatial-ref-sys', '3-58/5 * * * *', 'SELECT public.check_spatial_ref_sys();');

-- ── Self-checks ──────────────────────────────────────────────────────────────
DO $assert$
DECLARE
  v_fn  regprocedure;
  v_src text;
  v_r   jsonb;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public._spatial_ref_sys_grants()'::regprocedure,
                              'public.spatial_ref_sys_health_now()'::regprocedure,
                              'public.check_spatial_ref_sys()'::regprocedure] LOOP
    SELECT lower(prosrc) INTO v_src FROM pg_proc WHERE oid = v_fn;
    IF v_src ~ 'when[[:space:]]+others' THEN
      RAISE EXCEPTION '00728: % swallows its errors (WHEN OTHERS); the cron run must fail instead (00640)', v_fn;
    END IF;
    IF v_src ~ 'net"?[[:space:]]*[.][[:space:]]*"?http_post' THEN
      RAISE EXCEPTION '00728: % calls net.http_post directly; use cron_http_post', v_fn;
    END IF;
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00728: clients can execute %', v_fn;
    END IF;
  END LOOP;

  IF has_table_privilege('anon', 'public.spatial_ref_sys_baseline', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     OR has_table_privilege('authenticated', 'public.spatial_ref_sys_baseline', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     OR NOT has_table_privilege('service_role', 'public.spatial_ref_sys_baseline', 'SELECT')
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.spatial_ref_sys_baseline'::regclass)
     OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.spatial_ref_sys_baseline'::regclass) THEN
    RAISE EXCEPTION '00728: spatial_ref_sys_baseline is not a lock table readable only by service_role';
  END IF;

  IF (SELECT count(*) FROM cron.job
      WHERE jobname = 'check-spatial-ref-sys' AND schedule = '3-58/5 * * * *'
        AND command = 'SELECT public.check_spatial_ref_sys();') <> 1 THEN
    RAISE EXCEPTION '00728: the job check-spatial-ref-sys is not scheduled';
  END IF;

  v_r := public.spatial_ref_sys_health_now();
  IF v_r ->> 'grants' IS NULL OR v_r ->> 'status' NOT IN ('ok', 'failing') THEN
    RAISE EXCEPTION '00728: spatial_ref_sys_health_now() returned %', v_r;
  END IF;
END
$assert$;
