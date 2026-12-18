# TG-13 item 3 — Keeping both recent addresses

## Plan

Start at `fa0d993e`. The rider's [booking hook](../../../apps/client/src/hooks/useRide.ts) calls `recentAddressService.add` for pickup and drop-off in succession without waiting. The [local service](../../../apps/client/src/services/recentAddresses.ts) reads, filters and rewrites a single list. The repository's [same-place rule](../../../packages/utils/src/samePlace.ts) requires matching cleaned text and a distance of at most 50 m.

1. Exercise both adds without awaiting the first. Inspect persisted order and notes, including contention with invalid-row cleanup and a clear through the service. Check failed reads and writes separately.
2. Compare neighboring street numbers, repeated labels at different coordinates, alternative spellings and the ten-entry limit.
3. Log confirmed failures. Keep the fix local to the rider's recent-address service. Verify behavior with the original and changed service, existing consumer tests, types, lint, locale parity and the local PR gate.

Use only in-memory storage and fictional data. No booking, routing, profile, account, external storage cleanup, backend or driver changes. The service, utility imports, tests and documentation classify outside the sensitive review areas.
