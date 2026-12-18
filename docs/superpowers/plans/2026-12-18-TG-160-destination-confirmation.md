# TG-160 | Keep destination confirmation visible to the driver

**Plan only · 2026-12-18 · [Jira TG-160](https://edua56621636.atlassian.net/browse/TG-160) · baseline `d543f827`**

## Goal

After the driver taps “Llegué al destino” and the server asks the rider to confirm, keep the request visible in the trip sheet. Show the remaining distance and a way forward. One unanswered request should survive repeated taps, tab changes and a refreshed trip. Only the server can advance the ride.

**Recommendation for Eduardo**

Keep rider confirmation for this fix. Make the existing request visible and prevent repeats in the driver app. Changing who can certify arrival is a separate decision. This PR contains only this document.

## Why the button appears broken

The December 13 emulator report records four HTTP 200 responses at about 260 m, at 05:43, 05:44, 05:46 and 05:48 UTC. Jira had no comments when read. Those observations come from the ticket. The following trace uses repository files only.

1. **The server records a request.** In `supabase/migrations/00537_sync_far_pin_override_and_server_distance.sql:200-213,223-234,247-294`, the RPC locks the ride, selects the target and compares the unrounded geographic distance. B.3 writes `gps_override_requested_at` and `gps_check_distance_m` and returns early. At 260 m the result is `success=false`, `gated=true`, `reason=pending_rider_confirmation`, `target=destination`, `distance_m=260`, `threshold_m=100`. Status stays `in_progress`. A fresh timestamp can fire another rider notification (`supabase/migrations/00357_notify_rider_on_gps_override_request.sql:58-76,80-98`). Delivery is best effort.
2. **The app receives that result.** `supabase/migrations/00731_ride_version.sql:132-151` wraps the same RPC. `packages/api/src/services/driver.service.ts:63-84,942-1001` supports the older RPC, passes through gated results and maps `too_far_for_bypass` to a separate error.
3. **The driver loses the only visible signal.** In `apps/driver/src/hooks/useDriverRide.ts:1602-1647,1757-1759`, the gated branch displays a 4,000 ms toast, clears this saved step, releases the button and returns before applying the normal step result. It records no waiting state or specific log. Keeping the ride at its current status is correct. The missing piece is a separate indication of the request.
4. **The next tap is treated as new.** `apps/driver/src/components/DriverTripView.tsx:133-145,570-576,791,955-967,1011` maps the unchanged status to the same footer button. Its debounce lasts 1,000 ms. The guard in `useDriverRide.ts:1160-1197` covers a request in flight. Neither protects the minutes after B.3 answers. The far pin sheet opens on a different path (`useDriverRide.ts:1655-1684`).

**Why reusing the far pin sheet alone fails.** B.3 runs before B.4, even with `p_confirm_far=true`. At 260 m the same RPC would request confirmation again. See 00537 lines 290-341 and the later checked-in fixture `supabase/tests/00753/live-bodies.sql:1690-1703,1742-1809,1822-1865`. B.4 records the actual location and an audit event. It marks arrival only. Completion and payment are a separate step. The fixture documents the repository contract. No live database was queried.

## Acceptance cases

Use an assigned passenger ride in `in_progress`, no remaining stop, usable coordinates, no GPS exemption, no recent confirmation and no qualifying trail unless specified. Distances in the first rows are server inputs. Test the app using the corresponding responses.

| Case | Observable result |
| --- | --- |
| 99 m or exactly 100 m | B.1 accepts. Show `arrived_at_destination` only on confirmation from the server. No wait, no far pin sheet, no charge. |
| 100.1 m, 101 m, 260 m, 499 m or exactly 500 m | B.3. Keep `in_progress`. Display the wait immediately, including when the integer response rounds to 100 m. No success announcement, no far pin override. |
| 500.1 m or 501 m, first tap | With no proof, preserve `TOO_FAR_FOR_BYPASS` and the existing sheet. Only explicit confirmation can send `p_confirm_far=true`. Preserve trail success instead when Path C proves arrival. |
| Four taps at 0, 60, 180 and 300 seconds at 260 m | Exactly **one** request for confirmation, one step RPC on a versioned backend, zero further step calls and zero finish or payment calls. The wait is visible at 4,001 ms, 30 s and 300 s, including the lowest sheet position. For a 260 m leg, the footer reads “Esperando confirmación · 260 m”. A second tap during the first request also sends nothing. |
| Driver moves while waiting | For a title reading 260 m then 180 m the sheet reads 260 m then 180 m. A missing reading shows no number. At a valid 100 m or closer, offer “Llegué al destino” again. Movement sends zero calls. One deliberate tap sends one normal step. If gated again, keep waiting. |
| Rider answers while the driver is 260 m away | The first accepted row with a matching confirmation restores the action. The active poll runs every 5,000 ms. No automatic advance. One new tap can reach `arrived_at_destination`. Only then show “Finalizar viaje”. |
| Confirmation age 299 s vs 300 s at the next tap | B.2 accepts at 299 s. At exactly 300 s it fails the strict freshness test and B.3 can ask again. A request alone never expires after five minutes. No device clock countdown. |
| No answer, rider selects “No lo veo”, or network goes down after B.3 | Keep guidance visible, preserve contact and GPS assistance, and allow the driver to approach the pin. No assumed rejection, timer, automatic completion or new request on reconnect. |
| Same trip resumes or the response was lost | A full row proving an outstanding destination request restores the wait before any saved step is replayed. No duplicate on remount, cold start, foreground, reconnect or the 30 s retry. A failed read alone proves nothing. A successful read without a request keeps the normal offline recovery path. |
| Newer state arrives first | Confirmation at version 12 beats a late gated result at 11. A full row at 11 may complete a partial row at 11. A canceled, completed, reassigned or replaced ride, logout or account switch leaves no old prompt or blocked action. |
| Unrelated paths | Pickup B.3 retains its current behavior. Preserve stop and cargo proof actions, rider consent for missing GPS, a genuine GPS error and the independent finish request. No new permissions or changes to dispatch. |

## Implementation plan for the driver app

The implementation would change the driver hook, ride store, trip view, one new helper, three locale files and the tests below. The hook and the view share the same store. Home can replay a step even when the view is unmounted. No new dependency is needed.

### 1. Reproduce with the real actions and the trip sheet

Start with failing tests in `apps/driver/src/screens/__tests__/`. Use the existing fake HTTP backend and fake timers. Count requests by path, ride and requested status. Assert the visible text and the action a driver can actually use.

* `driverTripActions.screen.test.tsx:158-178,420-467,716-761,826-849` exercises the real hooks. Add the four taps, dropped response, two mounted action hooks, resend and restart. Count the unsupported versioned call separately in the `PGRST202` fallback case.
* `driverTripDistances.screen.test.tsx:120-135,437-465,553-579,604-676` renders the real sheet with stubbed actions. Drive its shared store through waiting, movement, confirmation and exit. Check the pinned footer, missing distance, GPS recovery and the existing far pin behavior. A render test alone cannot prove request counts.
* Extend `lateTripResults.screen.test.tsx:336-349` with a gated **destination** answer. The existing gated case starts at `driver_en_route` and covers pickup. Include a newer confirmation on the same ride as well as a different ride or account.

### 2. Represent the wait once and reconcile it with the ride

* Add a pure helper in `apps/driver/src/utils/destinationConfirmation.ts` and tests in `utils/__tests__/destinationConfirmation.test.ts` under the same source root. Both the action guard and the sheet must use this rule. Keep the wait separate from `isAdvancing`, the offline queue and `finish_requested_at`.
* In `apps/driver/src/stores/ride.store.ts:160-166,283-295,303-346,361-375`, scope the immediate indication to the active ride and driver. Use the existing version gate for the partial answer, preserving `in_progress`. Do not invent a server timestamp. Set the indication only for an accepted destination gate, clear it in `rideLeft` and on leaving the step, and let a full row of the same version replace the partial one. Cover this in `stores/__tests__/tripGate.test.ts`. On an unversioned answer, keep the existing ticket checks and request a fresh row if another snapshot intervened. Never reinstate a wait over a known newer confirmation.
* The full row is already available through `packages/api/src/services/driver.service.ts:1139-1155`, `packages/api/src/services/_ride-projection.ts:11-24` and `packages/types/src/ride.ts:137,230-240`. Restore a wait only in `in_progress` when the request is **later than** `pickup_at` and confirmation is null or strictly older than the request. Compare valid server instants. An equal or newer confirmation answers it. A request before pickup belongs to the previous leg. Missing or invalid dates cannot establish a new wait. Keep a directly observed gate across an inconclusive read and resync. A clear from the server, rider GPS consent or a changed step supersedes it.
* Test with pickup at 05:40:00 UTC, request at 05:43:00 and confirmation at 05:44:00 on the same day. A confirmation at 05:39:00 leaves the request pending. A request at 05:39:00 alone cannot block the destination. The projection carries no request target. The timestamp comparison is a recovery heuristic for ordinary trips, while a direct response identifies its target.

### 3. Block repeats at the point that sends the action

* In `apps/driver/src/hooks/useDriverRide.ts:1160-1255,1602-1647`, recognize the exact gated reason on the requested destination step. Check the returned target when present. Apply the wait before releasing the token, clear only the matching saved step and close any superseded far pin prompt without recording a cancellation. Log one diagnostic on entry with reason, target, distance in metres if known and version. Exclude contacts, coordinates and identifiers of people.
* Check the current store before saving a new step and again after storage finishes, immediately before sending. Use the same check for the manual tap, “Enviar ahora”, automatic resend and stale modal callback. While waiting, suppress repeats in the band. A new usable fix at or inside the radius, a matching confirmation or rider consent can restore the action. A move beyond 500 m permits an explicit normal attempt through the existing far pin flow. An unknown location cannot unlock the action by proximity. Keep the existing missing GPS consent route available. A B.3 answer takes precedence over a contradictory local estimate at the same fix. Never infer success or set `confirmFar` from distance. If an explicit far retry returns B.3 after the driver moved, switch to waiting. A stale button press must never become a payment tap.
* `useDriverRide.ts:440-485,641-723,1696-1743,1871-1895` covers startup, polling, read-back and retries. Derive the same result from each accepted row. If a timeout read or poll proves B.3, consume only the matching step without the “not sent” message. A newer rider confirmation also retires that original request. Require a fresh driver tap to proceed. Before replaying an uncertain destination step after connection loss, refresh the ride. If the read fails, defer that replay until a successful read. Use the existing shared advance token to serialize this check across both mounts. Keep ordinary retries when the refreshed row still supports them. Preserve the 20 s action, 8 s read-back and 10 s resend limits (`apps/driver/src/utils/rideActionOutcome.ts:15-26`).
* Use `tripOwner` and `ownsTrip` after every await (`apps/driver/src/stores/tripOwner.ts:31-55`). Keep the per-account, per-step deletion in `apps/driver/src/services/pendingTripStep.ts:10-26,179-189`. The home screen also mounts these actions (`apps/driver/app/(tabs)/index.tsx:655`). Do not put the lock in a component or delay the pickup and start steps. Check the legacy buffer at `useDriverRide.ts:865-905` for a matching old arrival before replay. Never discard an unrelated queued step.

### 4. Make the wait readable even when the sheet is collapsed

In `apps/driver/src/components/DriverTripView.tsx:363-377,584-596,741-767,927-1012,1207-1253,1463-1496`, replace the repeat action with a noninteractive, accessible status in the pinned footer. Keep advice at the top of the sheet and include it in the accessible description. Keep one primary action and give the restored button its own key. Preserve waypoint, photo, GPS consent and finish controls. The status must fit the existing 56 px slot inside a 72 px footer (`apps/driver/src/utils/tripSheet.ts:22-26,44-47`). Check wrapping at large font sizes. If it needs more room, measure the footer and update snap point tests and map clearance together.

Use the title's live dropoff value from `useDriverETA` (`apps/driver/src/hooks/useDriverETA.ts:56-84`) and `formatDistance` (`packages/utils/src/date.ts:95-98`). A route estimate may differ from the server's straight line distance. Use the existing validated position and radius for retry eligibility only. Never display the RPC distance as a second live estimate or turn unknown coordinates into 0 m.

Add driver keys in `packages/i18n/src/locales/{es,en,pt}/driver.json`. Preserve pickup strings (`es/driver.json:449-455`). Replace the destination toast alone with sheet guidance, including the confirmed state while the next tap is available (`useDriverRide.ts:687-723`). Proposed Spanish uses tú and no dashes.

| State | Spanish copy |
| --- | --- |
| Waiting with distance | Esperando confirmación · {{distance}} |
| Waiting without distance | Esperando confirmación |
| Explanation in the sheet | Esperamos que el pasajero confirme la llegada. Si no responde, acércate al punto marcado y toca «Llegué al destino». |
| Confirmed, still in progress | El pasajero confirmó la llegada. Toca «Llegué al destino» para continuar. |

## Dependencies and risks

| Area | Boundary and check |
| --- | --- |
| Money | A driver repeatedly tapping at 260 m must create zero charges, zero fare changes and zero calls to either finish RPC. Keep `driver_finish_ride` and its separate consent and cash rules out of this flow. See `packages/utils/src/finishRide.ts:6-31`, `apps/driver/src/utils/tripStep.ts:39-60` and `CLAUDE.md:2731-2743`. Preserve `ride_already_closed` as a satisfied action. |
| Permissions | No direct ride writes, new grants, channels or location permission. Keep the authenticated driver check and row lock. Only the existing rider action can confirm. A lost session or a different driver cannot consume another account's result. |
| Dispatch | No local status transition, new timer, GPS shutdown, new polling loop or change to assignment. Check stale versions and release or reassignment against the trip store. Client suppression cannot guarantee exactly one server write across two devices or a request still executing during a read. |
| Rider and web | `apps/client/src/components/RideActiveView.tsx:1197-1201,1225-1259` and `apps/web/src/app/track/[id]/page.tsx:1186-1213` require a falsy confirmation to show the request. A previous pickup confirmation can therefore hide a later request. “No lo veo” gives local feedback. There is no negative acknowledgement to consume here. Do not promise delivery or claim the passenger refused. |
| User text and layout | Test all three locales, a 360 × 720 display with a 48 px bottom inset, enlarged text, screen reader announcement on entry only and navigation still visible. Check that a rider answer cannot be missed after the existing 6 s toast disappears. |

**Database impact**

None for the recommended fix. Keep the wire contract, data, RLS, triggers and RPCs unchanged. No migration or backfill. No edits to old migrations. The rider app, web, API, payment paths and shared utilities above are dependencies to verify, outside the driver change.

## Decisions for Eduardo

1. **Who can certify arrival from over 100 m through 500 m?** Keep B.3. A driver override here would change the trust boundary. If selected instead, plan a separate `00XXX` migration to let explicit destination confirmation reach the audited override before B.3, retaining pickup protection, owner checks, locking, actual position, audit event, old clients and independent payment. Require a database rehearsal and review the live function under separate authorization first.
2. **What if the rider never answers or the pin is wrong?** Recommend guidance to approach the pin and existing contact or support options. Restore the normal action after confirmation or valid movement. No silent retry, timeout or immediate finish. A wrong pin with an unreachable rider in this band remains a limitation of keeping B.3.
3. **Should this include rider surfaces?** Recommend a separate, coordinated follow-up for the old pickup confirmation case. Verify the rider RPC accepts a second request before changing both visibility checks. Test requester and guest trips together. The driver fix can proceed independently.

## Verification commands for the reviewer

From the repository root, these checks need only Git and Node. Expect one Markdown addition, no whitespace errors, no sensitive area for this PR, matching locale keys, and B.3 before B.4. The separate stdin check previews the future code review areas. The excerpts show why an HTTP success can leave the same button enabled.

```sh
git diff --name-status origin/master...HEAD
git diff --check origin/master...HEAD
node scripts/review-areas.mjs --base origin/master
node scripts/check-i18n-parity.mjs
printf '%s\n' apps/driver/src/hooks/useDriverRide.ts apps/driver/src/components/DriverTripView.tsx apps/driver/src/stores/ride.store.ts | node scripts/review-areas.mjs --stdin
git show d543f827:supabase/migrations/00537_sync_far_pin_override_and_server_distance.sql | nl -ba | sed -n '200,201p;265,305p'
git show d543f827:apps/driver/src/hooks/useDriverRide.ts | nl -ba | sed -n '687,723p;1612,1647p'
git show d543f827:apps/driver/src/components/DriverTripView.tsx | nl -ba | sed -n '570,576p;955,967p'
```

With workspace dependencies installed using the repository's pnpm 9.15.4, run the existing suites below as a baseline and repeat after implementation. The new regression cases must fail on the old behavior and pass with the change. Use fake HTTP responses and synthetic rides only.

```sh
pnpm --filter @tricigo/driver test --project screens driverTripActions.screen driverTripDistances.screen lateTripResults.screen
pnpm --filter @tricigo/driver test --project unit tripGate tripOwner pendingTripStep tripStep tripSheet rideActionOutcome i18nKeys
pnpm --filter @tricigo/utils test copyTuteo
pnpm --filter @tricigo/driver test
pnpm --filter @tricigo/driver check-types
pnpm --filter @tricigo/driver lint
pnpm check:i18n
pnpm review:areas
```

The full driver run includes the new helper. For implementation, follow with `pnpm lint`, `pnpm check-types` and `pnpm test`. Inspect a local emulator with fake data at all three sheet positions. The screen tests stub the native sheet and cannot prove clipping or map visibility.

## Plan review

This documentation PR has no sensitive file changes. Classifying the planned paths separately finds access, dispatch and money because the hook and view also call shared services. Before writing code, run `cross-plan-tricigo` for `TG-160-plan` with the access, dispatch and money checklists. The personal runner was missing when checked with `node scripts/cross-review-tricigo.mjs runner`. No round ran and no verdict was issued. Record the verdict and any fixes here before implementation.
