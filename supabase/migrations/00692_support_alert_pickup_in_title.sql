-- 00692: the support alert names the pickup in its title.
--
-- Support asked for it on 2026-11-20. When a rider taps "Pide ayuda" or waits with no driver,
-- the push to support said "Pasajero pide ayuda · Moto · F1A2B3C4" and put the addresses in the
-- second line. A collapsed Android notification shows only the title, so support had to open the
-- app and compare ride codes to know whether the alert was for the ride they were already
-- handling. Now the title says where the rider is, and the body keeps the vehicle, the code
-- (the one the rider writes on WhatsApp), the wait and the destination:
--
--   title  Pide ayuda · Calle 23 e/ L y M, Vedado
--   body   Moto · F1A2B3C4 · Espera 3 min · Destino: Hotel Nacional de Cuba
--
-- Every sender of the support push reads this function (_support_alert, _support_pickup_for,
-- _support_handoff_rides_of, support_handoff_tick) and only prepends "Te toca · " or
-- "Te pasamos un viaje · ", so all of them change the same way. The pickup is cut to 50
-- characters: Android cuts a long title anyway, and the full address is in the panel.
--
-- Refuses to replace a body it does not know (the one from 00683, or its own).

DO $guard$
DECLARE
  v_md5 text;
BEGIN
  SELECT md5(prosrc) INTO v_md5
  FROM pg_proc
  WHERE oid = 'public._support_alert_text(uuid,text)'::regprocedure;
  IF v_md5 NOT IN ('9ed7dc5fc6d2e26f76e94c0a5fd2a3f1', 'ac6b21fefbdce73a32ce41d25dd775ec') THEN
    RAISE EXCEPTION '00692: _support_alert_text has a body this migration does not know (md5 %)', v_md5;
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public._support_alert_text(p_ride_id uuid, p_kind text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT jsonb_build_object(
    'title', CASE WHEN p_kind = 'help' THEN 'Pide ayuda · ' ELSE 'Sin conductor · ' END
             || CASE WHEN length(a.pickup) > 50 THEN left(a.pickup, 49) || '…' ELSE a.pickup END,
    'body', public._ride_type_label(r.service_type, r.ride_mode) || ' · ' || public._ride_short_code(r.id)
            || ' · Espera ' || GREATEST(0, floor(extract(epoch FROM now() - GREATEST(r.created_at, r.scheduled_at)) / 60))::int
            || ' min · Destino: ' || left(COALESCE(NULLIF(btrim(r.dropoff_address), ''), '—'), 60))
  FROM public.rides r
  CROSS JOIN LATERAL (
    SELECT COALESCE(NULLIF(btrim(r.pickup_address), ''), 'recogida sin dirección') AS pickup
  ) a
  WHERE r.id = p_ride_id;
$function$;

DO $check$
DECLARE
  v_md5 text;
  v_acl text;
BEGIN
  SELECT md5(prosrc), proacl::text INTO v_md5, v_acl
  FROM pg_proc
  WHERE oid = 'public._support_alert_text(uuid,text)'::regprocedure;
  IF v_md5 <> 'ac6b21fefbdce73a32ce41d25dd775ec' THEN
    RAISE EXCEPTION '00692: the new _support_alert_text body did not land as written (md5 %)', v_md5;
  END IF;
  IF has_function_privilege('anon', 'public._support_alert_text(uuid,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._support_alert_text(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00692: _support_alert_text is executable by a client (acl %)', v_acl;
  END IF;
END
$check$;
