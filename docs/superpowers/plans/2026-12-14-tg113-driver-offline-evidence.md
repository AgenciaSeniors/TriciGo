# TG-113 driver offline implementation evidence

## Scope and implementation

Implemented all five findings in `2026-12-14-tg113-driver-offline.md`, in its H, A, S, F, P order.
Driver JavaScript and the three driver locales only. No rider, shared API/UI, native dependency,
RPC, migration, direct database write, production call, commit, push or PR operation.

- H: one reactive reachability snapshot, configured against Supabase health before listeners.
- A: no offline/queued acceptance, no frozen offer clock, window-specific uncertainty and fresh assignment/offer checks.
- S: save before send, visible durable pending state, same-step retry, visible permanent refusals and confirmed reclaim explanations.
- F: one synchronous per-ride claim across both hooks, marker before dispatch, a 25-second monotonic budget and no automatic payment retry.
- P: read-only recovery across restart, account/attempt/version guards, server payment fields in the shared summary path, old-queue quarantine and read-only approval polling with one persisted continuation.

## Red evidence against origin/master

Baseline: `eb0d73361f6e93b2bd18b99e341fb8fe7f2fdf56`.
The modified existing production files and driver locales were temporarily overlaid with their
`git show origin/master:<path>` contents. Tests were left in place, and the implementation was
restored in a `finally` block. No branch, index or commit was changed. New helper modules remain
available to test imports; the baseline screens/provider do not use them. All failures below are
behavior assertions, missing feedback/controls or extra requests, not import failures.

Result: **118 cases, 71 passed, 47 failed**. This includes **45 newly added screen cases** and
**two strengthened existing cases**. The two existing cases are the changed-status phase rule and
the old offline-finish toast expectation. Six additional new storage/service cases cover modules
introduced here and are reported separately, not counted as baseline regressions.

From `apps/driver`:

```bash
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/homeOfflineSheet.screen.test.tsx src/screens/__tests__/driverTripActions.screen.test.tsx src/screens/__tests__/driverOfflineTrip.screen.test.tsx src/screens/__tests__/driverOfflineClose.screen.test.tsx src/screens/__tests__/driverLegacyClose.screen.test.tsx src/hooks/__tests__/finishRidePhase.test.ts
```

Exact failed cases:

### finishRidePhase.test.ts (1 failures)

- `finishRideFailure requests reconciliation on changed status and never retries`

### driverLegacyClose.screen.test.tsx (1 failures)

- `the actual driver provider intercepts a legacy completion before shared queue startup can replay it`

### driverOfflineClose.screen.test.tsx (28 failures)

- `one close attempt across the real finish controls regular shows charging then a durable check with no automatic resend`
- `one close attempt across the real finish controls gps shows charging then a durable check with no automatic resend`
- `read-only recovery of both close paths regular keeps the check after a lost charged reply and restart, then shows server cash and wait once`
- `read-only recovery of both close paths gps keeps the check after a lost charged reply and restart, then shows server cash and wait once`
- `read-only recovery of both close paths an active read never resubmits a close; a second explicit decision needs another fresh read`
- `read-only recovery of both close paths a stalled distance preparation cannot dispatch after the action deadline`
- `read-only recovery of both close paths a failed close-marker save sends no payment, including after a late storage completion`
- `read-only recovery of both close paths a stalled close-marker save sends no payment, including after a late storage completion`
- `passenger approval is read, and each approval has one durable continuation does not write-poll, survives a lost approval read, and never consumes the same approval twice after a lost charged reply`
- `passenger approval is read, and each approval has one durable continuation keeps a lost cash response under reconciliation even when an older row still says awaiting`
- `passenger approval is read, and each approval has one durable continuation shows a passenger rejection and stops without another payment call`
- `close ownership, freshness and confirmed refusals both mounted hooks share a synchronous claim, including two taps before repaint`
- `close ownership, freshness and confirmed refusals regular sends nothing and gives a reason when known offline`
- `close ownership, freshness and confirmed refusals gps sends nothing and gives a reason when known offline`
- `close ownership, freshness and confirmed refusals an outstanding original call keeps an active read from enabling another payment decision`
- `close ownership, freshness and confirmed refusals a null close read never clears the block or authorizes another charge`
- `close ownership, freshness and confirmed refusals a stale close read never clears the block or authorizes another charge`
- `close ownership, freshness and confirmed refusals a failed close read never clears the block or authorizes another charge`
- `close ownership, freshness and confirmed refusals a changed status requests a read and never retries GPS finish on its own`
- `close ownership, freshness and confirmed refusals a confirmed missing-proof refusal is inline with support and stops the attempt`
- `close ownership, freshness and confirmed refusals a dispute after a confirmed zero-fare charge still resolves through the payment summary`
- `close ownership, freshness and confirmed refusals a late marker save for another account cannot dispatch or change the new trip`
- `a stalled open-trip save cannot hold the close forever or dispatch after its budget`
- `resolves a confirmed canceled outcome without a payment summary`
- `resolves a confirmed reassigned outcome without a payment summary`
- `a phone clock moved backwards cannot authorize a late preparatory read to charge`
- `regular treats an empty payment response as unconfirmed instead of inventing a completed ride`
- `gps treats an empty payment response as unconfirmed instead of inventing a completed ride`

