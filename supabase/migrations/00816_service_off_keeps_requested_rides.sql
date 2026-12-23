-- ============================================================
-- 00816: turning a service type off stops new requests, not the rides already requested
-- ============================================================
--
-- WHY
--   service_type_configs.is_active = false (panel, Ajustes -> Tipos de servicio) has to mean "nobody
--   can request this service". The server did the opposite:
--     * complete_ride_and_pay raised 'No active service config for type': a driver with the
--       passenger on board could not finish or charge until the service was on again.
--     * accept_ride_v2 and admin_assign_ride_to_driver answered service_config_missing for a ride
--       that was already searching.
--     * _waypoint_pricing found no per-km rate, so a stop added, removed or just marked as reached
--       by the driver priced every stop of the ride at 0.
--     * _write_ride_estimate_snapshot wrote no price contract for a ride inserted while the service
--       was being turned off, and complete_ride_and_pay then charges by the GPS trail.
--     * And nothing refused a NEW request: only the apps' quote reads is_active.
--
-- WHAT
--   1. trg_rides_service_type_active (BEFORE INSERT on rides): a new ride of a service that is off is
--      refused for everybody (apps, booking functions, recurring cron, SQL). DETAIL
--      service_type_inactive, and a sentence for the rider in MESSAGE. BEFORE triggers fire in name
--      order, and this one goes after trg_enforce_one_active_ride_per_customer (a rider who taps
--      again after a lost answer is sent to the ride he has) and rides_moto_deportiva_guard.
--   2. The five functions above read the row of the service whatever is_active says. The row is
--      always there: rides.service_type references service_type_configs(slug) ON DELETE RESTRICT.
--
--   Left as they are, on purpose: _ride_service_change_error (support moves a ride TO a type: a new
--   choice, so the type has to be on), preview_stops_surcharge (a quote, before the ride exists),
--   tg_rides_validate_estimated_fare (only on INSERT) and _wait_charge_for (it never read the is_active of the service).
--
-- MONEY: with the service on, the five functions give the same result as before. With it off, a ride
--   is charged its estimate snapshot, as always.
--
-- Patched from the live bodies (pg_get_functiondef), each behind its md5: a body that changed since
-- this was written makes the migration refuse, whole. The patched texts are one line each, so a copy
-- pasted with carriage returns patches the same bytes. A later migration that redefines one of the
-- five has to start from these bodies and keep the lines marked 00816.
--
-- IDEMPOTENT. LOCKS: rides, for the trigger (SHARE ROW EXCLUSIVE); gives way after 500 ms: run it again.
-- ROLLBACK: DROP TRIGGER trg_rides_service_type_active ON public.rides, and patch the five lines back.
-- Rehearsal: supabase/tests/00816/run.sh
-- ============================================================

SET lock_timeout = '500ms';

-- ── 1. A new request for a service that is off is refused ───
CREATE OR REPLACE FUNCTION public.tg_rides_service_type_active()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  -- 00816: only the insert. A ride already requested goes on when its service is turned off.
  IF EXISTS (SELECT 1 FROM public.service_type_configs s
             WHERE s.slug = NEW.service_type AND NOT s.is_active) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'Este servicio no está disponible en este momento. Elige otro.',
      DETAIL  = 'service_type_inactive';
  END IF;
  RETURN NEW;
END
$function$;

REVOKE ALL ON FUNCTION public.tg_rides_service_type_active() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tg_rides_service_type_active() TO service_role;

-- A copy pasted from Windows into the SQL Editor leaves carriage returns in the body.
DO $crlf$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_functiondef('public.tg_rides_service_type_active()'::regprocedure) INTO v_def;
  IF position(chr(13) IN v_def) > 0 THEN
    EXECUTE replace(v_def, chr(13), '');
  END IF;
END
$crlf$;

CREATE OR REPLACE TRIGGER trg_rides_service_type_active
  BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_service_type_active();

