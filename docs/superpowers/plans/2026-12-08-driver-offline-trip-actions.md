# Driver app: trip buttons tell the truth without a connection (TG-96 points 1 to 4, TG-76)

**Why.** In the 2026-12-06 rounds (iOS simulator, a local proxy cutting and slowing the line), the driver app lied about whether a trip step reached the server:

1. **Accept with no connection lost the offer.** The card vanished and the app went back to home. The server still had the offer pending. The log said `[Accept] unknown failure {"err": "[object Object]"}`.
2. **"Voy en camino" and "Llegué al pasajero" moved the screen forward although the request failed.** The screen showed "Llegué" and the wait timer while the server was still at `accepted`.
3. **When the connection came back, the screen went back on its own** to "Aceptado", and the taps were lost.
4. With a slow line every step reached the server once. Nothing was duplicated (TG-96 point 4: it works, it needs a test).
5. **TG-76:** "Llegué al pasajero" spun for more than a minute with the arrival already on the server, and "Sí, terminar y cobrar" said "Sin conexión, prueba de nuevo" with the trip already charged.

## Redesign after five review rounds (2026-12-09): every ride snapshot carries a version

Five cross-review rounds of the first design each found a late answer moving the trip screen back
through a path the previous fix had not guarded (the read-back, the sync of `checkActive`, the 5 s
poll, a closed summary, the accept read-back), plus a button freed by another mounted copy of the
hook and a pending step lost while its read-back travelled. Eduardo approved redoing it so the whole
class is closed in one place.

**Server, migration 00731.**
- `rides.version`: a global sequence (`rides_version_seq`), taken by the BEFORE INSERT OR UPDATE
  trigger `zz_rides_version`, the last BEFORE trigger of `rides`, SECURITY DEFINER so a client's write
  takes it without any grant. For one ride the row lock orders the writes, so it grows in commit
  order. Being global, two rides compare too.
- `rides.updated_at` is not used: `enforce_ride_transition` sets it only on a status change, and to
  `now()`, the start of the transaction, so an older change can commit later with a lower value.
- `update_ride_status_versioned`, `driver_finish_ride_versioned` and `complete_ride_and_pay_versioned`
  (SECURITY INVOKER, plpgsql) call the inner functions unchanged and return their answer plus
  `ride_version` and `ride_status`, read in a statement after the call, with the caller's RLS. If that
  read fails, the action stays and the answer goes without a version.
- It refuses to run before 00713 (whose backfill would abort once `version` exists) and when one of the
  three inner functions is missing, has another signature or is closed to `authenticated`.

**App, one gate.**
- `applyServerTrip(snapshot, ticket)` in the ride store is the one way a server snapshot reaches the
  screen. Every server answer goes through it: the step's answer and read-back, the accept and its
  read-back, the finish and its read-back, the completion and its queue recovery, the 5 s poll,
  `checkActive` and realtime.
  - Dropped if a local clear happened since the ticket was taken (`tripEpoch`, up on `reset` and on
    a closed summary).
  - A snapshot of the ride on screen: applied when its version is greater than the screen's.
  - Another ride, or an empty screen: applied only when it is active for this driver (active status,
    `driver_id` set) and its version is greater than `lastActiveVersion`, the greatest version
    applied from an active snapshot since the app last cleared the screen. The global sequence orders two rides
    correctly only through snapshots taken while each was the driver's active ride: he has one at a
    time, and the next one is written only after the previous one left him. A ride keeps taking
    versions after it leaves him (a dispute on a completed ride, the rider's search heartbeat on a
    released one), so those snapshots do not count. The first version of the redesign compared every
    snapshot with one global mark; a summary that took a later dispute version could keep the next
    ride off the screen until that ride was written again.
  - An empty answer is taken only if nothing was applied or cleared while it travelled
    (`isFreshEmptyAnswer`, on a counter of applied snapshots).