### driverOfflineTrip.screen.test.tsx (7 failures)

- `durable trip step feedback accepted stays confirmed with visible saving and pending feedback after a dropped tap`
- `durable trip step feedback driver_en_route stays confirmed with visible saving and pending feedback after a dropped tap`
- `durable trip step feedback arrived_at_pickup stays confirmed with visible saving and pending feedback after a dropped tap`
- `durable trip step feedback in_progress stays confirmed with visible saving and pending feedback after a dropped tap`
- `step recovery feedback stores a step during a known outage and sends it once on verified reachability`
- `step recovery feedback keeps a permanent resend refusal inline after remount and stops resending`
- `step recovery feedback ignores an old snapshot and explains a newer reclaim to accepted during a tap`

### driverTripActions.screen.test.tsx (6 failures)

- `accept with no connection (TG-96 point 1) keeps the unconfirmed notice after the toast and same-window redelivery`
- `accept with no connection (TG-96 point 1) disables a known offline accept with its reason and never queues it on reconnect`
- `accept with no connection (TG-96 point 1) identifies a renewed window and checks assignment before permitting another accept`
- `accept with no connection (TG-96 point 1) a stalled accept never extends the server offer clock`
- `accept with no connection (TG-96 point 1) keeps a localized definitive refusal for Home after the card leaves`
- `no answer in time (TG-76) "Terminar" with no answer, not completed on the server: "Sin conexión" as before`

### homeOfflineSheet.screen.test.tsx (4 failures)

- `home off shift: "Conectarme" is where the sheet opens keeps the shift but replaces searching when Supabase is unreachable, including unknown recovery`
- `home off shift: "Conectarme" is where the sheet opens configures a GET health check that requires 200, and immediately rechecks unanswered transport with a five second throttle`
- `home off shift: "Conectarme" is where the sheet opens keeps break context during an outage`
- `the real Home uses reachability without changing the shift updates both searching labels on a reachable WiFi with failed Supabase, and disables Connect off shift`

## Green evidence

Driver command, from `apps/driver`:

```bash
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/homeOfflineSheet.screen.test.tsx src/screens/__tests__/driverTripActions.screen.test.tsx src/screens/__tests__/driverOfflineTrip.screen.test.tsx src/screens/__tests__/driverOfflineClose.screen.test.tsx src/screens/__tests__/driverCloseStorage.screen.test.tsx src/screens/__tests__/driverLegacyClose.screen.test.tsx src/screens/__tests__/lateTripResults.screen.test.tsx src/screens/__tests__/tripSummary.screen.test.tsx src/screens/__tests__/tripCompleteWaitFlow.screen.test.tsx src/screens/__tests__/tripCompleteDistance.screen.test.tsx src/screens/__tests__/chatRiderName.screen.test.tsx src/screens/__tests__/driverTripDistances.screen.test.tsx src/stores/__tests__/tripGate.test.ts src/hooks/__tests__/finishRidePhase.test.ts src/services/__tests__/pendingTripStep.test.ts src/services/__tests__/statusTransitionBuffer.test.ts
```

Executed result: **Test Files 16 passed (16); Tests 323 passed (323)**. All 47 red cases above pass.

The additional storage cases are:

