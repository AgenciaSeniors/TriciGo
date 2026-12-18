-- 00788 (TG-128): the legal texts in the CMS say what the app does.
--
-- /terms and /privacy are read from public.cms_content (slug 'terms' and 'privacy'), not from the repo.
-- Eduardo approved the proposals of docs/superpowers/plans/2026-12-18-tg128-legal-text-proposals.md
-- on 2026-12-18. This migration applies the ones that live in those two rows, in Spanish and English:
--   terms   §2 coverage (13), §3 phone (4), §5 price (2 and 3), §6 and §17 punctuation (14),
--           §11 cancelling (1), and the date line.
--   privacy §4 location (7), §7 providers (5), §8 retention (6), and the date line.
-- Proposal 10 (Romanian law) and 11 (gifts) are already what production says: nothing to change.
-- Proposal 5 keeps PostHog "alojada en Estados Unidos": the apps use https://us.i.posthog.com.
--
-- Each change replaces one exact sentence read from production on 2026-12-18 (rows updated
-- 2026-05-30 and 2026-10-08, edited from the panel after 00275). A sentence must appear exactly once;
-- if it is gone and the new one is there, that change was already made and is skipped; anything else
-- stops the migration and changes nothing. Repeatable. Rehearsal: supabase/tests/00788.
SET LOCAL lock_timeout = '3s';

