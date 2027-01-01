-- 00874 (TG-90): the terms say that the price of a scheduled ride is an estimate.
--
-- /terms said "El precio que ves al pedir es el que pagas". Since 00868 a ride for later is priced again when
-- its search opens, so that is no longer true for it. Eduardo approved the sentence on 2027-01-01. Apply it
-- after 00868. Right after it, publish the function generate-driver-contract: its contract takes the Spanish
-- annex from cms_content and carries the Romanian one inside, and both have to say the same. Same method as 00788: each change replaces one exact sentence of cms_content that must appear
-- once; if it is gone and the new one is there, it was already made and is skipped; anything else stops the
-- migration and changes nothing. Repeatable. Rehearsal: supabase/tests/00874.
SET LOCAL lock_timeout = '3s';

CREATE FUNCTION pg_temp.m00874_swap(p_col text, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  v_body  text;
  v_count integer;
BEGIN
  IF p_col NOT IN ('body_es', 'body_en') THEN
    RAISE EXCEPTION '00874: unknown column %', p_col;
  END IF;
  EXECUTE format('SELECT %I FROM public.cms_content WHERE slug = ''terms'' FOR UPDATE', p_col) INTO v_body;
  IF v_body IS NULL THEN
    RAISE EXCEPTION '00874: cms_content terms has no %', p_col;
  END IF;
  v_count := (length(v_body) - length(replace(v_body, p_old, ''))) / length(p_old);
  IF v_count = 1 THEN
    EXECUTE format('UPDATE public.cms_content SET %I = replace(%I, $1, $2), updated_at = now() WHERE slug = ''terms''', p_col, p_col)
      USING p_old, p_new;
  ELSIF v_count = 0 AND position(p_new IN v_body) > 0 THEN
    RETURN;  -- already applied
  ELSE
    RAISE EXCEPTION '00874: terms %: the sentence to replace appears % times: %', p_col, v_count, left(p_old, 60);
  END IF;
END
$fn$;

SELECT pg_temp.m00874_swap('body_es',
  $t$Última actualización: 18 de diciembre de 2026$t$,
  $t$Última actualización: 1 de enero de 2027$t$);
SELECT pg_temp.m00874_swap('body_es',
  $t$Antes de confirmar ves el precio del viaje. Depende de la distancia, el tiempo estimado, el tipo de vehículo y la hora del día. Con mal tiempo (lluvia fuerte, tormenta o frío extremo) puede llevar un recargo, y la app te lo muestra antes de pedir. Algunos lugares pueden tener una tarifa mínima; si es así, la app te la muestra antes de pedir. El precio que ves al pedir es el que pagas: solo se suman la espera, si el conductor espera más de los minutos gratis, y las paradas que agregues durante el viaje. TriciGo cobra una comisión al conductor por cada viaje completado.$t$,
  $t$Antes de confirmar ves el precio del viaje. Depende de la distancia, el tiempo estimado, el tipo de vehículo y la hora del día. Con mal tiempo (lluvia fuerte, tormenta o frío extremo) puede llevar un recargo, y la app te lo muestra antes de pedir. Algunos lugares pueden tener una tarifa mínima; si es así, la app te la muestra antes de pedir. El precio que ves al pedir es el que pagas: solo se suman la espera, si el conductor espera más de los minutos gratis, y las paradas que agregues durante el viaje. En un viaje programado, el precio que ves es un estimado con el pronóstico del tiempo: lo calculamos de nuevo cuando empezamos a buscar conductor y, si sube un 10 % o más, te avisamos y puedes cancelar gratis hasta que empiece el viaje. TriciGo cobra una comisión al conductor por cada viaje completado.$t$);
SELECT pg_temp.m00874_swap('body_en',
  $t$Last updated: December 18, 2026$t$,
  $t$Last updated: January 1, 2027$t$);
SELECT pg_temp.m00874_swap('body_en',
  $t$Before you confirm, you see the price of the ride. It depends on the distance, the estimated time, the vehicle type and the time of day. In bad weather (heavy rain, storm or extreme cold) it may include a surcharge, which the app shows you before you request. Some places may have a minimum fare; if so, the app shows it to you before you request. The price you see when you request is the price you pay: only waiting time, if the driver waits beyond the free minutes, and stops you add during the ride are added. TriciGo charges the driver a commission on each completed ride.$t$,
  $t$Before you confirm, you see the price of the ride. It depends on the distance, the estimated time, the vehicle type and the time of day. In bad weather (heavy rain, storm or extreme cold) it may include a surcharge, which the app shows you before you request. Some places may have a minimum fare; if so, the app shows it to you before you request. The price you see when you request is the price you pay: only waiting time, if the driver waits beyond the free minutes, and stops you add during the ride are added. For a scheduled ride, the price you see is an estimate based on the weather forecast: we calculate it again when we start looking for a driver and, if it goes up by 10% or more, we tell you and you can cancel for free until the ride starts. TriciGo charges the driver a commission on each completed ride.$t$);

DROP FUNCTION pg_temp.m00874_swap(text, text, text);