- `driver storage quarantines legacy payments before queue bootstrap cold starts online without replaying a payment, while unrelated handlers still run`
- `driver storage quarantines legacy payments before queue bootstrap a failed conversion survives an unrelated queue save and restart, and never reaches the replay list`
- `driver storage quarantines legacy payments before queue bootstrap deduplicates the original driver and ride without exposing it to the signed in account`
- `close persistence preserves matching attempts and unrelated work keeps separate unresolved rides and rejects a late phase update or removal from another attempt`
- `close persistence preserves matching attempts and unrelated work a conversion storage error does not prevent an unrelated queued handler from running`
- `retires a late-converted source before clearing its check so restart cannot recreate a dismissed outcome`

Shared contracts, from `packages/api` (no package changes):

```bash
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/driver.test.ts src/lib/__tests__/offlineQueue.test.ts src/services/__tests__/ride-offer.test.ts src/__tests__/timeoutFetchBody.test.ts
```

Executed result: **Test Files 4 passed (4); Tests 163 passed (163)**.

Copy guards, from `packages/utils`:

```bash
node ../../node_modules/vitest/vitest.mjs run src/__tests__/copyTuteo.test.ts src/__tests__/copyAccents.test.ts
```

Executed result: **Test Files 2 passed (2); Tests 21 passed (21)**.

From the repository root:

```bash
node node_modules/typescript/bin/tsc --noEmit -p apps/driver
node scripts/check-i18n-parity.mjs
git diff --check
```

Executed: driver types exit 0; i18n parity reports no missing translations or duplicate keys;
`git diff --check` exits 0. No whole-repository test/lint/type command was run.

## Changed files

| File | Purpose |
| --- | --- |
| `apps/driver/app/(tabs)/index.tsx` | Reactive Home headers, disabled off-shift connection and persistent offer/close feedback. |
| `apps/driver/src/components/DriverTripView.tsx` | Shared close controls, visible charging in the pinned footer, pending checks and explicit review. |
| `apps/driver/src/components/HomeBottomSheet.tsx` | Reachability replaces searching without changing shift or break state. |
| `apps/driver/src/components/IncomingRideCard.tsx` | Offline acceptance guard, window-specific history and a countdown that does not stop during acceptance. |
| `apps/driver/src/components/OfflineBanner.tsx` | Reactive verified connectivity, initial queue details and safe-area inset. |
| `apps/driver/src/components/trip/FinishRideSheet.tsx` | Visible charging, offline reason and read-only pending/support controls. |
| `apps/driver/src/components/trip/TripActionFeedback.tsx` | Account-scoped durable step/close feedback, status checks, explicit review and support. |
| `apps/driver/src/hooks/__tests__/finishRidePhase.test.ts` | Require reconciliation on changed active status. |
| `apps/driver/src/hooks/finishRidePhase.ts` | Changed active status requests reconciliation instead of another payment call. |
| `apps/driver/src/hooks/useDriverRide.ts` | Bounded acceptance, persistent step feedback, one regular completion and shared settlement/recovery. |
| `apps/driver/src/hooks/useFinishRide.ts` | One GPS finish, read-only approval polling and one durably consumed continuation. |
| `apps/driver/src/hooks/useOnlineStatus.ts` | Reactive external connectivity subscription independent of queue retry ticks. |
| `apps/driver/src/hooks/useRideCloseState.ts` | Hydration and storage state block payment until pending checks are restored. |
| `apps/driver/src/lib/connectivity.ts` | Supabase health GET, sticky unknown states, throttled transport refresh and foreground refresh. |
| `apps/driver/src/providers/app-providers.tsx` | Install the driver quarantine adapter before queue startup and hydrate account checks. |
| `apps/driver/src/screens/__tests__/chatRiderName.screen.test.tsx` | Extend the native NetInfo mock for the new driver connectivity bootstrap. |
| `apps/driver/src/screens/__tests__/driverCloseStorage.screen.test.tsx` | Six storage/service cases covering cold load, failed/late conversion, restart, matching attempts and unrelated handlers. |
| `apps/driver/src/screens/__tests__/driverLegacyClose.screen.test.tsx` | Cold-start the actual provider and prove no legacy completion reaches either payment RPC. |
| `apps/driver/src/screens/__tests__/driverOfflineClose.screen.test.tsx` | 28 real-control close cases: both paths, lost replies, restart, explicit retry, approval/cash, ownership, freshness, clocks and malformed replies. |
| `apps/driver/src/screens/__tests__/driverOfflineTrip.screen.test.tsx` | Seven real-screen step cases covering saving, remount, outage/reconnect, refusal and reclaim. |
| `apps/driver/src/screens/__tests__/driverSos.screen.test.tsx` | Complete the NetInfo native mock for the new connectivity bootstrap; retain the SOS behavior assertions. |
| `apps/driver/src/screens/__tests__/driverTripActions.screen.test.tsx` | Five new offer regressions; replace the obsolete offline-finish toast expectation with a durable check. |
| `apps/driver/src/screens/__tests__/driverTripDistances.screen.test.tsx` | Extend the native NetInfo mock and retain real trip-surface regression coverage. |
| `apps/driver/src/screens/__tests__/homeOfflineSheet.screen.test.tsx` | Four new Home/reachability regressions; preserve existing sheet and vehicle coverage. |
| `apps/driver/src/screens/__tests__/lateTripResults.screen.test.tsx` | Replace obsolete retry/enqueue races with pending-read races and preserve ownership controls. |
| `apps/driver/src/screens/__tests__/tripCompleteDistance.screen.test.tsx` | Extend the native NetInfo mock for the new driver connectivity bootstrap. |
| `apps/driver/src/screens/__tests__/tripCompleteWaitFlow.screen.test.tsx` | Reset pending-close memory and extend NetInfo; preserve completed-error and wait controls. |
| `apps/driver/src/screens/__tests__/tripSummary.screen.test.tsx` | Reset pending-close memory and extend NetInfo; preserve unseen summaries and replacement/account races. |
| `apps/driver/src/services/driverQueueStorage.ts` | Quarantine legacy payments, preserve failed-conversion sources on every save and retire resolved sources safely. |
| `apps/driver/src/services/pendingRideClose.ts` | Minimal durable markers, matching attempts, shared claims, monotonic deadline, bounded/coalesced reads and deliberate retry. |
| `apps/driver/src/services/pendingTripStep.ts` | Publish hydration, persistence, expiry and storage-error changes to mounted surfaces. |
| `apps/driver/src/stores/ride.store.ts` | Synchronous close/accept claims, offer-window notices and confirmed backward-step explanations. |
| `packages/i18n/src/locales/en/driver.json` | Driver offline/step/close copy and removal of obsolete immediate retry or automatic-payment promises. |
| `packages/i18n/src/locales/es/driver.json` | Driver offline/step/close copy and removal of obsolete immediate retry or automatic-payment promises. |
| `packages/i18n/src/locales/pt/driver.json` | Driver offline/step/close copy and removal of obsolete immediate retry or automatic-payment promises. |
| `docs/superpowers/plans/2026-12-14-tg113-driver-offline-evidence.md` | Exact red/green evidence, file inventory and remaining validation. |