- The step button has one owner across the mounted copies: `beginAdvance()` / `endAdvance(token)`.
- The pending step is stored before the request leaves, and cleared on a confirmation, a refusal or a
  trip no longer at the tap's status.
- Removed, because the gate covers them: `tripVersion`, `screenIsAhead`, `syncAnswerIsStale`, the
  ahead-only checks in the poll and in `showServerStep`, and the store's 2 s `updated_at` rule.
- Without 00731 the services get PGRST202 and call the plain functions (once per session); the
  snapshots then have no version, and the gate checks the epoch; an answer that travelled while
  something else reached the screen neither takes the ride back to an earlier status nor replaces it
  with another ride.

**What the area reviews found (2026-12-09), fixed before the cross-review.** Two read-only reviewers
(dispatch and money; schema and access) ran on the merge with master. Each case has a test that failed
before the fix.
- The step's own answer has the new version but not the rest of the row. The poll then brought the full
  row with the same version and the gate dropped it: no `driver_arrived_at`, so no wait timer and no
  "El pasajero no apareció"; no `pickup_at`; an old fare. A snapshot the app puts together is now
  `partial`, and the full row of the same version replaces it.
- A trip the app took off the screen without a write on the server (signed out and in again in the
  middle of the trip, one empty answer, another driver on the phone) never came back, because its
  version was not greater than the mark; and a ride not written since 00731 (version 0) did not load.
  The mark now starts over, at -1, on every local clear. The epoch already drops what left before.
- Without 00731 the app was worse than before the redesign (the ahead-only check was gone): the rule
  above.
- "Terminar": the read-back made four requests in a row inside 8 s. It is one now
  (`driverService.getTripById`). A tap while the automatic resend held the button was lost; it waits.
- The resend: a phone clock set back stopped it for that time; "El pasajero ya llegó" was sent again
  without the driver's confirmation; a 503 of the API or the gateway counted as a refusal; "Iniciar
  viaje" sent from the dropoff billed the trip as waiting.
- The poll cleared a trip whose final state it could not read, with the cash to collect.

**Round 1 of the redesign's cross-review (2026-12-10), blocked; fixed at the cause.**
- B1: without 00731, the late step answer of ride A replaced ride B, on screen since. An action's answer
  (a `partial` snapshot) only speaks of the ride on screen and never brings another one; and without a
  version to compare, no answer that travelled while the screen changed replaces the ride.
- B2: the kept step was identified by ride and status. The same ride can come back to the same status
  (00686), and the answer of the earlier tap dropped the later one. Each tap now has an id, the answer of an
  action whose trip is not on screen any more changes nothing, and an answer older than the screen leaves the
  step to the trip on screen. The step button belongs to the ride: one that replaces it finds it free.
- B3: the request left before the step was on the phone. It now waits for the write, and sends nothing if
  the trip moved meanwhile. The tests' restart no longer waits for pending writes. (The first fix still sent
  the step after 2 s or a failed write; see round 2.)
- R1 (it existed before): an empty row read that came late cleared a trip that had come back meanwhile.

**Round 2 (2026-12-10): B1 and B2 confirmed, B3 not.** After 2 s, or with a failed write, the step still went
out only in memory, and a process that died then lost it. Now:
- No step goes out before it is on the phone, neither from the tap nor from the resend
  (`canSendPendingTripStep`). The button waits 2 s for the write; past that, or if it fails, nothing is sent.
- The app keeps trying to save it and sends it once it is there: the late write itself, or the resend's next
  attempt.
- A phone that cannot save (no space) must not leave a driver unable to move any trip, so the driver is told
  and can choose "Enviar ahora", with the warning not to close the app until it is confirmed. That is the only
  way an unsaved step goes out, and the app still saves it as soon as it can. If the app dies first, the
  screen shows the server's status after the restart and the driver taps again.

