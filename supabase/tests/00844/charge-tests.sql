-- Cora books a shipment, Fede takes it and delivers it with the function the app calls. The answer of the charge
-- and the ride say the same link, or both say that there is none. rehearsal.t() is the one of ../00845/helper.sql.
INSERT INTO public.business_quotes (id, corporate_account_id, requested_by, service_type, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
  distance_m, duration_s, route_source, surge_multiplier, fare_cup)
VALUES ('66666666-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-000000000003', 'moto_standard', 23.13, -82.38, 23.14, -82.36, 6400, 700, 'osrm', 1, 1185);
DO $tests$
DECLARE
  cora text := 'c0000000-0000-4000-8000-000000000003'; fede text := 'f0000000-0000-4000-8000-000000000006';
  car  text := 'f1000000-0000-4000-8000-000000000006'; s text := ' ;; ';
  way  text := 'AS ' || cora || s || 'SELECT public.book_business_delivery(''77777777-0000-4000-8000-000000000001'', ''66666666-0000-4000-8000-000000000001'', ''a1000000-0000-4000-8000-000000000001'', ''Calle 10'', ''Rosa'', ''55550000'', ''Caja'')' || s || 'AS ' || s ||
    format('UPDATE public.rides SET status = ''accepted'', accepted_at = now(), driver_id = %L RETURNING 1', car) || s || 'SELECT set_config(''rehearsal.was'', share_token, true) FROM public.rides' || s ||
    'UPDATE public.rides SET status = ''arrived_at_pickup'' RETURNING 1' || s || 'UPDATE public.rides SET status = ''in_progress'', pickup_at = now() RETURNING 1' || s ||
    'UPDATE public.delivery_details SET delivery_otp_validated_at = now(), delivery_photo_url = ''x'' RETURNING 1' || s;
  gone text := 'SELECT public._business_link_revoke(id) FROM public.rides' || s;
  done text := 'UPDATE public.rides SET status = ''arrived_at_destination'' RETURNING 1' || s || 'AS ' || fede || s ||
    format('SELECT set_config(''rehearsal.answer'', public.complete_ride_and_pay(id, %L, 9000, 900)::text, true) FROM public.rides', car) || s || 'AS ' || s;
  said text := 'SELECT r.status || '' '' || h.status || '' '' || COALESCE(current_setting(''rehearsal.answer'')::jsonb ->> ''share_token'' = current_setting(''rehearsal.was''), false)
    || '' '' || (r.share_token IS NOT DISTINCT FROM current_setting(''rehearsal.answer'')::jsonb ->> ''share_token'') || '' '' || COALESCE(r.share_token_expires_at::text, ''no end'')
    FROM public.rides r JOIN public.business_holds h ON h.ride_id = r.id';
BEGIN
  PERFORM rehearsal.t('K1 the charge answers with the link of the recipient, which lasts 48 hours', NULL, NULL,
    way || done || said, 'completed captured true true ' || (now() + interval '48 hours')::text);
  PERFORM rehearsal.t('K2 and with none when the shop revoked it: it does not come back', NULL, NULL,
    way || gone || done || said, 'completed captured false true no end');
  PERFORM rehearsal.t('K3 on a real shipment the recipient gets the two messages', NULL, NULL,
    way || 'SELECT count(*) || '' '' || count(*) FILTER (WHERE body->>''body'' LIKE ''TriciGo: Un negocio te%'') || '' '' || count(*) FILTER (WHERE body->>''body'' LIKE ''TriciGo: C%digo%'') FROM public.http_calls WHERE label = ''sms''', '2 1 1');
END
$tests$;
