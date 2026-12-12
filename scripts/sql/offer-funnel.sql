-- Offer funnel (TG-34): what happened to each ride offer, by day (Havana), last 28 days, without
-- test accounts. Read-only; run it through the Supabase MCP (execute_sql).
--
-- An offer can leave a trace in validation_events, written by the driver app:
--   driver_ride_offer_received  it reached the app (realtime or poll), with the app state (PR 1)
--   driver_ride_offer_shown     the card was up with the app in front (PR 1)
--   driver_ride_rejected        "Rechazar". Since 00711 (TG-41) the app also calls reject_ride_offer, which
--                               leaves ride_offers.status = 'rejected'; builds before it only sent the event
--   driver_ride_offer_expired   the card ran out (expired_while_away = it ran out off screen)
-- ride_offers.status alone cannot tell a refusal from an offer nobody saw.
-- The 60 s window is offer_ttl_seconds on 2026-11-28.
WITH o AS (
  SELECT o.id, o.status, o.offered_at, o.ride_id, o.distance_m, dp.user_id AS driver_user_id,
         r.accepted_at, r.canceled_at
  FROM public.ride_offers o
  JOIN public.rides r ON r.id = o.ride_id
  JOIN public.users cu ON cu.id = r.customer_id
  JOIN public.driver_profiles dp ON dp.id = o.driver_profile_id
  JOIN public.users du ON du.id = dp.user_id
  WHERE o.offered_at > now() - interval '28 days'
    AND NOT coalesce(cu.is_test, false) AND NOT coalesce(du.is_test, false)
), ev AS (
  SELECT o.id,
    coalesce(bool_or(v.event_type = 'driver_ride_rejected'), false) AS rejected,
    coalesce(bool_or(v.event_type = 'driver_ride_offer_shown'
      OR (v.event_type = 'driver_ride_offer_expired' AND coalesce((v.properties->>'expired_while_away')::boolean, false) = false)), false) AS seen,
    coalesce(bool_or(v.event_type = 'driver_ride_offer_received'), false) AS received
  FROM o
  LEFT JOIN public.validation_events v ON v.ride_id = o.ride_id AND v.driver_id = o.driver_user_id
  GROUP BY o.id
)
SELECT (o.offered_at AT TIME ZONE 'America/Havana')::date AS day,
  CASE
    WHEN o.status = 'accepted' THEN '1 aceptada'
    WHEN ev.rejected OR o.status = 'rejected' THEN '2 rechazada en la app'
    WHEN ev.seen THEN '3 vista, sin respuesta'
    WHEN o.accepted_at < o.offered_at + interval '60 seconds'
      OR o.canceled_at < o.offered_at + interval '60 seconds' THEN '5 interrumpida (otro la tomó o el pasajero canceló)'
    WHEN ev.received THEN '4a llegó a la app, no se vio a tiempo'
    ELSE '4b sin rastro en la app'
  END AS outcome,
  count(*) AS offers,
  count(DISTINCT o.driver_user_id) AS drivers,
  round(percentile_cont(0.5) WITHIN GROUP (ORDER BY o.distance_m)) AS median_pickup_m
FROM o JOIN ev USING (id)
GROUP BY 1, 2
ORDER BY 1 DESC, 2;