-- ── 2. A ride already requested reads its service, on or off ─
CREATE OR REPLACE FUNCTION pg_temp.m00816_patch(p_fn regprocedure, p_old_md5 text, p_new_md5 text,
                                               p_old text, p_new text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_md5 text;
  v_def text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 = p_new_md5 THEN
    RETURN;
  END IF;
  IF v_md5 IS DISTINCT FROM p_old_md5 THEN
    RAISE EXCEPTION '00816: % has an unknown body (md5 %)', p_fn, v_md5;
  END IF;
  v_def := pg_get_functiondef(p_fn);
  IF (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old) <> 1 THEN
    RAISE EXCEPTION '00816: % does not have the patched text exactly once', p_fn;
  END IF;
  EXECUTE replace(v_def, p_old, p_new);
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 IS DISTINCT FROM p_new_md5 THEN
    RAISE EXCEPTION '00816: % came out with md5 %, expected %', p_fn, v_md5, p_new_md5;
  END IF;
END
$function$;

DO $patch$
BEGIN
  PERFORM pg_temp.m00816_patch('public.complete_ride_and_pay(uuid,uuid,integer,integer)',
    '3a76958e01d3e525521733bebdd79a2c', '736567cea6543c375a00249976c164c6',
    '  SELECT * INTO v_svc FROM service_type_configs WHERE slug = v_ride.service_type AND is_active = true;',
    '  SELECT * INTO v_svc FROM service_type_configs WHERE slug = v_ride.service_type;  -- 00816: off or not');
  PERFORM pg_temp.m00816_patch('public.accept_ride_v2(uuid,uuid)',
    'e40e452424b7a8d8118bda121256c169', 'fab412ede27ebb45ffd501b9e23da164',
    '  WHERE slug = v_ride.service_type AND is_active = true;',
    '  WHERE slug = v_ride.service_type;  -- 00816: off or not');
  PERFORM pg_temp.m00816_patch('public.admin_assign_ride_to_driver(uuid,uuid,text)',
    '71499ed45801a9d1fa7f3140ef9b4691', '76058720386155402c9f2786ad449202',
    '  IF NOT EXISTS (SELECT 1 FROM public.service_type_configs WHERE slug = v_ride.service_type AND is_active) THEN',
    '  IF NOT EXISTS (SELECT 1 FROM public.service_type_configs WHERE slug = v_ride.service_type) THEN  -- 00816: off or not');
  PERFORM pg_temp.m00816_patch('public._waypoint_pricing(uuid,double precision,double precision)',
    '4f31a24cb67d82b2e8dd240eb45f5501', 'eea411ce6aeacbdcae95285270166fba',
    '       WHERE slug = v_ride.service_type AND is_active = true LIMIT 1)',
    '       WHERE slug = v_ride.service_type LIMIT 1)  -- 00816: off or not');
  PERFORM pg_temp.m00816_patch('public._write_ride_estimate_snapshot(public.rides,boolean)',
    '905f31df5ec0eaab9024d9dda088d407', 'd5eb8d429faa46ab620fbfc082116a9a',
    '  WHERE slug = p_ride.service_type AND is_active = true',
    '  WHERE slug = p_ride.service_type  -- 00816: off or not');
END
$patch$;

-- ── Checks: abort the whole migration if anything did not land ──
DO $check$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(e.fn || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('public.complete_ride_and_pay(uuid,uuid,integer,integer)',             '736567cea6543c375a00249976c164c6'),
    ('public.accept_ride_v2(uuid,uuid)',                                    'fab412ede27ebb45ffd501b9e23da164'),
    ('public.admin_assign_ride_to_driver(uuid,uuid,text)',                  '76058720386155402c9f2786ad449202'),
    ('public._waypoint_pricing(uuid,double precision,double precision)',    'eea411ce6aeacbdcae95285270166fba'),
    ('public._write_ride_estimate_snapshot(public.rides,boolean)',          'd5eb8d429faa46ab620fbfc082116a9a'),
    ('public.tg_rides_service_type_active()',                               'e912d6c3a5f553fa4a518a5822e4362a')
  ) AS e(fn, want)
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.fn)
  WHERE md5(p.prosrc) IS DISTINCT FROM e.want OR NOT p.prosecdef;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00816 check: unexpected function body: %', v_bad;
  END IF;

  -- The premise of the patch: a ride always has the row of its service.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.rides'::regclass AND contype = 'f' AND convalidated
                   AND confrelid = 'public.service_type_configs'::regclass
                   AND conkey = ARRAY[(SELECT attnum FROM pg_attribute
                                       WHERE attrelid = 'public.rides'::regclass AND attname = 'service_type')]) THEN
    RAISE EXCEPTION '00816 check: rides.service_type no longer references service_type_configs';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                 WHERE tgrelid = 'public.rides'::regclass AND tgname = 'trg_rides_service_type_active'
                   AND tgenabled = 'O' AND tgtype = 7  -- BEFORE INSERT FOR EACH ROW, nothing else
                   AND tgfoid = 'public.tg_rides_service_type_active()'::regprocedure) THEN
    RAISE EXCEPTION '00816 check: the trigger is not as expected';
  END IF;

  IF has_function_privilege('anon', 'public.tg_rides_service_type_active()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.tg_rides_service_type_active()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.complete_ride_and_pay(uuid,uuid,integer,integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.accept_ride_v2(uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_assign_ride_to_driver(uuid,uuid,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._waypoint_pricing(uuid,double precision,double precision)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._write_ride_estimate_snapshot(public.rides,boolean)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.complete_ride_and_pay(uuid,uuid,integer,integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.accept_ride_v2(uuid,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_assign_ride_to_driver(uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00816 check: wrong grants';
  END IF;
END
$check$;

RESET lock_timeout;