## Remaining external and device validation

No known unresolved code failure in the executed checks. These tests prove presentation, persistence
and request counts against a fake transport. They do not execute the production row locks, ledger,
OS reachability timing, native camera or native accessibility rendering.

The coordinator runs full repository types, changed-file lint and dependent-package regressions
outside this sandbox, plus the opposite-model code review after preparing its reviewable commit.
No commit or external review runner was invoked here because this task explicitly forbids commits
and network/service calls; the TriciGo review skill requires a committed change.

Repository checks to run outside this sandbox, from the root (not executed here):

```bash
pnpm lint
pnpm check-types
pnpm test
pnpm check:i18n
```

The coordinator can select its changed-file and affected-package equivalents as specified in the task.

Before merge, on a test device with map traffic still available, block Supabase and exercise:

1. On-shift and break Home, both header placements, collapsed sheet, offline Connect and foreground recovery.
2. Accept, stalled/expired and renewed offers, rival assignment and reconnect without automatic acceptance.
3. En route, arrival, Start, destination, restart with a pending step and Start at the destination.
4. GPS Yes, cash consent, normal footer, delivery photo and the cancellation detour; tap twice.
5. Lost charged response, first failed read, reconnect/restart, server mixed cash/wait/duration and no premature GPS release.
6. Waiting, approval, rejection and a lost cash response, including repeated foreground/background changes.
7. Safe areas and screen-reader busy/pending announcements, including the collapsed footer.

Release with driver 2.0.0, with no OTA before that release, as decided in the plan. There is no
migration or server request key. A fresh active read cannot prove an earlier server transaction
will never commit; any later payment requires a new explicit decision and the existing server lock.


## Verification retry 1 (2026-12-15)

The coordinator found two driver failures introduced by this change. Both reproduced locally before
correction with the exact command below: the i18n default guard failed on three strings, and the SOS
suite could not load because its native mock did not implement `NetInfo.configure`.

