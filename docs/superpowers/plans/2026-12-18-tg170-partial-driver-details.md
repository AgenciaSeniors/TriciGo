# TG-170 · Recover the driver's name and plate on a slow connection

## User impact and evidence

After reopening an active trip, a rider may see no driver card or a card
without the plate. Both failures outlast the network interruption. The
[screen reproduction in TG-13](https://github.com/AgenciaSeniors/TriciGo/blob/341d4f0a6f80f8246ca3f1e5a39bccc05604b3d9/docs/superpowers/plans/2026-12-18-tg13-ride-recovery-qa.md#L31)
recorded eleven active ride reads but just one read of the failed resource
in thirty simulated seconds. The six controls passed. This is local screen
evidence. A real phone on an unreliable connection is still needed.

## Why an ordinary retry misses it

- [getRideWithDriver](../../../packages/api/src/services/ride.service.ts#L1652)
  throws on the main read. The secondary reads of assigned driver, party
  profile and vehicle currently discard the returned error. The call can
  succeed with useful data and also with an incomplete card.
- The [single ride watcher](../../../apps/client/src/hooks/rideWatcher.ts#L175)
  treats a matching ride and driver as sufficient. It calls the detail loader
  on unchanged polls. The [guest ride watcher](../../../apps/client/src/hooks/rideWatcher.ts#L630)
  performs a separate ID check after restoring rides. Both can skip a partial
  result. [Acceptance](../../../apps/client/src/hooks/rideStatusEffects.ts#L112)
  can also supply the first partial result.
- Missing fields alone do not identify a network failure. An explicit null
  vehicle after 00713 is valid. A legacy row without the column uses the
  active vehicle. The rider normally cannot read the driver's user row
  directly. The membership-checked profile fallback can still supply the name.

## Proposed change after review

1. Reuse the TG-13 screen controls after #1562 lands. Promote its two failing
   cases to normal tests. Also exercise both watchers, the transition to
   accepted, delayed responses, prolonged secondary failures with successful
   status polls, and same-driver vehicle changes, including explicit null.
   Add store tests for complementary partial successes and a same-driver
   vehicle ID changing to explicit null, asserting the old plate is cleared.
2. At the API boundary, retain transient failures for the three critical reads.
   Use an optional, client-only field on the detail result in
   [RideWithDriver](../../../packages/types/src/ride.ts#L607) to identify
   unresolved reads (assigned driver, public profile or vehicle). No database
   column, persisted state, raw error text, contact data or analytics payload.
   Keep the base ride visible while retrying. Clear a flag on success.
   Mark dependent reads skipped after a transient upstream failure unresolved
   too, so their default nulls cannot erase previously loaded display fields.
   A successful user fallback supersedes a failed direct read. A historical
   name from the past-driver fallback alone cannot satisfy a failed active
   driver lookup that also prevented the vehicle read.
3. Accept transport failures (including status 0 with an empty error code),
   timeouts, HTTP 429 and 5xx as retryable. Use the local backoff below;
   PostgREST results expose no response headers, so do not use Retry-After
   or add shared fetch header capture. Empty success, no assignment,
   legitimate null fields, authorization denials and unsupported RPCs are
   final for this snapshot. Leave contact and waypoint failure behavior
   unchanged. No wider data access or new contact fallback.
4. Share eligibility across both watchers, distinguishing absent cards from
   partial cards. If the detail read throws and no matching card exists,
   preserve today's retry on every watcher tick, indefinitely while active
   and assigned. For a matching card with unresolved reads, retry on existing
   eligible ticks after successive delays of 3, 6, 12, then 30 seconds;
   keep the delay capped at 30 seconds with no attempt limit. Foreground
   allows an immediate eligible retry; a new assignment resets the backoff.
   Unrelated timestamp updates and successful status polls do not reset it.
   Recovery is detected by a successful detail read on the existing poll or
   foreground check, with no separate "restored connectivity" event or NetInfo
   dependency: neither non-React watcher subscribes to NetInfo; the React
   useConnectivity hook is not a signal source for these watchers.
   Keep one detail request in flight per assignment. Do not add a second
   timer or delay the status poll.
5. Bind outstanding requests to the session, ride, driver and vehicle,
   distinguishing a missing vehicle column from explicit null. Recheck
   identity, version, status, mounted state and selection before committing
   any answer. Keep the [store's stale response guards](../../../apps/client/src/stores/ride.store.ts#L676).
   Merge in the store's setRideWithDriver, after its stale-response guards,
   so startup, acceptance and both watchers use the same rule. Key the merge
   on (ride id, driver_id, vehicle_id), using 'legacy-active' only when the
   vehicle column is absent; explicit null is a distinct key. Retain prior
   critical display fields only for groups marked unresolved and only within
   that key. Replace successful or final groups, including legitimate nulls;
   replace unresolved markers with those from the fresh result. Keep
   contact and waypoint replacement behavior unchanged.
   On an observed key change, invalidate the old card's display fields before
   waiting for details; never merge across keys. A same-driver change from a
   vehicle ID to explicit null clears every old vehicle field, including the
   plate, and does not run the legacy active-vehicle lookup. Never copy a
   previous driver's plate, phone or name across a reassignment. Discard
   results after logout, selection change, cancellation or completion.
   Stop and release retry state on teardown.

## Acceptance and risk checks

| Scenario | Observable result |
| --- | --- |
| First vehicle or public profile request fails once | Name and plate recover on the next eligible poll, without reopening |
| Driver info fails while a history fallback returns a name | Card recovers the vehicle too |
| No vehicle, legacy row, empty profile, denied or missing RPC | No retry loop. Legacy lookup still follows 00713 |
| A second read is slower than a poll | One request in flight. Ride status continues to update |
| Detail read throws with no matching card, for either watcher | Retry on every tick without an attempt limit; recovery needs no foreground event |
| Secondary read fails beyond the former 21 s budget, app stays foreground, status polls succeed, then details become reachable | Both watchers keep retrying at the capped interval; name and plate recover on the next due poll without backgrounding |
| Persistent partial failure, background and foreground | Backoff remains capped at 30 s; foreground allows an immediate retry |
| Vehicle retry succeeds while profile fails, or the reverse, within the same key | Successful fields refresh; previously successful fields survive only the unresolved groups |
| Same driver changes vehicle ID to explicit null | Old plate and all vehicle fields clear immediately; no legacy lookup or late response restores them |
| Same-key successful read returns a legitimate null field | Null replaces the older non-null value |
| Late result after switching accounts, rides, driver or vehicle | No prior card or contact crosses the change |
| Terminal ride during retry | No new ride, dispatch, charge, duplicate acceptance feedback or lost rating |

Keep the same server RPCs and projections. Review areas are dispatch, access
and money because the shared service also calls notification and corporate
services. No change to fares, settlement, availability, permissions, native
dependencies, or migrations is proposed.

## Verification commands for the reviewer

Run against master with the repository's pinned dependencies.

```sh
pnpm --filter @tricigo/client exec vitest run src/hooks/__tests__/rideWatcher.test.ts
pnpm --filter @tricigo/api exec vitest run src/services/__tests__/ride.test.ts -t getRideWithDriver
git grep -n 'getRideWithDriver' -- apps/client/src/hooks/rideWatcher.ts apps/client/src/hooks/rideStatusEffects.ts
```

At 97b084b7 the first command passed 44 tests. The second passed all 19
selected tests. Neither suite covered the partial response described above.
Before shipping, repeat those checks with the new negative cases, run client
and API type checks and full tests, and verify recovery on an approved test
device. Recheck the review areas for the implementation diff.

## Plan review

Work ID tg170-partial-driver-details-plan. Claude's initial review was BLOCKED.
TG170-P1-01: step 4 and prolonged-outage/no-card acceptance cases preserve
unbounded recovery. TG170-P3-01: step 3 removes Retry-After.
TG170-P2-01: step 5 and merge/null acceptance cases define the store merge.
No runtime code in this branch. Re-review the revised plan before implementation.

## Implementation evidence

Branch `claude/tg-170-driver-details-recovery-7bq7m7` (also pushed to
`codex/tg-170-detail-recovery-plan`), after `git merge origin/master`
(7f1c119). No migration, RPC, projection or permission change.

What changed:

- `packages/api/src/services/ride.service.ts`: `getRideWithDriver` reads the
  assigned driver, the public profile and the vehicle through `settleRead`
  (a thrown client error becomes a transport failure) and marks
  `detail_unresolved` (`driver`, `profile`, `vehicle`) only for transport
  errors, status 0, 429, 5xx, PGRST000-003 and timeouts. A failed driver
  lookup marks all three, also when the history fallback gave a name.
  Denials, empty answers, missing RPCs and explicit null vehicles stay final.
  Contact and waypoint reads are unchanged.
- `apps/client/src/stores/ride.store.ts`: `setRideWithDriver` merges, after
  its existing guards, keyed on (ride, driver, vehicle; `none` for explicit
  null, `legacy-active` when the column is absent). It rejects an answer for
  another vehicle than the held ride. `updateRideFromRealtime` clears every
  vehicle field when the same driver changes vehicle (explicit null is final;
  a new id is marked unresolved).
- `apps/client/src/hooks/rideWatcher.ts`: `createDriverDetailRetry`, shared by
  both watchers: no matching card every tick (no limit); partial card after
  3, 6, 12, then every 30 s; foreground at once; one read in flight, never
  awaited by the status poll; answers dropped after a stop, account switch,
  ride, driver or vehicle change, or a terminal status.
- `rideStatusEffects.ts` needed no change: its acceptance read goes through
  the merging `setRideWithDriver`.

Base code (new tests only, implementation files reverted to 0c460f6 + master):

```
apps/client: vitest run src/hooks/__tests__/rideWatcherDetailRetry.test.ts src/stores/__tests__/rideDetailMerge.test.ts
  Tests  18 failed | 6 passed (24)   # the no-card and terminal controls pass, as today
packages/api: vitest run src/services/__tests__/ride.test.ts -t TG-170
  Tests  5 failed | 7 passed | 254 skipped (266)   # the final-answer controls pass
```

With the change:

```
pnpm --filter @tricigo/client exec vitest run              Test Files 201 passed, Tests 1973 passed
client watcher/effects/store/screen tests (rideWatcher*, rideStatusEffects, src/stores, src/screens incl. rideActive*)
                                                           Test Files 123 passed, Tests 1094 passed
pnpm --filter @tricigo/api exec vitest run                 Test Files 192 passed, Tests 3703 passed
pnpm --filter @tricigo/client check-types                  exit 0
pnpm --filter @tricigo/api check-types                     exit 0
eslint --config tools/lint-rules.config.mjs (touched files) 0 errors (8 pre-existing unused-disable warnings)
```

Not done: a real device on an unreliable connection, and the TG-13 screen
controls from #1562 (not on master yet).