CREATE FUNCTION pg_temp.m00788_swap(p_slug text, p_col text, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  v_body  text;
  v_count integer;
BEGIN
  IF p_col NOT IN ('body_es', 'body_en') THEN
    RAISE EXCEPTION '00788: unknown column %', p_col;
  END IF;
  EXECUTE format('SELECT %I FROM public.cms_content WHERE slug = $1', p_col) INTO v_body USING p_slug;
  IF v_body IS NULL THEN
    RAISE EXCEPTION '00788: cms_content % has no %', p_slug, p_col;
  END IF;
  v_count := (length(v_body) - length(replace(v_body, p_old, ''))) / length(p_old);
  IF v_count = 1 THEN
    EXECUTE format('UPDATE public.cms_content SET %I = replace(%I, $1, $2), updated_at = now() WHERE slug = $3',
                   p_col, p_col)
      USING p_old, p_new, p_slug;
  ELSIF v_count = 0 AND position(p_new IN v_body) > 0 THEN
    RETURN;  -- already applied
  ELSE
    RAISE EXCEPTION '00788: % %: the sentence to replace appears % times: %', p_slug, p_col, v_count, left(p_old, 60);
  END IF;
END
$fn$;

-- ── terms, Spanish ─────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.m00788_swap('terms', 'body_es',
  $t$Última actualización: 30 de mayo de 2026$t$,
  $t$Última actualización: 18 de diciembre de 2026$t$);
SELECT pg_temp.m00788_swap('terms', 'body_es',
  $t$conductores independientes de triciclos, motos y autos en Cuba. TriciGo no es una empresa de transporte;$t$,
  $t$conductores independientes de triciclos, motos y autos en Cuba. Dónde hay servicio en cada momento depende de los conductores activos; la app te lo indica. TriciGo no es una empresa de transporte;$t$);
SELECT pg_temp.m00788_swap('terms', 'body_es',
  $t$Para usar TriciGo debes tener al menos 18 años de edad, poseer un número de teléfono móvil válido en Cuba, y proporcionar información veraz al registrarte. Los conductores deben cumplir requisitos adicionales de documentación y verificación.$t$,
  $t$Para usar TriciGo debes tener al menos 18 años, un número de teléfono móvil en el que recibas SMS y dar información verdadera al registrarte. Si eres conductor, además tienes que pasar la verificación de tus documentos y de tu vehículo.$t$);
SELECT pg_temp.m00788_swap('terms', 'body_es',
  $t$Al solicitar un viaje, recibirás una estimación de tarifa que puede variar según la distancia real, el tiempo y las condiciones de demanda (tarifa dinámica). La tarifa final es la acordada entre pasajero y conductor. TriciGo cobra una comisión de servicio sobre cada viaje completado.$t$,
  $t$Antes de confirmar ves el precio del viaje. Depende de la distancia, el tiempo estimado, el tipo de vehículo y la hora del día. Con mal tiempo (lluvia fuerte, tormenta o frío extremo) puede llevar un recargo, y la app te lo muestra antes de pedir. Algunos lugares pueden tener una tarifa mínima; si es así, la app te la muestra antes de pedir. El precio que ves al pedir es el que pagas: solo se suman la espera, si el conductor espera más de los minutos gratis, y las paradas que agregues durante el viaje. TriciGo cobra una comisión al conductor por cada viaje completado.$t$);
SELECT pg_temp.m00788_swap('terms', 'body_es',
  $t$servicios de transporte de TriciGo — ver la sección «Naturaleza de los créditos TriciCoin».$t$,
  $t$servicios de transporte de TriciGo (consulta la sección «Naturaleza de los créditos TriciCoin»).$t$);
SELECT pg_temp.m00788_swap('terms', 'body_es',
  $t$Puedes cancelar un viaje antes de que el conductor llegue al punto de recogida. Cancelaciones frecuentes o tardías pueden resultar en restricciones temporales de tu cuenta. Los conductores también pueden cancelar viajes bajo circunstancias justificadas.$t$,
  $t$Puedes cancelar un viaje en cualquier momento antes de que termine, y cancelar nunca tiene costo en dinero. Si cancelas después de los primeros 2 minutos con un conductor asignado, tu calificación puede bajar: la primera cancelación así en 24 horas no cuenta. Antes de confirmar, la app te muestra cómo queda tu calificación. Si eres conductor y cancelas un viaje aceptado sin un motivo justificado, puedes dejar de recibir ofertas por un tiempo.$t$);
SELECT pg_temp.m00788_swap('terms', 'body_es',
  $t$MACH DIGITAL TECH S.R.L. —incluidos la plataforma, los créditos TriciCoin y estos Términos— se rige$t$,
  $t$MACH DIGITAL TECH S.R.L., incluidos la plataforma, los créditos TriciCoin y estos Términos, se rige$t$);

-- ── terms, English ─────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.m00788_swap('terms', 'body_en',
  $t$Last updated: May 30, 2026$t$,
  $t$Last updated: December 18, 2026$t$);
SELECT pg_temp.m00788_swap('terms', 'body_en',
  $t$drivers of triciclos, motorcycles, and cars in Cuba. TriciGo is not a transportation company;$t$,
  $t$drivers of triciclos, motorcycles, and cars in Cuba. Where there is service at any moment depends on the active drivers; the app shows you. TriciGo is not a transportation company;$t$);
SELECT pg_temp.m00788_swap('terms', 'body_en',
  $t$To use TriciGo you must be at least 18 years old, have a valid mobile phone number in Cuba, and provide accurate information when registering. Drivers must meet additional documentation and verification requirements.$t$,
  $t$To use TriciGo you must be at least 18 years old, have a mobile phone number where you receive SMS, and provide accurate information when registering. Drivers must also pass the verification of their documents and their vehicle.$t$);
SELECT pg_temp.m00788_swap('terms', 'body_en',
  $t$When requesting a ride, you will receive a fare estimate that may vary based on actual distance, time, and demand conditions (surge pricing). The final fare is agreed upon between passenger and driver. TriciGo charges a service commission on each completed ride.$t$,
  $t$Before you confirm, you see the price of the ride. It depends on the distance, the estimated time, the vehicle type and the time of day. In bad weather (heavy rain, storm or extreme cold) it may include a surcharge, which the app shows you before you request. Some places may have a minimum fare; if so, the app shows it to you before you request. The price you see when you request is the price you pay: only waiting time, if the driver waits beyond the free minutes, and stops you add during the ride are added. TriciGo charges the driver a commission on each completed ride.$t$);
SELECT pg_temp.m00788_swap('terms', 'body_en',
  $t$transportation services — see the section «Nature of TriciCoin Credits».$t$,
  $t$transportation services (see the section «Nature of TriciCoin Credits»).$t$);
SELECT pg_temp.m00788_swap('terms', 'body_en',
  $t$You may cancel a ride before the driver arrives at the pickup point. Frequent or late cancellations may result in temporary restrictions on your account. Drivers may also cancel rides under justified circumstances.$t$,
  $t$You may cancel a ride at any time before it ends, and cancelling never costs money. If you cancel more than 2 minutes after a driver was assigned, your rating may go down; the first such cancellation in 24 hours does not count. Before you confirm, the app shows you what your rating will be. If you are a driver and cancel an accepted ride without a justified reason, you may stop receiving offers for a while.$t$);
SELECT pg_temp.m00788_swap('terms', 'body_en',
  $t$MACH DIGITAL TECH S.R.L. —including the platform, TriciCoin credits, and these Terms— is governed$t$,
  $t$MACH DIGITAL TECH S.R.L., including the platform, TriciCoin credits, and these Terms, is governed$t$);

-- ── privacy, Spanish ───────────────────────────────────────────────────────────────────────────
SELECT pg_temp.m00788_swap('privacy', 'body_es',
  $t$Última actualización: 30 de mayo de 2026$t$,
  $t$Última actualización: 18 de diciembre de 2026$t$);
SELECT pg_temp.m00788_swap('privacy', 'body_es',
  $t$- Ubicación en tiempo real (pasajeros: durante el uso activo de la app; conductores: también en segundo plano únicamente mientras tienen un viaje activo, para que el pasajero los vea llegar en el mapa)$t$,
  $t$- Ubicación: como pasajero, mientras usas la app y durante tus viajes; como conductor, mientras estás en línea, también con la app en segundo plano. Guardamos el recorrido de cada viaje. Si compartes un viaje, tus contactos de confianza lo siguen en vivo solo mientras dura; cuando termina, el enlace ya no muestra el mapa ni el recorrido. En un envío entregado, quien tiene el enlace puede ver la foto de la entrega hasta 48 horas después.$t$);
SELECT pg_temp.m00788_swap('privacy', 'body_es',
  $t$Supabase (backend y base de datos), NETOPIA Payments (procesamiento de pagos con tarjeta), Mapbox (servicios de mapas), Sentry (registro de errores y diagnóstico), Google Firebase Cloud Messaging (notificaciones push) y PostHog (analítica de producto, alojada en Estados Unidos).$t$,
  $t$Supabase (servidores y base de datos), NETOPIA Payments (pagos con tarjeta), Mapbox y Google (mapas y búsqueda de direcciones), D7 y Digits Cloud (envío de SMS), Resend (correo electrónico), Expo, Google Firebase Cloud Messaging y Apple (notificaciones push), Sentry (registro de errores y diagnóstico) y PostHog (analítica de producto, alojada en Estados Unidos).$t$);
SELECT pg_temp.m00788_swap('privacy', 'body_es',
  $t$Conservamos tu información personal mientras mantengas tu cuenta activa. Puedes solicitar la eliminación de tu cuenta y datos asociados en cualquier momento contactándonos. El historial de viajes se conserva por un período mínimo de 1 año por requisitos legales y de seguridad.$t$,
  $t$Guardamos tus datos mientras tu cuenta esté activa. Puedes eliminar tu cuenta desde la app cuando quieras: tus viajes quedan sin tu nombre y borramos los documentos que subiste; si alguno quedara guardado por un error, escríbenos y lo borramos. A los 2 años, tus viajes salen de tu historial y les quitamos las direcciones y las notas; los registros de pagos y de la billetera los guardamos en nuestra contabilidad.$t$);

-- ── privacy, English ───────────────────────────────────────────────────────────────────────────
SELECT pg_temp.m00788_swap('privacy', 'body_en',
  $t$Last updated: May 30, 2026$t$,
  $t$Last updated: December 18, 2026$t$);
SELECT pg_temp.m00788_swap('privacy', 'body_en',
  $t$- Real-time location (passengers: during active app use; drivers: also in the background, only while they have an active trip, so the passenger can watch them approach on the map)$t$,
  $t$- Location: as a passenger, while you use the app and during your rides; as a driver, while you are online, also with the app in the background. We store the route of each ride. If you share a ride, your trusted contacts follow it live only while it lasts; once it ends, the link no longer shows the map or the route. For a delivered package, whoever has the link can see the delivery photo for up to 48 hours.$t$);
SELECT pg_temp.m00788_swap('privacy', 'body_en',
  $t$Supabase (backend and database), NETOPIA Payments (card payment processing), Mapbox (mapping services), Sentry (error logging and diagnostics), Google Firebase Cloud Messaging (push notifications), and PostHog (product analytics, hosted in the United States).$t$,
  $t$Supabase (servers and database), NETOPIA Payments (card payments), Mapbox and Google (maps and address search), D7 and Digits Cloud (SMS delivery), Resend (email), Expo, Google Firebase Cloud Messaging and Apple (push notifications), Sentry (error logging and diagnostics), and PostHog (product analytics, hosted in the United States).$t$);
SELECT pg_temp.m00788_swap('privacy', 'body_en',
  $t$We retain your personal information as long as your account remains active. You may request deletion of your account and associated data at any time by contacting us. Ride history is retained for a minimum of 1 year for legal and safety requirements.$t$,
  $t$We keep your data while your account is active. You can delete your account from the app whenever you want: your rides stay without your name and we delete the documents you uploaded; if one stays stored because of an error, write to us and we will delete it. After 2 years, your rides leave your history and we remove their addresses and notes; we keep the records of payments and of the wallet in our accounting.$t$);

-- ── checks ─────────────────────────────────────────────────────────────────────────────────────
DO $check$
DECLARE
  v_row record;
BEGIN
  FOR v_row IN SELECT slug, body_es, body_en FROM public.cms_content WHERE slug IN ('terms', 'privacy') LOOP
    IF position('—' IN v_row.body_es) > 0 OR position('—' IN v_row.body_en) > 0 THEN
      RAISE EXCEPTION '00788 check: % still has an em dash', v_row.slug;
    END IF;
    IF position('30 de mayo de 2026' IN v_row.body_es) > 0 OR position('May 30, 2026' IN v_row.body_en) > 0 THEN
      RAISE EXCEPTION '00788 check: % still has the old date', v_row.slug;
    END IF;
  END LOOP;
  IF (SELECT position('tarifa dinámica' IN body_es) + position('válido en Cuba' IN body_es)
        + position('acordada entre pasajero y conductor' IN body_es)
      FROM public.cms_content WHERE slug = 'terms') > 0 THEN
    RAISE EXCEPTION '00788 check: terms still has an old rule';
  END IF;
  IF (SELECT position('mínimo de 1 año' IN body_es) + position('únicamente mientras tienen un viaje activo' IN body_es)
      FROM public.cms_content WHERE slug = 'privacy') > 0 THEN
    RAISE EXCEPTION '00788 check: privacy still has an old rule';
  END IF;
  -- Cross-review of PR #1640: delete-account removes the documents best effort, and
  -- anonymize_old_rides unlinks the rides (00792) without anonymizing every column.
  IF (SELECT position('se borran tus documentos' IN body_es) + position('se anonimizan' IN body_es)
        + position('your documents are deleted' IN body_en) + position('are anonymized after' IN body_en)
        -- Round 2: payment_intent_id and the wallet ledger keep an old ride traceable to the payer.
        + position('dejan de estar asociados a tu cuenta' IN body_es)
        + position('no longer linked to your account' IN body_en)
      FROM public.cms_content WHERE slug = 'privacy') > 0 THEN
    RAISE EXCEPTION '00788 check: privacy still promises more than delete-account and anonymize_old_rides do';
  END IF;
END
$check$;