Minimal corrections:

- `FinishRideSheet.tsx`: align the waiting-message default with its current Spanish locale value.
- `useDriverRide.ts`: align the stale-heartbeat and uncertain-accept defaults with their current
  Spanish locale values.
- `driverSos.screen.test.tsx`: add `configure` and `refresh` to the native boundary mock. Keep all
  existing SOS assertions and production connectivity behavior unchanged.

From `apps/driver`:

```bash
node ../../node_modules/vitest/vitest.mjs run src/__tests__/i18nKeys.test.ts src/screens/__tests__/driverSos.screen.test.tsx
```

Red: **2 failed files; 1 failed and 8 passed assertions; SOS failed during import**.
Green: **Test Files 2 passed (2); Tests 16 passed (16)**.

The rider report contains worker response timeouts, tests taking more than 900 seconds and subsequent
empty-screen assertions. No rider file or shared API/UI/screen-test implementation was changed here.
Four individual reported failures were checked with the implementation still present, without editing
the rider app or increasing any timeout. They all passed. The first title covers five parameter cases.

From `apps/client`, each command is an individual reproduction, not a whole suite:

```bash
node ../../node_modules/vitest/vitest.mjs run src/hooks/__tests__/useDriverPosition.test.tsx -t 'a stopped driver is live while a point arrives every 50 s'
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/bookRide.screen.test.tsx -t 'tells the rider once when the ride not on screen gets a driver'
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/walletTab.screen.test.tsx -t 'if the second one fails too it stops there'
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/settings.screen.test.tsx -t 'stays off when the rider had turned it off'
```

Results, in order: **5 passed / 44 skipped**, **1 passed / 29 skipped**,
**1 passed / 24 skipped**, **1 passed / 17 skipped**. The skipped cases were excluded by the title
filter, not disabled in source. This does not establish that all 44 reported rider failures pass;
the broader run still needs the coordinator's external verification. The observed worker/timeouts
and the passing individual reproductions point to a run/environment or isolation issue, not evidence
for changing the rider implementation in this driver task.

The coordinator already reported repository types, driver/admin lint, API/web/admin/screen-test
related checks, copy guards and i18n passing. Suites and types were not rerun in this retry, per the
retry instruction. `git diff --check` passes. No commit, install, network call or unrelated edit.

## Review round 1 fix

Finding P1-01 (Codex, BLOQUEADO): when `driver_finish_ride` committed `finish_requested_at` and its
`awaiting_rider` reply was lost, the close check stayed in `checking` and the passenger's approval or
rejection was never read again.

Fix (`apps/driver/src/hooks/useFinishRide.ts`): the recovery tick now recognises a lost first GPS
finish request. A `checking` marker on the GPS path, whose call has settled, whose fresh server row is
in the same step the call left and holds `finish_requested_at`, is saved as `awaiting_rider` with that
`requestedAt` (same attempt id, expected-attempt guarded) before any decision. From there the existing
rules apply: a rejection clears the check and shows it without a charge, an approval issues the one
continuation, which `runRideClose` stores as `continuing` before dispatch. A `continuing` marker (an
approval already consumed whose reply was lost) is never recovered this way, so the tests that forbid
repeating it still hold. The regular path (`complete_ride_and_pay`) is not touched.

Regressions in `apps/driver/src/screens/__tests__/driverOfflineClose.screen.test.tsx`, block
"a lost awaiting_rider reply is recovered from the server request": lost reply then approval (exactly
2 close calls, ride completed), lost reply then rejection (rejection shown, 1 close call, no check
left), lost reply then app restart then approval (exactly 2 close calls, completed).

Commands and results:

- Red, on 76f56f46d code with the new tests:
  `cd apps/driver && pnpm exec vitest run src/screens/__tests__/driverOfflineClose.screen.test.tsx`
  → **3 failed | 28 passed (31)** (the three new cases: 1 call instead of 2, rejection not shown).
- Green, same command after the fix → **31 passed (31)**.
- `cd apps/driver && pnpm exec vitest run` → **160 files, 1484 tests passed**.
- `pnpm exec tsc --noEmit -p apps/driver` → exit 0.
- `cd packages/utils && pnpm exec vitest run src/__tests__/copyAccents.test.ts src/__tests__/copyTuteo.test.ts`
  → **2 files, 21 tests passed**.

No UI copy changed. No migration, SQL or server change.