**Round 3 (2026-12-10): B3 confirmed; one new P1 and three P2 with one cause.** A late write of the previous
account's step deleted the step of the account signed in now (B1); a late "El pasajero ya llegó" closed the
question of the next ride (R1); a late "Finalizar" unbound the next ride's GPS (R2, in master already); the
poll cleared a ride given back between its two reads (R3, in master already). In the first three an async
result was applied to whatever the app had by then, not to what it was started for; R3 is a result read and
not used. Fixed with one mechanism instead of one check per path:

- `apps/driver/src/stores/tripOwner.ts`. An action takes an owner before it waits (`tripOwner`: the account, the
  ride with its stay on screen, the attempt number), and every result passes `ownsTrip(owner)` before it touches
  or says anything. The loose checks (`tripLeft`, `isCurrent`'s own comparison, ids compared by hand) are gone.
- The kept step is per account: key, queue of writes and state (`pendingTripStep.ts`).
- What belongs to a ride leaves with it, whoever takes it off the screen (`rideLeft`), and whoever takes it off
  unbinds its GPS.
- The poll puts on screen the row of its second read when it shows the ride active for this driver.

Every async completion of the trip actions, and where it passes `ownsTrip`:

| Completion | Owner | Without the check, this test fails |
|---|---|---|
| Sync (`checkActive`): the active trip | account | none: see below |
| Idle check (30 s): the active trip | account | none: see below |
| Trip poll (5 s): the active trip, then the row of a trip that left | account, ride | none: see below |
| Realtime of the ride (off today, BUG-277), from the sync and from the accept | account, ride | "a realtime change of a ride that left", "of the ride accepted here" |
| Accept: answer | account, attempt | none: see below |
| Accept: refusal; read-back | account, attempt | "an accept refused after another account", "an accept read back after" |
| Step: the write of the kept step, in time | account, ride, attempt | "two taps whose writes are still running" |
| Step: the write that finishes late; "Enviar ahora" | account, ride, attempt | none: see below |
| Step: answer (landed, waiting for the passenger, far-pin) | account, ride, attempt | R1 and the table |
| Step: refusal or no line; read-back | account, ride, attempt | the table; "a step read back after its ride left" |
| Resend: the retried write | account, ride | none: see below |
| "Finalizar": the distance; a failed attempt; the pause before the next | account, ride, attempt | "while the distance is read", "a last attempt that fails", "during the pause" |
| "Finalizar": charged; queued offline; the minutes of waiting | account, ride, attempt | R2; "queued while another ride arrives"; "the minutes of waiting" |
| "Terminar": answer, failure, read-back; the summary read later | account, ride, attempt | the table; "the summary read after the charge" |
| Cancellation: done; already closed, verdict changed, failure | account, ride, attempt | the table |
| Cancellation: the pause of offers | account | "the pause of a late cancellation" |

"None": another rule drops the same result, so removing the check there changes nothing today. The sync, the idle
check, the poll and the accept's answer end in the version gate, which has the epoch and the count of applied
snapshots; a late write only starts the resend, which looks up its own account's step and compares it with the
trip on screen. They keep the check so that no wait is an exception to remember. Each of the other lines, and each
part of `ownsTrip` (account, epoch, ride, attempt: `tripOwner.test.ts`), was removed on its own and left a test red.

Not through it, on purpose: the receipt of a charged ride (it is about that ride, whatever is on screen), the
steps an older build queued and the offline queue's `ride.complete` (they only talk to the server; the poll
shows the result), the vehicle for the accept's broadcast (now kept per account), and the summary's tip poll
(it stops with its ride and only merges fields into the same ride).

Thirty-one of the 49 tests of `lateTripResults.screen.test.tsx` fail on 12bcb97c: the four findings and 27 more
cases of the same cause (a cancellation answered late took the next ride off the screen; "Finalizar" retried
and queued a ride that had left).

