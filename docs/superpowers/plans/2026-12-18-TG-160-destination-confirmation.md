# TG-160 | Destination confirmation and a 60-second fallback

**Plan only · 2026-12-18 · [Jira TG-160](https://edua56621636.atlassian.net/browse/TG-160) · baseline `d543f827`**

## Goal and decisions approved by Eduardo

A driver who has dropped off the passenger at the right place must be able to record arrival even when the pin is wrong and the passenger does not answer. This revision replaces the driver-only proposal. This PR changes only the plan.

1. **Ask the rider first.** For a destination more than 100 m and at most 500 m away, show the pending request, live distance and next steps in the driver sheet. Suppress duplicate requests.
2. **Offer an audited manual arrival after 60 seconds of silence.** The server measures from the first request. The driver must explicitly confirm that the passenger has arrived. Record the actual GPS position and distance. This action is for the destination only. It never completes the trip or charges anyone.
3. **Include the rider app and web.** Show each new destination request even after a pickup confirmation. Persist both answers, including “No lo veo”, so the driver can distinguish refusal from silence.

**Proposed handling of a refusal.** A recorded refusal blocks the manual exception even after 60 seconds. Offer contact or support and keep normal arrival within 100 m available. A later explicit yes from the rider for the same request can resolve the refusal. Do not infer consent from a timeout or treat a local message as a saved response.

## Why the button appears broken

The December 13 emulator report records four HTTP 200 responses at about 260 m, at 05:43, 05:44, 05:46 and 05:48 UTC. Jira had no comments when read. Those observations come from the ticket. The following trace uses repository files only.

1. **The server records a request.** In `supabase/migrations/00537_sync_far_pin_override_and_server_distance.sql:200-213,223-234,247-294`, the RPC locks the ride, selects the target and compares the unrounded geographic distance. B.3 writes `gps_override_requested_at` and `gps_check_distance_m` and returns early. At 260 m the result is `success=false`, `gated=true`, `reason=pending_rider_confirmation`, `target=destination`, `distance_m=260`, `threshold_m=100`. Status stays `in_progress`. A fresh timestamp can fire another rider notification (`supabase/migrations/00357_notify_rider_on_gps_override_request.sql:58-76,80-98`). Delivery is best effort.
2. **The app receives that result.** `supabase/migrations/00731_ride_version.sql:132-151` wraps the same RPC. `packages/api/src/services/driver.service.ts:63-84,942-1001` supports the older RPC, passes through gated results and maps `too_far_for_bypass` to a separate error.
3. **The driver loses the only visible signal.** In `apps/driver/src/hooks/useDriverRide.ts:1602-1647,1757-1759`, the gated branch displays a 4,000 ms toast, clears this saved step, releases the button and returns before applying the normal step result. It records no waiting state or specific log. Keeping the ride at its current status is correct. The missing piece is a separate indication of the request.
4. **The next tap is treated as new.** `apps/driver/src/components/DriverTripView.tsx:133-145,570-576,791,955-967,1011` maps the unchanged status to the same footer button. Its debounce lasts 1,000 ms. The guard in `useDriverRide.ts:1160-1197` covers a request in flight. Neither protects the minutes after B.3 answers. The far pin sheet opens on a different path (`useDriverRide.ts:1655-1684`).

**Why reusing the far pin sheet alone fails.** B.3 runs before B.4, even with `p_confirm_far=true`. At 260 m the same RPC would request confirmation again. See 00537 lines 290-341 and the later checked-in fixture `supabase/tests/00753/live-bodies.sql:1690-1703,1742-1809,1822-1865`. B.4 records the actual location and an audit event. It marks arrival only. Completion and payment are a separate step. The fixture documents the repository contract. No live database was queried.

**The rider can miss the request too.** Both `apps/client/src/components/RideActiveView.tsx:1197-1201,1225-1259` and `apps/web/src/app/track/[id]/page.tsx:1186-1213` require a falsy confirmation. A confirmation from pickup can hide a later destination request. “No lo veo” only displays a toast on mobile or changes local state on web. The positive action calls `rider_confirm_driver_arrival` with just a ride ID (`packages/api/src/services/ride.service.ts:1906-1916`). Even B.2 checks only freshness in 00537 lines 280-288. A recent pickup confirmation must never authorize destination arrival.

## Acceptance cases across all three surfaces

Use an assigned passenger ride in `in_progress` with no pending stop, usable coordinates, no GPS exemption, no current confirmation and no qualifying trail unless specified. Compare unrounded server distances. The example request starts at 05:43:00 UTC.

| Case | Expected result |
| --- | --- |
| 99 m or exactly 100 m | Normal arrival. Show `arrived_at_destination` only after server confirmation. No wait or manual exception. |
| 100.1 m, 101 m, 260 m, 499 m or exactly 500 m | One destination request. Status stays `in_progress`. Show the wait immediately, even if the returned integer rounds to 100. |
| 500.1 m or 501 m on first attempt | Preserve the existing far pin sheet on `TOO_FAR_FOR_BYPASS`. Explicit audited arrival remains available immediately. Preserve Path C if the trail proves arrival. |
| Four ordinary taps at 0, 60, 180 and 300 s at 260 m | One step call on a versioned backend. One request timestamp, one notification trigger, zero automatic arrivals and zero charges. At 4,001 ms the footer still shows the wait. At 60 s the separate manual option appears and stays available while unanswered. Replaying the original action cannot activate it. |
| At 05:43:59.999 UTC | Manual RPC refuses as too early, reports 1 s remaining, changes no status and creates no arrival event. Reconnect, restart, another device or a phone clock off by an hour cannot shorten or reset the wait. |
| At 05:44:00.000 UTC or later, still silent | The driver can select “El pasajero ya llegó” and confirm at 260 m. Only that explicit action records `arrived_at_destination`, one actual position, one distance of 260 m and one audit event. “Finalizar viaje” remains a separate action. Dismissing the prompt changes nothing. |
| Rider confirms at 25 s or after 60 s before manual arrival | Close both rider prompts, restore the normal driver action on the next accepted snapshot and retire the fallback. No automatic advance. A matching confirmation aged 299 s still works. At 300 s the next ordinary attempt can start a new request and a new 60 s period. |
| Rider declines at 25 s or after 60 s before manual arrival | Both rider surfaces reflect the saved answer. The driver sees the refusal and can call or contact support. At 60 s and 300 s the server still refuses a manual override. Retrying cannot erase the refusal. |
| Pickup yes at 05:39, trip starts at 05:40, destination request at 05:43 | Even within five minutes of the pickup yes, both rider surfaces show the new question. A stale response for pickup cannot answer it. Test the booking customer on a guest ride too. |
| Movement, missing GPS or loss of signal | The title and wait show the same live 260 m then 180 m. Unknown distance shows no number. At a valid 100 m or closer allow a normal tap. Movement sends no write. Without a usable fix or server response never announce a manual success. |
| Competing writes | Double confirmation, a lost success response and two sessions racing produce at most one arrival and event. A rider answer committed first wins. If arrival wins, a late answer cannot reopen the request. Cancellation, reassignment, logout or trip change invalidates old actions. |

## Delivery sequence

Plan the shared server contract and rehearsal first. Then deliver the rider app and web together, followed by the driver experience. The later parts below define interfaces, dependencies and acceptance criteria. Keep the new driver action disabled until the server supports it and both rider surfaces can send refusals. No deployment or migration is part of this PR.

## Part 1 in detail | Server rules and proof

### 1. Establish the contract and failing rehearsal

Use `supabase/migrations/00XXX_destination_confirmation.sql` and `supabase/tests/00XXX/{run.sh,scaffold.sql,tests.sql}` in the future implementation. Do not assign a number here. Copy the rehearsal template, use synthetic rides and stub notification delivery. Cover all boundary and race cases above before changing the functions.

The repository has callers of `rider_confirm_driver_arrival` but no complete definition of it. Before any implementation, obtain the current bodies, permissions and trigger ordering under separate authorization. Start from those definitions and verify the expected bodies before patching. Keep existing migration files immutable. The checked-in references support this plan. Reconstructing live functions from them could drop later changes.

### 2. Store one request per ride and leg

* Add nullable `gps_override_target` (pickup or destination) and `gps_override_rejected_at` (timestamp with time zone) to `rides`. Reuse `gps_override_requested_at`, `gps_override_confirmed_at` and `gps_check_distance_m`. Identify a request by ride, target and the exact server request timestamp. Preserve full timestamp precision across the wire. No new table, payment fields or historical backfill.
* In `update_ride_status_v2`, lock the ride and validate its owner, assignment and transition first. For a fresh B.3 request, set the target and server time once and clear previous answers atomically. A repeated attempt returns the same request and remaining time without rewriting the timestamp or sending another push. Include the target, original time, server deadline and remaining seconds in the gated response. Keep the versioned wrapper and existing signatures compatible.
* Restrict B.2 to a confirmation for this leg and request, at least as recent as the request and strictly younger than five minutes. Pickup can never borrow destination consent or the reverse. On a leg change, release, reset or reassignment clear stale request state. Invalidate it if the destination changes. Check cleanup against `supabase/migrations/00660_stuck_ride_support.sql:291-292,498` and `supabase/migrations/00753_redispatch_on_driver_cancel.sql:85`. Preserve the original pickup rules and wait billing. Scope the new deduplication and timeout policy to destination requests.
* For an active pre-migration row without a target, only associate a destination request when its server time is strictly after the current pickup and its assignment is unambiguous. Otherwise require a fresh request before allowing the exception. Never infer manual eligibility from a client timestamp.

### 3. Serialize rider answers and manual arrival

* Add a request-specific rider response RPC. Require the authenticated booking customer, the active ride and an exact current request. Record the server time for yes or no. Reject null, stale and unauthorized answers. Repeated identical answers are idempotent. A yes closes the request. To change a no to yes, require the rider to have seen that refusal and to confirm again, so delayed messages cannot reverse a newer decision. Preserve a refusal until an explicit later yes for this request or a legitimate step change. Keep the old positive RPC compatible where its target is unambiguous. A ride ID alone cannot identify a new destination request. Reject ambiguous legacy submissions with a refresh prompt. Never map a stale pickup answer to a new destination request. An older client's local “No lo veo” cannot be observed by the server, a rollout limitation to document.
* Add a dedicated driver manual arrival RPC taking the ride, exact request and current coordinates. Keep it distinct from the existing `p_confirm_far` flag so a queued tap cannot silently become a manual decision. Under the same row lock, recheck current assignment, `in_progress`, destination, unanswered request, valid fix, unrounded distance and server elapsed time **at least 60 s**. Compare after acquiring the lock. Return the remaining seconds rounded up if early. A pending request never expires solely due to age. Provide an assigned-driver-only, read-only eligibility check returning the request identity, remaining seconds, answer and ride version for resumption and the deadline. Never unlock from the device clock alone.
* At 100 m or less use normal arrival. Above 500 m preserve the separate far pin action. Recheck an explicit refusal before either manual path. Preserve GPS consent, the current driver's trail checks and cargo proof requirements. No new bypass for pickup, cargo or unfinished stops. Manual arrival never calls the independent `driver_finish_ride` flow, which has its own cash fallback (`supabase/migrations/00697_driver_finish_ride.sql:207-231`).
* On success set only the arrival state and its normal metadata, including `actual_dropoff_location`, `gps_check_distance_m` and `completed_far_from_pin`. In the same transaction write one `arrived_far_from_pin` validation event with ride, acting driver, reason, request time, server arrival time, elapsed seconds, position and distance. Distinguish the timeout reason from the existing over-500 m case and update the column documentation (00537 lines 51-61,302-328). If audit insertion fails, roll back arrival. Return the resulting status and version. A replay after success reads the outcome without a second event.
* Protect both RPCs against direct misuse. Require non-null identity and object ownership, pin the search path, revoke public and anonymous execution and grant only the intended roles. Keep RLS and direct-write protection (`supabase/migrations/00634_ride_writes_through_rpcs.sql:49-96,98-119`). Prove that raw writes cannot forge a timestamp, a rider answer, a location or an arrival. Keep the version trigger last (`supabase/migrations/00731_ride_version.sql:80-100,120-150`).

### 4. Prove the server contract before enabling clients

Use two sessions and both lock orders for rider yes, rider no, cancellation and manual arrival. Include two manual attempts, missing GPS, a replay with another account, a stale request, a pickup override attempt and an injected audit failure. Assert exact row counts and unchanged fare, currency, payment method, ledger, wallet, commission and dispatch assignment. Verify old clients cannot unlock the new path by setting `p_confirm_far` in the band. Rehearse both the old and versioned entry points, old rows, guest bookings, grant checks and a second application of the migration.

## Part 2 | Shared API, rider app and web

* **Shared reads.** Extend `packages/types/src/ride.ts:230-240` and the active ride projections in `packages/api/src/services/_ride-projection.ts:11-27,43-61`. Keep the legacy column list usable when the migration is missing. Use an extended active-ride type for the optional fields so direct readers of the base projection continue to work. Request new fields in the compatible read path and retry without them only for a recognized missing column. Cover both shapes in `packages/api/src/services/__tests__/rideProjectionColumns.test.ts:19-30`. Check consumers including `ride.service.ts:1652-1667,1959-1967` and `driver.service.ts:1139-1155` in the same services directory.
* **Responses.** Extend `packages/api/src/services/ride.service.ts` and `driver.service.ts` with typed outcomes, request identity and version. Test in `__tests__/ride.test.ts` and `__tests__/driver.test.ts`. If the schema or RPC is missing, retain legacy behavior without the new manual action. Never report a refusal as saved on a failed write. A missing RPC cannot authorize a fallback.
* **Rider app.** Update `apps/client/src/components/RideActiveView.tsx` and `apps/client/src/hooks/rideWatcher.ts:328-342,390-391`. Observe target and refusal changes even at the same ride status. Use the existing version checks in `apps/client/src/stores/ride.store.ts:703-734`. Test in `apps/client/src/hooks/__tests__/rideWatcher.test.ts` and `apps/client/src/screens/__tests__/rideActiveTrip.screen.test.tsx`.
* **Web.** Update `apps/web/src/app/track/[id]/page.tsx:306,329-350,589-605,1186-1213` and `apps/web/src/screens/__tests__/trackRide.screen.test.tsx`. Replace the local refusal flag with the shared server answer. Both surfaces compare the current request with its own answers, disable duplicate submissions, refresh after success and offer a retry on failure. Neither older polls nor a previous pickup answer may hide or reopen a request. Only the booking customer responds, including when someone else travels.

## Part 3 | Driver sheet and recovery

* **Single source of truth.** Share the decision between `apps/driver/src/hooks/useDriverRide.ts`, `apps/driver/src/stores/ride.store.ts:160-166,303-346,361-375` and `apps/driver/src/components/DriverTripView.tsx`. Use a small helper at `apps/driver/src/utils/destinationConfirmation.ts`. The gate is separate from the spinner and from payment. Apply partial answers through `applyServerTrip`, allow a full row at the same version and drop stale results. Version 12 with an answer beats a delayed wait at 11. Clear on trip exit. Use `tripOwner` and `ownsTrip` after every await (`apps/driver/src/stores/tripOwner.ts:31-55`).
* **Timing and retries.** Restore the original deadline from the server on startup, foreground, reconnect and the existing 5 s poll (`useDriverRide.ts:440-485,641-723`). Use the server's remaining seconds for the displayed countdown, including after a restart. Refresh eligibility at zero, never send an arrival on a timer. Reconcile uncertain writes before retrying. Consume only the matching saved step, including after read-back, and guard both mounted hooks and the legacy buffer (`useDriverRide.ts:865-905,1160-1255,1696-1743,1871-1895`, `apps/driver/src/services/pendingTripStep.ts:39-50,179-189`). Keep the 20 s action, 8 s read-back and 10 s resend limits. Never queue an automatic manual override. On a lost manual response, reread the ride before offering the same explicit action again.
* **Sheet.** Keep the wait and distance visible in the pinned footer at every snap point. Reuse the title's live `useDriverETA` and `formatDistance` values. Use validated coordinates for proximity, never the displayed route distance (`DriverTripView.tsx:371-377,584-596,741-767,927-1012,1207-1253,1463-1496`). Keep contact available where permitted. Use distinct button keys and a second confirmation so a finger already down when the timer expires cannot confirm or pay. Announce state changes once. Log entry to the wait without names, phone numbers or coordinates.
* **Tests.** Extend `apps/driver/src/screens/__tests__/driverTripActions.screen.test.tsx:158-178,420-467,716-761` for real action counts against fake HTTP, `driverTripDistances.screen.test.tsx:120-135,553-579,653-676` for the actual sheet and `lateTripResults.screen.test.tsx:336-349` for late results from another trip or account. Cover partial rows in `apps/driver/src/stores/__tests__/tripGate.test.ts` and countdown boundaries in `apps/driver/src/utils/__tests__/destinationConfirmation.test.ts`.

## Risks and user-facing copy

* **Money.** Silence permits the driver to attest arrival only. Zero automatic completions, cash conversions or payment calls. Keep payment consent and `ride_already_closed` handling separate. A false arrival is still possible. The audit preserves evidence for disputes.
* **Access.** Do not expose the audit position to other users. No new phone permissions or public channels. Verify customer, assigned driver and unrelated accounts separately. A failed or offline response is never a confirmed answer. Tell the rider if the server has not received a refusal and keep retry available.
* **Dispatch.** Keep the ride active and the driver assigned during the wait. Preserve stops, proof of delivery, independent GPS consent, cancellation, support recovery and terminal states. A wait or rejected answer must not release the driver.
* **Copy.** Add matching keys to `packages/i18n/src/locales/{es,en,pt}/{driver,rider,web}.json`. Preserve pickup wording. Use neutral Cuban Spanish with tú and no dashes. Check enlarged text at 360 × 720 with a 48 px bottom inset and the existing 72 px footer (`apps/driver/src/utils/tripSheet.ts:22-26,44-47`).

| State | Proposed Spanish |
| --- | --- |
| Driver waiting | Esperando confirmación · {{distance}} |
| Missing distance | Esperando confirmación |
| Guidance | Si el pasajero ya llegó y no responde, podrás confirmar la llegada en {{seconds}} s. |
| Contact | Llamar al pasajero |
| Manual option | El pasajero ya llegó |
| Explicit confirmation | ¿Confirmas que el pasajero ya llegó a su destino? Guardaremos tu ubicación. |
| Rider on app and web | ¿Ya llegaste a tu destino? |
| Rider choices | Sí, ya llegué · No lo veo |
| Guest booking | Confirma con quien viaja si ya llegó a su destino. |
| Recorded refusal | El pasajero indicó que no te ve. Llámalo o pide ayuda a soporte. |
| Failed answer | No pudimos guardar tu respuesta. Inténtalo de nuevo. |

## Verification commands for the reviewer

From the repository root, these checks run in Bash with Git and Node. Expect one Markdown addition, no whitespace errors, no sensitive area for this PR, matching locale keys, and B.3 before B.4. The separate stdin check previews the future code review areas. The excerpts show why an HTTP success can leave the same button enabled.

```sh
git diff --name-status origin/master...HEAD
git diff --check origin/master...HEAD
node scripts/review-areas.mjs --base origin/master
node scripts/check-i18n-parity.mjs
printf '%s\n' supabase/migrations/00XXX_destination_confirmation.sql \
  packages/api/src/services/{ride.service,driver.service,_ride-projection}.ts \
  apps/client/src/hooks/rideWatcher.ts apps/client/src/components/RideActiveView.tsx \
  'apps/web/src/app/track/[id]/page.tsx' apps/driver/src/hooks/useDriverRide.ts \
  apps/driver/src/components/DriverTripView.tsx apps/driver/src/stores/ride.store.ts | node scripts/review-areas.mjs --stdin
git grep -nE 'gps_override_requested_at|riderConfirmDriverArrival|setGpsCheckSaidNo' d543f827 -- apps/client/src/components/RideActiveView.tsx ':(literal)apps/web/src/app/track/[id]/page.tsx'
git show d543f827:supabase/migrations/00537_sync_far_pin_override_and_server_distance.sql | nl -ba | sed -n '200,201p;265,305p'
git show d543f827:apps/driver/src/hooks/useDriverRide.ts | nl -ba | sed -n '687,723p;1612,1647p'
git show d543f827:apps/driver/src/components/DriverTripView.tsx | nl -ba | sed -n '570,576p;955,967p'
```

With workspace dependencies installed using the repository's pnpm 9.15.4, run the existing suites below as a baseline and repeat after implementation. The new regression cases must fail on the old behavior and pass with the change. Use fake HTTP responses and synthetic rides only.

```sh
pnpm --filter @tricigo/driver test --project screens driverTripActions.screen driverTripDistances.screen lateTripResults.screen
pnpm --filter @tricigo/driver test --project unit tripGate tripOwner pendingTripStep tripStep tripSheet rideActionOutcome i18nKeys
pnpm --filter @tricigo/api test driver.test ride.test rideProjectionColumns
pnpm --filter @tricigo/client test --project unit rideWatcher
pnpm --filter @tricigo/client test --project screens rideActiveTrip.screen
pnpm --filter @tricigo/web test trackRide.screen
pnpm --filter @tricigo/utils test copyTuteo
pnpm --filter @tricigo/driver test
pnpm --filter @tricigo/driver check-types
pnpm --filter @tricigo/driver lint
pnpm check:i18n
pnpm check:migration-grants
pnpm review:areas
```

For implementation, follow with `pnpm lint`, `pnpm check-types` and `pnpm test`. Inspect a local emulator with fake data at all three sheet positions. The screen tests stub the native sheet and cannot prove clipping or map visibility.

**Future database rehearsal only.** The following commands describe the planned files once they exist. Replace `00XXX` only during implementation and use separate clean disposable local PostgreSQL 17 clusters with PostGIS as specified in `supabase/tests/README.md:1-26`. Expect exit 1 with a `FAIL` line before the fix and exit 0 after applying twice. An infrastructure error does not count as a failing test.

```sh
bash supabase/tests/00XXX/run.sh none
bash supabase/tests/00XXX/run.sh supabase/migrations/00XXX_destination_confirmation.sql
```

## Plan review

The three product decisions are recorded above. No code, migration, rehearsal or live database access is part of this plan PR. The future changes touch access, dispatch, money and schema. Before implementation run `cross-plan-tricigo` for `TG-160-plan` against all four checklists. The personal runner was missing when checked with `node scripts/cross-review-tricigo.mjs runner`. No review round ran and no verdict was issued. Record the findings and fixes here before writing code.
