-- 00866: only a super admin changes the dollar rate by hand (TG-32, decided by Eduardo on 26/12/2026).
--
-- `upsert_exchange_rate` accepted any admin, while every other setting that moves money
-- (`platform_config`, fares, feature flags) is of the super admins since 00292. A rate changes at once
-- the fares of new rides and what a recharge credits, and that night the wallets backed in dollars.
--
-- The automatic source is not affected: `sync-exchange-rate` calls with the service key, without a
-- user, and keeps its own limits (the range and the biggest jump).
--
-- Patched in place, from the body read in production on 26/12/2026.
DO $patch$
DECLARE
  c_fn  CONSTANT regprocedure := 'public.upsert_exchange_rate(text,numeric,timestamp with time zone)'::regprocedure;
  c_old CONSTANT text := 'b3439bec317d45dd7e95f5b454fe9df3';
  c_new CONSTANT text := '42d678c9a0323e967981770431a1f11e';
  v_md5 text;
  v_def text;
BEGIN
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = c_fn;
  IF v_md5 = c_new THEN
    RAISE NOTICE '00866: already applied';
    RETURN;
  ELSIF v_md5 <> c_old THEN
    RAISE EXCEPTION '00866: upsert_exchange_rate is not the body this migration knows (md5 %)', v_md5;
  END IF;

  v_def := replace(pg_get_functiondef(c_fn), chr(13), '');
  v_def := replace(v_def, E'    v_is_admin := public.is_admin();\n',
    E'    v_is_admin := public.is_super_admin();  -- 00866: only a super admin sets it by hand\n');
  v_def := replace(v_def, E'      RAISE EXCEPTION ''not authorized to set exchange rate'';\n',
    E'      RAISE EXCEPTION USING  -- 00866\n        MESSAGE = ''Solo un superadministrador puede cambiar la tasa del dólar a mano.'',\n        DETAIL = ''exchange_rate_super_admin_only'';\n');
  EXECUTE v_def;
END
$patch$;

DO $check$
DECLARE
  c_fn CONSTANT regprocedure := 'public.upsert_exchange_rate(text,numeric,timestamp with time zone)'::regprocedure;
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = c_fn) <> '42d678c9a0323e967981770431a1f11e' THEN
    RAISE EXCEPTION '00866: the patched body is not the expected one';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = c_fn)
     OR has_function_privilege('anon', c_fn, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', c_fn, 'EXECUTE')
     OR NOT has_function_privilege('service_role', c_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00866: the permissions of upsert_exchange_rate changed';
  END IF;
END
$check$;
