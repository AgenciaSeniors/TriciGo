# TG-160 | Parts 2 and 3 client evidence

Branch `claude/tg160-destination-confirmation-apps-o4ylcg` (PR #1796) starts at `a352adb8` (master
after #1553 and #1787). This file describes the branch as of the commit that last changed it,
including the review fixes made after its first version (`08f4f62`).
Scope: [Part 2](2026-12-18-TG-160-destination-confirmation.md#part-2--shared-api-rider-app-and-web) and
[Part 3](2026-12-18-TG-160-destination-confirmation.md#part-3--driver-sheet-and-recovery). JavaScript
only. 00783 is unchanged and not applied; `destination_manual_arrival_enabled` stays `false`.

## What was implemented

| Piece | Where | Behaviour |
| --- | --- | --- |
| Request columns | `packages/types/src/ride.ts`, `packages/api/src/services/_ride-projection.ts` | `gps_override_request_id`, `_target`, `_rejection_id`, `_rejected_at` are optional columns of `readRideWithGuest`. The first missing one drops all four (one group) for `MISSING_COLUMN_RETRY_MS` (60 s, counted with `Math.abs`, so a clock that moves back also retries); then they are asked for again. A session that started before 00783 picks the columns up within a minute of the migration. |
| Rider answer (R5) | `rideService.respondDriverArrival` | Calls `rider_respond_driver_arrival` with both UUIDs as strings. Server refusals become `ARRIVAL_<CODE>`. Without 00783 (no UUID on the ride, or `PGRST202`) a yes goes through the legacy `riderConfirmDriverArrival` adapter; a no throws `ARRIVAL_RESPONSE_UNAVAILABLE` and is never reported as saved. A reply for another request is `ARRIVAL_RESPONSE_FAILED`. |
| Duplicate removed | `driverService.riderConfirmDriverArrival` | Deleted. `git grep -n riderConfirmDriverArrival -- apps packages` shows only the ride-service adapter, its call inside `respondDriverArrival` and the driver test that asserts the copy is gone. |
| Shared decision | `packages/utils/src/arrivalRequest.ts` | `riderArrivalPrompt`: legacy prompt without the columns; with them, only the current request whose leg matches the status (`pickup`/`driver_en_route`, `destination`/`in_progress`), hidden by its own yes, `rejected` with its refusal UUID. A row with the columns but no UUID asks nothing (the server asks again first). |
| Rider app | `apps/client/src/components/ArrivalRequestCard.tsx` (used by `RideActiveView`) | Destination copy «¿Ya llegaste a tu destino?» with its own buttons «Sí, ya llegué» / «Todavía no» (`ride.arrival_destination_yes` / `_no`; the pickup keeps «Sí, lo veo» / «No lo veo»), saved refusal on screen, reversal with the refusal UUID, buttons disabled while sending, failure text keyed to the question. A saved answer is applied through the store's version gate. |
| Web | `apps/web/src/app/track/[id]/ArrivalRequestCard.tsx` | Same rules and texts (`track.arrival_destination_yes` / `_no`); the local `gpsCheckSaidNo` flag is gone, the shown refusal is the server's. |
| Driver service | `driverService.getDestinationArrivalEligibility`, `manualDestinationArrival` | Eligibility is null on any error or missing RPC (the action stays hidden). Manual arrival refusals are `ARRIVAL_MANUAL_<CODE>`; missing RPC is `ARRIVAL_MANUAL_UNAVAILABLE`. |
| Driver sheet | `apps/driver/src/utils/destinationConfirmation.ts`, `hooks/useDestinationArrival.ts`, `DriverTripView`, `ride.store.ts`, `utils/tripSheet.ts`, `packages/ui/src/DraggableSheet.tsx` | The gated «Llegué» answer is kept in `arrivalWait` (cleared with the trip). The wait, its distance and the manual action sit in the pinned sheet footer; the snap points never go below the measured footer, and the top snap is at least as tall as it. The sheet shows «Esperando confirmación · {distance}» from the leg measurement, the saved refusal, the guidance only when the server switch is on, and «El pasajero ya llegó» only when eligibility says `manual_enabled` and `eligible` for this request UUID. Eligibility answers are reconciled by owner, request and ride version (a late older answer never replaces a newer one); a refusal in the answer blocks the manual action before the trip poll brings the row; a failed read sent after the held answer hides the action, while an answered refusal is kept apart. A second confirmation (Alert) sends one manual arrival with the current fix, bounded by `withActionTimeout` (`STEP_TIMEOUT_MS` 20 s for the write, `REREAD_TIMEOUT_MS` 8 s for the read-back); the result goes through `applyServerTrip` (partial) and `ownsTrip`. Eligibility is read every 5 s and again at zero; nothing is sent on a timer; no path calls `complete_ride_and_pay` or `driver_finish_ride`. |
| Held taps | `holdsDestinationArrival` (`destinationConfirmation.ts`), `useDriverRide.ts` | An ordinary «Llegué al destino» is held on the phone only where the server would gate it again (00537 B.3): an identified 00783 request still waiting, no rider consent to continue without GPS, a known position, and 100 m < distance ≤ 500 m (`ARRIVAL_BYPASS_MAX_M`). Every other tap goes out: inside 100 m, beyond 500 m (far-pin recovery), with `driver_gps_status = rider_consented`, without a position, after the passenger answered, and a legacy wait without a request UUID (so the server can create the identified request). A UUID-less wait is dropped once the row carries the 00783 columns. |

The rider watcher was left as on master: its unchanged-ride path already applies a snapshot whose
refusal changed at the same status (the new watcher test passes on master too, kept as coverage).

## Tests: RED on master, GREEN on the branch

RED was run by restoring every non-test file to `origin/master` (and deleting the new ones) while
keeping the branch's test files, then `git checkout HEAD -- .`.

```text
packages/api   ride.test, rideProjectionColumns.test, driver.test      RED 8 failed  | GREEN 421 passed
packages/utils arrivalRequest.test                                     RED file fails (module missing) | GREEN 6 passed
apps/client    rideActiveTrip.screen (TG-160 block)                    RED 6 failed  | GREEN 12 passed
apps/client    rideWatcher.test                                        passes on both (coverage)
apps/web       trackRide.screen (TG-160 block)                         RED 4 failed  | GREEN 62 passed
apps/driver    destinationConfirmation.test, tripGate.test,
               driverTripDistances.screen, driverTripActions.screen    RED 4 files failed | GREEN
```

Full suites on the branch: `packages/api` 198 files / 3842 tests, `packages/utils` 119 / 2243,
`apps/client` 245 / 2353 (1 skipped), `apps/driver` 206 / 1860, `apps/web` 159 / 1999 (2 skipped),
all passing. `tsc --noEmit` passes in apps/client, apps/driver, apps/web, packages/api, types, i18n
and utils. `node scripts/check-i18n-parity.mjs` and `node --test scripts/review-areas.test.mjs`
(56 passed, after classifying `useDestinationArrival.ts` under dispatch) pass. Lint: 0 errors.

The RED/GREEN table and the suite counts above were taken on `08f4f62`. Each later fix added a test
that fails without it: `driverTripDistances.screen` (newest eligibility, failed read hides the
action, footer and snaps, manual arrival time limits), `driverTripActions.screen` and
`destinationConfirmation.test` (held taps, legacy wait without UUID), `tripSheet.test` (top snap),
`ride.test` and `rideProjectionColumns.test` (missing columns retried after 60 s),
`rideActiveTrip.screen` and `trackRide.screen` (the destination no reads «Todavía no», not «No lo
veo»: 2 failed each with the pickup text).

## Acceptance rows covered by client tests

| Row | Test |
| --- | --- |
| 260 m destination: one request, stays `in_progress`, wait shown | `driverTripActions.screen` «a gated arrival waits», `driverTripDistances.screen` «shows the wait…» |
| Four taps, zero automatic arrivals or charges | `driverTripActions.screen` (no manual/charge request after the gated answer), `destinationConfirmation.test` (phone clock unlocks nothing) |
| Pickup 260 m, yes to the first request | `rideActiveTrip.screen` «pickup at 260 m», `trackRide.screen` «pickup» |
| Switch false/missing: manual hidden | `driverTripDistances.screen` «switch off», «eligibility RPC missing», `destinationConfirmation.test` |
| 59.999 s too early / 60 s eligible | `destinationConfirmation.test` «at 59 s left…», `driverTripDistances.screen` «eligible after 60 s» |
| Explicit manual arrival records only arrival | `driverTripDistances.screen` «eligible after 60 s» (one call with the fix, no completion or payment call; dismissing sends nothing) |
| Rider declines: both surfaces reflect the saved answer; driver sees refusal; manual blocked | `rideActiveTrip.screen` «destination: a saved no…», `trackRide.screen` «destination…», `driverTripDistances.screen` «a saved refusal» |
| Delayed yes after no / explicit reversal with both IDs | `ride.test` UUID round-trip, `rideActiveTrip.screen` and `trackRide.screen` (reversal sends the refusal UUID; stale `refusal_changed` asks to look again) |
| Pickup yes, then destination request | `arrivalRequest.test` «a pickup yes never hides a new destination request», `rideActiveTrip.screen` |
| Guest booking | `rideActiveTrip.screen` «a guest booking…» |
| Never report a no as saved on failure or without 00783 | `ride.test`, `rideActiveTrip.screen`, `trackRide.screen` |
| Older polls cannot erase a saved refusal | `rideActiveTrip.screen` (version 20 poll after the version 21 refusal), `arrivalRequest.test` |

## Not done in this branch

* The existing «Pasajero confirmó» toast in the 5 s poll still keys on `gps_override_confirmed_at`
  changing, not on the request UUID marker the plan describes.
* No «Llamar al pasajero» button inside the wait panel (the sheet's contact actions stay).
* `lateTripResults.screen` was not extended; late manual results are guarded by `ownsTrip` only.
* Device checks: real GPS at 260 m, push of the request, TalkBack/VoiceOver reading the wait and
  the refusal, enlarged text at 360 × 720.
