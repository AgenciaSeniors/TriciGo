# TG-64: pause of offers for drivers who cancel, and the reason form

Decided by Eduardo on 2026-12-05 (Jira TG-64, comments 10211 and 10214):

- Penalty: option A, a pause of offers from the first cancellation that counts. 1st in 7 days: 15 min; 2nd: 1 h; 3rd or more: 24 h and a review in the panel. Stars stay as they are.
- Reasons: too far, accepted by mistake, the rider asked me to cancel, cannot find the rider or wrong address, breakdown, safety, emergency, change of plans, other. Optional text up to 300 characters, required for "other".
- The reasons and the number of cancelled rides reach marketing: the panel page is read by admins, operators and marketing.
- Re-dispatching the ride when the driver cancels is a separate task (TG-65).

Measurement (90 days, real accounts): 24 of 69 accepted rides were cancelled by the driver, 20 drivers, no penalty applied in 90 days. Details in the TG-64 comment.

## What counts

`_driver_cancellation_assess(ride, driver, reason)` decides, in this order:

1. `trip_done`: the GPS trail went through the pickup and reached the destination (`_ride_trail_finish_proof`, 00697). Not counted, flagged for review.
2. `exempt_reason`: breakdown, safety, emergency. Not counted. Flagged when the driver used 2 or more in the window.
3. `no_show_verified`: no-show (or the legacy `passenger_no_show` / `passenger_gone`) with the ride at `arrived_at_pickup`, 5 min since arriving and the driver within 150 m of the pickup (now or in the trail). An unverified no-show goes on to the next rules.
4. `grace`: within `free_cancel_window_s` of accepting (120 s, 180 s for deliveries). Not counted, unless another quick cancellation happened in the window: then `quick_repeat`, counted.
5. `counted`.

A counted cancellation is strike n in the window (7 days): pause of 15, 60 or 1440 minutes (`platform_config`). From strike 3 it is flagged for review. `driver_cancel_pause_enabled = false` stops every pause at once.

Stars: unchanged, except that for drivers the star exemption follows the same verdict (an unverified no-show is no longer exempt).

## Database (migration 00726)

- `rides_cancellation_reason_code_chk` gains `too_far`, `accepted_by_mistake`, `rider_asked`, `cant_find_rider`.
- `driver_cancellations`: one row per driver cancellation (reason, text, status, seconds since accepting, distance to the pickup, verdict, pause, review). Locked table: RLS without policies, GRANT only to `service_role`. Everything goes through functions.
- `cancel_ride`: the live body (md5 `a10b32fa…`) with the driver branch: assess before the UPDATE, record the row and the pause after it, expire the driver's pending offers when paused, return `driver_cancellation`.
- `driver_cancel_ride(ride, reason, note, expected_kind, expected_pause_minutes)`: what the new driver app calls; checks the reason and the note, passes the note and the consequence the sheet showed to `cancel_ride` through transaction settings. `cancel_ride` compares that consequence with the verdict it applies, by the server's clock under the ride lock, and cancels nothing when they differ (`verdict_changed`; added after cross-review pr1376-tg64-r3, B1).
- `preview_driver_cancellation(ride, reason)`: what the sheet shows before confirming.
- `get_my_offer_pause()`: the driver's active pause, for the home banner.
- `find_best_drivers`: one line, `AND NOT public._driver_offers_paused(dp.id)`, patched in place on the live body (md5 `401af518…`). It covers new offers and the re-armed expired ones (both go through it). The "Conéctate" reminder is not patched: PR #1353 (TG-9) patches the same function with md5 guards; a paused driver may get that reminder.
- Panel RPCs: `admin_driver_cancellations` and `admin_driver_cancellation_summary` (admin, operator, marketing), `ops_review_driver_cancellation` (admin, operator: mark reviewed, lift the pause).

## Apps

- Driver app (JavaScript only, goes by OTA): the cancel sheet becomes two steps (reason, then consequence, text and confirm); "the rider did not show up" leaves the list and stays only as the button after 5 min at the pickup (server clock), which opens the same sheet on that reason; a toast and a home banner with the pause.
- Panel: `/driver-cancellations` for admin, operator and marketing (read only for marketing): totals, reasons, drivers, list, CSV; review and lift-pause actions with `drivers.review`.

## Validation

- `supabase/tests/00726/run.sh none` fails; `run.sh supabase/migrations/00726_*.sql` passes (twice applied, CRLF copy, negative checks).
- `pnpm --filter @tricigo/api test`, `pnpm --filter @tricigo/driver test` (screen test of the sheet), `pnpm --filter @tricigo/admin test`, `pnpm check-types`, `pnpm lint`.

## Release order

Merge, then the driver OTA, then the migration. Old apps show the no-show button by the phone's clock and cancel at once; once 00726 is applied, an unverified no-show counts, so the migration waits until most drivers have the OTA. Before the migration the new app falls back to `cancel_ride` without the text, and the panel page says it is not available yet.
