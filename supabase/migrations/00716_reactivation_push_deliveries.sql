-- 00716 (TG-9 point 1): the "Conéctate" reminder for a delivery wakes only the
-- drivers who could take that package, and says it is a delivery.
--
-- notify_offline_drivers_for_searching_rides groups the searching rides by
-- service_type only. A delivery is stored with the chosen vehicle's slug plus
-- ride_mode = 'cargo' (its 'mensajeria' branch never matches a real ride), so:
--   - a moto delivery woke every offline moto driver, also the ones whose
--     vehicle does not accept cargo, or cannot take this package;
--   - with the text "Un pasajero está buscando moto".
-- dispatch_ride then offers that delivery only to a vehicle that accepts cargo
-- and fits the package (find_best_drivers, 00524), so most of those drivers
-- came online for nothing. Same kind of bug as the one 00512 fixed in dispatch.
--
-- Now:
--   - the rides are grouped by vehicle and by mode, with the rule dispatch uses
--     (ride_mode = 'cargo' OR service_type = 'mensajeria');
--   - a delivery group wakes only drivers whose active vehicle accepts cargo
--     and fits a searching delivery of that group: category, weight and
--     measures, checked like find_best_drivers (a limit the vehicle does not
--     declare cannot take a package that states it);
--   - a delivery with no delivery_details row yet wakes nobody: dispatch does
--     not offer it until the row exists (00512);
--   - delivery groups go first, so a driver who matches both a delivery and a
--     passenger ride in the same run gets the delivery reminder (the cooldown
--     lets one reminder through per driver);
--   - the text: "📦 Un envío está buscando moto" / "Conéctate en TriciGo para
--     tomar el envío.".
-- Passenger rides, the 00714 caps, the cooldown and every other filter are
-- unchanged.
--
-- Depends on 00714 (PR #1320): the patch is applied in place on the body 00714
-- leaves (md5-guarded), so it keeps the 00679, 00685 and 00714 lines. On any
-- other body it stops and changes nothing. A later redefinition of this
-- function has to keep the "-- 00716" lines.
-- Rehearsal: supabase/tests/00716/run.sh.

SET lock_timeout = '5s';

DO $patch$
DECLARE
  c_base CONSTANT text := '028212856e674508b0f386c9b836a1d6';  -- after 00714
  c_new  CONSTANT text := '169dbc8b959c8366565eca55a08ab6fc';
  v_md5  text;
  v_def  text;
  v_out  text;
  -- the four places the patch touches, exactly as the body after 00714 has them
  a_old text := $a$      END AS label
    FROM rides r$a$;
  a_new text := $a$      END AS label,
      -- 00716 (TG-9): a delivery, by the rule dispatch_ride uses.
      (r.ride_mode = 'cargo' OR r.service_type = 'mensajeria') AS is_cargo
    FROM rides r$a$;
  b_old text := $b$    GROUP BY 1
  LOOP$b$;
  b_new text := $b$    GROUP BY 1, 2
    ORDER BY 2 DESC, 1  -- 00716: delivery groups first
  LOOP$b$;
  c_old text := $c$        OR (v_group.label = 'mensajeria' AND v.accepts_cargo = true)
      )$c$;
  c_new_txt text := $c$        OR (v_group.label = 'mensajeria' AND v.accepts_cargo = true)
      )
      AND (NOT v_group.is_cargo OR v.accepts_cargo = true)  -- 00716$c$;
  d_old text := $d$               END) = v_group.label$d$;
  d_new text := $d$               END) = v_group.label
          -- 00716 (TG-9): a delivery reminder needs a searching delivery this
          -- vehicle can take, checked the way find_best_drivers checks it (00524),
          -- and a delivery with no delivery_details row is not offered yet (00512).
          AND (r2.ride_mode = 'cargo' OR r2.service_type = 'mensajeria') = v_group.is_cargo
          AND (NOT v_group.is_cargo OR EXISTS (
            SELECT 1 FROM delivery_details dd
            WHERE dd.ride_id = r2.id
              AND (dd.package_category IS NULL OR (
                    v.accepted_cargo_categories IS NOT NULL
                    AND array_length(v.accepted_cargo_categories, 1) > 0
                    AND dd.package_category = ANY(v.accepted_cargo_categories::text[])))
              AND (dd.estimated_weight_kg IS NULL
                   OR (v.max_cargo_weight_kg IS NOT NULL AND v.max_cargo_weight_kg >= dd.estimated_weight_kg))
              AND (dd.package_length_cm IS NULL
                   OR (v.max_cargo_length_cm IS NOT NULL AND v.max_cargo_length_cm >= dd.package_length_cm))
              AND (dd.package_width_cm IS NULL
                   OR (v.max_cargo_width_cm IS NOT NULL AND v.max_cargo_width_cm >= dd.package_width_cm))
              AND (dd.package_height_cm IS NULL
                   OR (v.max_cargo_height_cm IS NOT NULL AND v.max_cargo_height_cm >= dd.package_height_cm))))$d$;
  e_old text := $e$    IF v_group.label = 'mensajeria' THEN
      v_title := '📦 Hay una entrega esperando conductor';
      v_body  := 'Conéctate en TriciGo para tomar la entrega.';$e$;
  e_new text := $e$    IF v_group.is_cargo THEN  -- 00716
      v_title := '📦 Un envío está buscando '
                 || CASE WHEN v_group.label = 'mensajeria' THEN 'conductor' ELSE v_group.label END;
      v_body  := 'Conéctate en TriciGo para tomar el envío.';$e$;
  pair text[];
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.notify_offline_drivers_for_searching_rides()'::regprocedure;

  IF v_md5 = c_new THEN
    RAISE NOTICE '00716: notify_offline_drivers_for_searching_rides already patched';
  ELSIF v_md5 = c_base THEN
    v_def := pg_get_functiondef('public.notify_offline_drivers_for_searching_rides()'::regprocedure);
    v_out := v_def;
    FOREACH pair SLICE 1 IN ARRAY ARRAY[[a_old, a_new], [b_old, b_new], [c_old, c_new_txt], [d_old, d_new], [e_old, e_new]] LOOP
      -- A copy pasted from Windows carries CRLF: the live body has none.
      pair[1] := replace(pair[1], chr(13), '');
      pair[2] := replace(pair[2], chr(13), '');
      IF (length(v_out) - length(replace(v_out, pair[1], ''))) / length(pair[1]) <> 1 THEN
        RAISE EXCEPTION '00716: a patched segment is not exactly once in the body';
      END IF;
      v_out := replace(v_out, pair[1], pair[2]);
    END LOOP;
    EXECUTE v_out;
  ELSE
    RAISE EXCEPTION '00716: notify_offline_drivers_for_searching_rides has md5 %, not the body 00714 leaves (%): apply 00714 first, or re-read the body and redo the patch', v_md5, c_base;
  END IF;

  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.notify_offline_drivers_for_searching_rides()'::regprocedure;
  IF v_md5 <> c_new THEN
    RAISE EXCEPTION '00716: the patched body has md5 %, expected %', v_md5, c_new;
  END IF;
END
$patch$;

-- Self-check.
DO $check$
BEGIN
  IF (SELECT prosecdef FROM pg_proc
       WHERE oid = 'public.notify_offline_drivers_for_searching_rides()'::regprocedure) IS NOT TRUE THEN
    RAISE EXCEPTION '00716: notify_offline_drivers_for_searching_rides is no longer SECURITY DEFINER';
  END IF;
END
$check$;

RESET lock_timeout;
