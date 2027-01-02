# TG-13 item 3 — Keeping both recent addresses

## Plan

Start at `fa0d993e`. The rider's [booking hook](../../../apps/client/src/hooks/useRide.ts) calls `recentAddressService.add` for pickup and drop-off in succession without waiting. The [local service](../../../apps/client/src/services/recentAddresses.ts) reads, filters and rewrites a single list. The repository's [same-place rule](../../../packages/utils/src/samePlace.ts) requires matching cleaned text and a distance of at most 50 m.

1. Exercise both adds without awaiting the first. Inspect persisted order and notes, including contention with invalid-row cleanup and a clear through the service. Check failed reads and writes separately.
2. Compare neighboring street numbers, repeated labels at different coordinates, alternative spellings and the ten-entry limit.
3. Log confirmed failures. Keep the fix local to the rider's recent-address service. Verify behavior with the original and changed service, existing consumer tests, types, lint, locale parity and the local PR gate.

Use only in-memory storage and fictional data. No booking, routing, profile, account, external storage cleanup, backend or driver changes. The service, utility imports, tests and documentation classify outside the sensitive review areas.

## Local evidence

The [ordering tests](../../../apps/client/src/services/__tests__/recentAddressOrder.test.ts) use the production service with an in-memory AsyncStorage substitute.

```sh
pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 recentAddressOrder recentAddresses.test
```

At `7647a0df`, six of nine new checks failed. The updated service passes all nine new cases and all nine existing cases. It queues operations on this key, including awaited repairs. The queue only covers calls through this service. Direct storage removal by the account and logout flows is outside its scope and needs its own integration review before distribution.

### TG-253 — Overlapping writes

1. Save two distant addresses with different notes without awaiting the first call. The original final list contained only the destination. Expect destination followed by pickup, each with its own note.
2. Repeat with twelve entries. Expect the newest ten in reverse order. Schedule a service clear after an add. The prior add must not undo the clear.
3. Delay the repair of an invalid row during a read. Start an add before the repair completes. Confirm the repaired list cannot erase the subsequent addition.

### TG-254 — Neighboring doors

Save two different house numbers eleven metres apart. The original list retained only the second. Both numbers and notes should remain. A cleaned equivalent name at the same location still replaces the old entry. The same name in two distant locations stays distinct.

### TG-258 — Failed local read

Save A, reject the next storage read and add B. The original service persisted B alone. A failed read now leaves the stored list alone and skips B. A later operation can try again. As before, the caller sees an empty list on a failed read.

## Device retest

Use a test build with fictional locations and separate notes. Verify both endpoints in Recents after reopening the app. Repeat with nearby doors and the same location under two labels. Use an instrumented storage adapter for the delayed and failed operations. Confirm that a later successful add still works and that the list is capped at ten. Record the device, app version, time, capture and round ID. Device tests and account transitions have not been run.
