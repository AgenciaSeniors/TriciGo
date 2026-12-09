# A delivery and its package details in one request (TG-117)

## Problem

`rideService.createRide` created a delivery (`rides.ride_mode = 'cargo'`) with two requests: the
`rides` insert, then the `delivery_details` insert. `dispatch_ride` does not offer a delivery until
its `delivery_details` row exists (00512, `awaiting_delivery_details`), and
`trg_dispatch_on_delivery_details` dispatches it when the row lands. When the answer to the first
request was lost (bad network, the app closed), the second request was never sent: the delivery
stayed `searching` with no offer. The rider's app keeps a searching ride alive
(`touch_searching_ride`), and the one-active-ride trigger stops the rider from booking anything
else.

Measured on prod on 2026-12-08 (read only): 18 deliveries ever, all 18 with their details; 0.96 to
7.28 s between the two writes. It has not happened yet; the window is real.

## Fix

- Migration `00733_create_ride_with_delivery.sql`: `create_ride_with_delivery(p_ride jsonb,
  p_delivery jsonb) RETURNS rides`, SECURITY INVOKER, `search_path = public, extensions` (what
  PostgREST gives a request). It inserts the ride and its details in the caller's one transaction.
  Columns are the keys the client sent, checked against `pg_attribute`, quoted with `%I`; values go
  through `jsonb_populate_record` (how PostgREST builds a row). So the client writes exactly what a
  plain insert could, with the same RLS, grants and triggers. `delivery_details.ride_id` is always
  the new ride. A details failure is raised again with DETAIL `delivery_details_invalid` and a
  sentence for the rider; the ride is rolled back with it. The function re-reads the ride at the
  end (the details insert dispatched it). Checks: INVOKER, the search_path, no EXECUTE for anon or
  PUBLIC, `trg_dispatch_on_delivery_details` present and enabled.
- `createRide`: a cargo ride with `delivery_details` calls the function. If it is not deployed
  (`PGRST202`), the old two requests run, with the same cancel-on-failure; their errors are now
  `AppError` `DELIVERY_DETAILS_FAILED` / `DELIVERY_DETAILS_ORPHANED`.
- `deliveryDetailsRow` (delivery.service): one shape for the row, used by both paths.
- App (`useRide`) and web (`/book`): pass `delivery_details` inside `createRide` instead of a
  second `createDeliveryDetails`; the catch shows the delivery message by error code. A 0 or NaN
  weight or measure is sent as no value (`createRideSchema` would refuse the booking).

## Not in scope

- Stops (`ride_waypoints`) are still a second request after the ride; a lost answer can lose a
  passenger's stops. Separate item if wanted.
- Deliveries left without details by builds older than this change: none in prod. No server
  backstop (auto-cancel) is added.

## Validation

- `PGBIN=<pg17 bin> PGPORT=<port> supabase/tests/00733/run.sh none` fails (18 FAIL);
  `run.sh supabase/migrations/00733_create_ride_with_delivery.sql` passes 25/25 (applied twice,
  negative tests of the trigger check, CRLF copy). Four mutations (DEFINER, client ride_id kept,
  error swallowed, no re-read) each turn a check red.
- `packages/api`: `createRideLostAnswer.test.ts` (a server double that loses answers) fails on
  master and passes with the fix; `ride.test.ts` covers the RPC call, the error mapping and the
  fallback.
- `apps/client`: `bookRide.screen.test.tsx` books a delivery from the home screen and checks one
  `create_ride_with_delivery` request with the package fields; fails on master.
- Types, tests and lint per project: api, client, web.

## Deploy order

Apply 00733, then merge (web deploys, app goes by OTA). The other order also works: without the
function `createRide` falls back to the two requests.