**Tests first.** The three round-5 cases (accept read-back over another ride, a home-screen resend
freeing the trip screen's button, the app dying during a read-back) were written first and fail on
788db5bb. The gate's rules have their own tests (`apps/driver/src/stores/__tests__/tripGate.test.ts`).
Eleven mutations of the gate each leave `tripGate.test.ts` and `driverTripActions.screen.test.tsx` red
(60 tests): no active check for another ride (1 fails), the mark from every snapshot (2), the empty answer
ignoring applies (1), the ride on screen never stale (8), no epoch (4), partial ignored (4), a partial over
the full row (1), the mark kept on a clear (2), the mark starting at 0 (1), no rule without versions (3), no
button owner (2).

**Rehearsal.** `supabase/tests/00731/` runs the 00634 guard as in production: a client's raw update
that sends `version` gets `ride_column_via_rpc`; the customer's `share_token` update still works
because the version trigger runs after the guard (N3 shows the check sees the order);
`touch_searching_ride` and service-role updates take a version. W6 breaks a policy helper and shows
the charge stays. N4 to N6 show the refusals: before 00713, without an inner function, and with the
sequence left to the clients under production's default privileges.

The sections below describe the first design; where they mention `tripVersion`, `screenIsAhead` or
`syncAnswerIsStale`, the gate above replaced them.

## What was wrong, measured in the code

- **Accept.** `driverService.acceptRide` throws the supabase-js error as is. With no network it is a plain object, `{ message: 'TypeError: Network request failed', code: '' }`. The catch in `acceptRide` (`useDriverRide.ts`) read `err.code ?? err.message`: `''` is not nullish, so the code was the empty string, no known message matched, and the log printed `String(err)`, which is `[object Object]`. The fallback toast said "No se pudo aceptar el viaje" with no reason (the empty code was its subtitle), and it is the same toast as a server refusal: nothing said the offer was still valid. Then `removeRequest(rideId)` ran on every failure, so the card vanished with the offer still on the server.
- **Steps.** On a network error `advanceStatus` stored the step in `statusTransitionBuffer`, moved the screen forward and showed a 4 s toast. The buffer keeps **one** step per ride ("the newest tap wins"). "Voy en camino" and then "Llegué" offline leave only `arrived_at_pickup` queued. On replay the server is still at `accepted`, and `accepted → arrived_at_pickup` is a transition only support can make (00660): the replay is rejected, the buffer drops it with a log line, and nobody is told. Meanwhile `checkActive` (on foreground, and 30 s after a network failure) stores the server's ride as is, so the screen goes back to "Aceptado". That is point 3.
- **No time limit on a step.** `advanceStatus` waits for `update_ride_status_v2` and then for a second request in `updateRideStatus` (it reads `rides` to send the cargo notifications). Each one can take up to 30 s (`makeTimeoutFetch`). That is the minute of spinner in TG-76.
- **Finish.** `useFinishRide` gives up after `FINISH_TIMEOUT_MS` (25 s) and says "Sin conexión" without asking the server. The server had charged.

## Decision: the screen does not move until the server confirms the step

The ticket asks to pick one of two: the screen waits for the server, or the screen moves and the step waits in a queue with a clear notice. **We pick the first, for every step: accept, "Voy en camino", "Llegué al pasajero", "Iniciar viaje", "Llegué al destino", "Ya terminé el viaje".**

Why:

- **The server is what everyone else sees.** The passenger, support, the wait charge (00659 counts the wait from the time the server received the arrival) and the far-pin gate all go by the server's status. A screen ahead of the server shows a wait timer the passenger does not see and a step the passenger was never told about.
- **A queue that moves the screen has to be able to move it back.** A queued step can be rejected on replay (an FSM jump, the proximity gate). The screen then has to undo steps the driver already acted on, which is exactly what confused the testers. Doing it right needs the whole chain queued in order, each step replayed with its own coordinates, and a way to undo the screen with an explanation. That is a bigger change, with money next to it, a week before the 2.0.0 freeze.
- **The case the queue was built for is now covered by the server.** The buffer came from ride 409513b3 (2026-07-27): a driver reached the dropoff with no data and could not finish. Since then, 00521 accepts the ride's GPS trail as proof of arrival, and 00697 "Ya terminé el viaje" proves the whole trip from the trail and walks every missing step at once, from `accepted` onwards. A driver who loses the connection mid-trip keeps driving (the GPS trail is buffered and uploaded later) and taps "Ya terminé el viaje" at the dropoff.
- **The cost, said plainly:** with no connection at the pickup the driver cannot move the screen to "En viaje" until the line is back, so the in-app navigation keeps pointing at the pickup. He knows where to go (the passenger is in the car), and "Ya terminé el viaje" shows up near the dropoff from any earlier step. The wait the passenger pays still runs until the server receives "Iniciar viaje", as it did with the old queue; back-dating `pickup_at` from the GPS trail, as `driver_finish_ride` already does, is a server change left for its own PR.

What happens with each step now:

1. The tap sends the step. The button shows its spinner. The screen keeps the current step.
2. **The server answered yes:** the screen moves, as today.
3. **It failed, or there was no answer in 20 s:** the app reads the ride from the server (8 s at most).
   - The server already has this step, or a later one: the screen moves and shows the normal confirmation. That is TG-76: the request landed, the answer was lost or slow.
   - It does not: the screen stays where it was, with a notice that says the step was not sent and that the passenger does not see it yet. The button is free again.
4. A late answer that lands after the notice is picked up by the 5 s trip poll (`isStatusAhead`), which already says "Tu viaje se actualizó".
5. **The step that did not go out is sent again on its own** when the phone reports the line is back (NetInfo) or every 30 s, with a 10 s limit and no read-back. The screen still moves only on the server's answer, with the normal confirmation; the resend is silent otherwise, and it stops when the trip is no longer where the tap left it. Found by the dispatch reviewer: `update_ride_status_v2` sets `pickup_at` when it receives "Iniciar viaje", and the wait charge is `pickup_at − driver_arrived_at` (up to 20 minutes, 00660). The old queue resent a dropped "Iniciar viaje" by itself; without a resend it went out only on a second tap, and the passenger would pay that time as waiting.

The status buffer stops receiving steps. What an older build left in it keeps being sent until it empties (12 h at most): those drivers were told "Se enviará solo cuando vuelva la señal".

"Finalizar viaje" (`completeRide`) already does not move the screen: on a network failure it queues the charge for replay (idempotent, BUG-263) and says so. It is not touched here.

## Changes

### `apps/driver/src/utils/rideActionOutcome.ts` (new)

Pure helpers, with unit tests:

- `describeError(err)`: a one-line string for the log from an `Error`, a PostgREST error object (`message`, `code`, `details`, `hint`) or anything else. Never `[object Object]`.
- `acceptErrorCode(err)`: the business code of an accept refusal (`ride_already_taken`, `insufficient_balance`, …), or `null`. An empty `code` is not a code.
- `isConnectionFailure(err)`: `isNetworkError(err)`, one of our own timeouts, or the API without its database.
- `madeTheTrip(trip, position)`: the driver is at the dropoff, away from the pickup, at an earlier step.
- `withActionTimeout(promise, ms, code)`: rejects with `{ code }` after `ms`, like `withFinishTimeout`.
- `stepLanded(serverStatus, nextStatus)`: true when the server is at `nextStatus` or past it.
- `STEP_TIMEOUT_MS = 20_000`, `REREAD_TIMEOUT_MS = 8_000`, `ACCEPT_REREAD_TIMEOUT_MS = 5_000`.

### `useDriverRide.ts`, `acceptRide`

- The code comes from `acceptErrorCode` and the log line from `describeError`.
- On a connection failure: ask the server for the driver's active trip (5 s). If it is this ride, the accept landed: same as a success (one shared function for both). If not: a notice that the accept did not go through and that the offer is still on screen, and **the card stays**. Its own countdown removes it when the offer runs out.
- Any other unknown failure: the toast "No se pudo aceptar el viaje" with the server's message, and the card goes, as before. The log line now has the message, code and details.

### `useDriverRide.ts`, `advanceStatus` (steps other than `completed`)

- A second call while one is in flight does nothing (the button is already disabled; this guards the hook itself).
- `updateRideStatus` is bounded by `STEP_TIMEOUT_MS`.
- On a failure other than the far-pin prompt: the reread above. The old branch that buffered the step and moved the screen is removed.
- Only the latest step call frees the button (`advanceSeqRef`), and a confirmation is never shown on another trip's screen: a step of a trip reset while it travelled cannot free the next trip's button.
- A server refusal keeps its message even when the read-back finds no active trip.
- The success feedback (toast and haptic per step) moves to one function, used by both the direct answer and the reread.
- Cross-review round 1 (B1): an answer, the step's own or the read-back, is put on screen only if the screen does not already show a later status or a finished trip (`screenIsAhead`). The accept read-back follows the same rule. The store's own guard is not enough: it takes an earlier status when `updated_at` differs by less than 2 s.
- Extra cycle (-v2): the store counts changes of the active trip (`tripVersion`, up when the ride or its status changes). The full sync of `checkActive` notes it when the request leaves: if it went up while the request travelled, an answer with an earlier status is an old snapshot and is not applied, and a `null` answer does not clear a trip that came on screen meanwhile. A reclaim (no change on screen while the request travelled) is still applied. A pending step is cleared only by the answer of the same ride and the same status it left from.
- Fifth round: one rule for every sync answer, `syncAnswerIsStale` in `rideActionOutcome.ts`. When the active trip changed while the request travelled, the answer is used only if it is about the ride on screen and does not move it back; otherwise the next sync decides. It covers the full sync of `checkActive` (also a summary the driver closed while the request travelled, the case round 4 found) and the 5 s trip poll, which could apply a status that was ahead of the screen when the tick started but behind it when the answer came.
- Cross-review round 2: the full sync of `checkActive` keeps taking the server's status, even an earlier one. A ride released for silence and reclaimed by the same driver (00686) restarts at `accepted`; with the guard there too, the screen stayed at `driver_en_route` and the next tap asked for a jump the server refuses. An answer of that sync that left before the driver's own step landed is fixed by the 5 s poll and by the read-back of the next tap.
- Cross-review round 1 (B2): the pending step lives in `apps/driver/src/services/pendingTripStep.ts`, in memory and in AsyncStorage, tied to the driver, the ride and the status of the tap. It survives the trip screen unmounting and the app restarting; after a restart it is resent once the trip has loaded from the server and is still at that status.

The cancel code and the imports block that PR #1376 changes are not touched: the new imports go on lines of their own below it.

### `packages/api/src/services/driver.service.ts`, `updateRideStatus`

The cargo notification read runs without being awaited. The step returns as soon as `update_ride_status_v2` answers, so one slow request is one wait, not two.

### `useFinishRide.ts`

When a tap's call fails with "Sin conexión" (`FINISH_TIMEOUT` or a network error), read the ride first (8 s at most):

- `completed`: show the completed trip with what the server charged (`withServerCompletion`), same effects as a normal completion. No second call.
- The finish request is waiting for the passenger (`finish_requested_at` unanswered): go to `awaiting_rider`.
- `canceled`: "Este viaje ya se cerró".
- Otherwise, or if the read fails: "Sin conexión, prueba de nuevo", as today.

A background poll does not reread (it already says nothing and the next tick asks again).

**No second charge.** `driver_finish_ride` locks the ride (`FOR UPDATE`) and refuses any status other than the one the app sent (`ride_changed`): a second call on a completed ride answers `ride_changed` with `status: completed`, which the app shows as "Este viaje ya se cerró" (`finishRideFailure`). The reread does not call the server again. A test covers that the reread path makes exactly one `driver_finish_ride` call.

### Copy (es/en/pt, `driver.json`)

- `common.accept_offline_title`: "No se pudo aceptar: sin conexión"
- `common.accept_offline_body`: "La oferta sigue aquí. Toca Aceptar de nuevo antes de que se acabe el tiempo."
- `trip.step_not_sent_title`: "No se pudo confirmar el paso"
- `trip.step_not_sent_body`: "Todavía no está confirmado. Lo reenviamos cuando vuelva la señal, o puedes tocar de nuevo." (The first draft said "El pasajero todavía no lo ve", which is false when the step lands after the 20 s limit.)
- `trip.queued_offline` and `trip.queued_offline_sub` are removed: nothing shows them any more.

## Tests

Each one fails without the change, except the accept double tap (point 4 already worked) and the "Sin conexión as before" control.

- `apps/driver/src/utils/__tests__/rideActionOutcome.test.ts`: the pure helpers, including the PostgREST error object with `code: ''`.
- `apps/driver/src/screens/__tests__/driverTripActions.screen.test.tsx`: the real hooks and the real offer card against the fake backend of `@tricigo/screen-test` (a request that throws `TypeError('Network request failed')` is a dropped line, as on a phone):
  1. Accept with no network: the card stays, the notice says the offer is still there, the log has the real message.
  2. Accept with no network whose request landed: the reread finds the trip, the trip is on screen.
  3. "Voy en camino" and "Llegué" with no network: the screen stays, the notice shows, nothing is buffered; when the network comes back, `checkActive` does not move the screen back (it never moved).
  4. "Llegué" with no answer in 20 s, landed on the server: the screen moves after the reread, with one `update_ride_status_v2` call.
  5. Slow line: a step that answers in 10 s, tapped twice, makes one call and moves the screen once. The same for accept (that one already passed before: it covers TG-96 point 4).
  8. A dropped "Iniciar viaje" is resent on its own when the line is back, and the resend stops if the trip moved on.
  9. A step of a trip reset while it travelled does not free the next trip's button.
  10. A server refusal is shown even when the trip is no longer active.
  6. "Terminar" with no answer in 25 s, completed on the server: the trip shows completed, no "Sin conexión", one `driver_finish_ride` call.
  7. "Terminar" with no answer, not completed: "Sin conexión, prueba de nuevo", as today.
  11. Cross-review rounds 1 and 2: a late read-back and a slow step answer do not move a trip in progress (or a finished one) back; the `checkActive` sync takes a ride the server gave back at `accepted`, and the next tap sends `driver_en_route`; a dropped step is resent after the screen unmounts and after a restart, and nothing is sent after a restart when the server already has the trip further along.
- `apps/driver/src/services/__tests__/pendingTripStep.test.ts`: the stored step (restart, clear, another driver, 12 h, unreadable entry, a tap of this run wins).

## Not in this PR

- TG-96 points 5 to 14 and TG-78 (distances and notices on the trip screen): left in Jira as the next step.
- Points 15 and 16 (cancel) are TG-64, PR #1376. Points 17 to 20 (home and offer card) are other tasks.
- The time a trip started when its "Iniciar viaje" reaches the server late, with the driver already on the way: the server sets `pickup_at` when it arrives. Taking it from the GPS trail, as `driver_finish_ride` does, is a server change of its own.

## How to validate

```bash
pnpm --filter @tricigo/driver test
pnpm --filter @tricigo/api test
pnpm lint
pnpm check-types
```

On a phone or emulator, with the connection cut (`iptables` on port 443, see `CLAUDE.md`): accept an offer (the card stays with the notice), tap "Voy en camino" (the screen stays with the notice), bring the connection back and tap again (the screen moves once).
