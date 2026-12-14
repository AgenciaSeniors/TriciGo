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
  sentence for the rider; the ride is rolled back with it. A failure that says nothing about the
  data (classes 08, 40, 53, 55, 57) leaves unchanged. The function re-reads the ride at the end
  (the details insert dispatched it). EXECUTE: authenticated only (a rider session). Checks:
  INVOKER, the search_path, no EXECUTE for anon or PUBLIC, `trg_dispatch_on_delivery_details`
  present and firing in a normal session (`tgenabled` O or A).
- `createRide`: a cargo ride with `delivery_details` calls the function. If it is not deployed
  (`PGRST202`), the old two requests run, with the same cancel-on-failure; their errors are now
  `AppError` `DELIVERY_DETAILS_FAILED` / `DELIVERY_DETAILS_ORPHANED`. A package the function
  refuses is `DELIVERY_DETAILS_INVALID`; the screens build its text in the rider's language
  (`deliveryDetailsErrorText`). A missing category
  stays NULL (every vehicle matches), as the rider app stored it before.
- `deliveryDetailsRow` (delivery.service): one shape for the row, used by both paths.
- App (`useRide`) and web (`/book`): pass `delivery_details` inside `createRide` instead of a
  second `createDeliveryDetails`, with TG-9's field rules (#1354: `normalizeRecipientPhone`,
  `deliveryAmount`, trimmed texts); the catch shows the delivery message by error code.

## Not in scope

- A passenger ride's stops (`ride_waypoints`) are still a second request after the ride; a lost
  answer can lose them, and the ride is offered before they land. That predates 00733. A delivery's
  stops go in the same call, before its details (cross-review round 1, R1: in the other order the
  offer went out without the stops and at the fare before their surcharge).
- A scheduled delivery whose answer was lost can be booked twice on a retry (the one-active-ride
  trigger skips scheduled rides), as scheduled passenger rides already can.
- After a lost answer the rider first sees the generic error; the ride watcher shows the search
  within about 20 s. Same as passenger rides.
- Deliveries left without details by builds older than this change: none in prod. No server
  backstop (auto-cancel) is added.

## Validation

- `PGBIN=<pg17 bin> PGPORT=<port> supabase/tests/00733/run.sh none` fails (28 FAIL);
  `run.sh supabase/migrations/00733_create_ride_with_delivery.sql` passes 39/39 (applied twice,
  negative tests of the trigger and overload checks, CRLF copy). Mutations (DEFINER, client
  ride_id kept, error swallowed, no re-read, every error wrapped, replica trigger accepted, details
  before stops, a stop's ride_id kept) each turn a check red.
- After the v2 review (R2): the special instructions field (app, its web build, /book) stops at
  `DELIVERY_MAX_INSTRUCTIONS` (1000), and past it `createRide` names the field
  (`DELIVERY_DETAILS_INVALID`). The R2 tests in `ride.test.ts`, `bookRide.screen.test.tsx` and
  web `bookDelivery.screen.test.tsx` fail on 8d24c4c7; `deliveryLimits.test.ts` keeps the schema
  limits equal to the form constants.
- After the v3 review (its R1): those errors were Spanish in every language. `createRide` now gives
  the field and its limit (`details.field`, `details.max`) and the three callers (useRide, the home
  screen's web branch, /book) translate it with `deliveryDetailsErrorText`. The toasts around it
  (title, details not saved, ride left active) had no en/pt text either and got it. The tests switch
  the app and /book to English and Portuguese; they fail on 67afcd13.
- After round 1 of the cross-review (R1): with round 1's `ride.service.ts` the stop tests in
  `createRideLostAnswer.test.ts` and `ride.test.ts` fail (the offer carried 2000 CUP and 0 stops
  instead of 2500 and 1); with the fix they pass.
- `packages/api`: `createRideLostAnswer.test.ts` (a server double that loses answers) fails on
  master and passes with the fix; `ride.test.ts` covers the RPC call, the error mapping and the
  fallback.
- `apps/client`: `bookRide.screen.test.tsx` books a delivery from the home screen and checks one
  `create_ride_with_delivery` request with the package fields (no category stays NULL); a refused
  package says what to check and creates nothing. Fails on master.
- `apps/web`: `bookDelivery.screen.test.tsx`, the same two cases on `/book`. Fails on master.
- Types, tests and lint per project: api, client, web.

## Abuse case

Any signed-in user can call the function with any `p_ride` / `p_delivery`. It is SECURITY INVOKER,
so it can do exactly what the two direct inserts allow. A deliberately invalid `p_delivery` rolls
back the ride and its `rate_limits` row, which is no new oracle: a CHECK that fails after the
BEFORE triggers already does the same.

## Deploy order

1. A rehearsal in production inside a reverted block, with the QA accounts: one real delivery
   through the function, and a fare above the ceiling, a second active ride and an invalid promo
   refused exactly as with a direct insert (the local scaffold stands in for the guards on rides).
2. Apply 00733, then merge (web deploys, app goes by OTA). The other order also works: without the
   function `createRide` falls back to the two requests.
