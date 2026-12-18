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
   cases to normal tests. Also exercise a guest ride, the transition to
   accepted, a delayed response and a vehicle change with the same driver.
2. At the API boundary, retain transient failures for the three critical reads.
   Use an optional, client-only field on the detail result in
   [RideWithDriver](../../../packages/types/src/ride.ts#L607) to identify
   unresolved reads (assigned driver, public profile or vehicle). No database
   column, persisted state, raw error text, contact data or analytics payload.
   Keep the base ride visible while retrying. Clear a flag on success.
   A successful user fallback supersedes a failed direct read. A historical
   name from the past-driver fallback alone cannot satisfy a failed active
   driver lookup that also prevented the vehicle read.
3. Accept transport failures, timeouts, HTTP 429 and 5xx as retryable.
   Respect an available Retry-After value. Empty success, no assignment,
   legitimate null fields, authorization denials and unsupported RPCs are
   final for this snapshot. Leave contact and waypoint failure behavior
   unchanged. No wider data access or new contact fallback.
4. Share one eligibility rule across both watchers. Use the existing poll
   and foreground checks, with a single in-flight request per assignment.
   A proposed budget is three extra reads on eligible ticks after 3, 6 and
   12 seconds of delay, then stop until foreground, restored connectivity
   or a new assignment. Do not reset the budget for unrelated timestamp
   updates. Do not add a second timer or delay the status poll.
5. Bind outstanding requests to the session, ride, driver and vehicle,
   distinguishing a missing vehicle column from explicit null. Recheck
   identity, version, status, mounted state and selection before committing
   any answer. Keep the [store's stale response guards](../../../apps/client/src/stores/ride.store.ts#L676).
   Prefer fresh successful fields for the same assignment. Never copy a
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
| Persistent outage, background and foreground | Retry budget holds. Foreground allows recovery |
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

Work ID tg170-partial-driver-details-plan. Independent plan review pending.
No runtime code in this branch. Resolve review findings before implementation.
