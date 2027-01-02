# TG-111: an older USD/CUP read never overwrites a newer one in the cache

## Goal

`packages/api/src/services/exchange-rate.service.ts` keeps the USD/CUP rate in memory
(`cachedRate`, `cacheTimestamp`, `cachedRateConfirmed`, TTL 60 s). `readUsdCupRate()` reads
`exchange_rates`, then the admin's `exchange_rate_fallback_cup`, and calls `remember()`, which
always overwrites the cache, whatever order the reads finish in.

The cross-review of #1513 (round v4, R1, P2) reproduced it on master: two reads start with no
cache, the second resolves 1000, then the first resolves 970, and the cache keeps 970. The screens
already drop the older answer for their own state (each has its own counter), but the next read
inside the TTL serves 970 without asking the server. The same happens after `setManualRate(900)`
or `invalidateCache()` when a read that started before them finishes after them.

The rider wallet (app and web) shows `≈ $X USD` from this rate, so the stale value is visible.
This is the last open item of TG-111.

## Change

Only `packages/api/src/services/exchange-rate.service.ts` and a new test
`packages/api/src/services/__tests__/exchange-rate.test.ts`.

- Two module counters: `readSeq` (last read started) and `writtenSeq` (last read or write whose
  value the cache holds).
- `readUsdCupRate()` takes `const seq = ++readSeq` after the cache check, only when it goes to the
  server. `remember(rate, confirmed, at, seq)` writes the cache only when `seq > writtenSeq`, then
  sets `writtenSeq = seq`.
- `setManualRate()` (after the RPC succeeds) and `invalidateCache()` set `writtenSeq = ++readSeq`,
  so no read that started before them can write after them.
- Every call still returns to its caller what it read (rate and `confirmed`). Only what stays in
  the cache changes.

Not changed: the TTL, the order of the sources (exchange_rates, the admin setting, the last
confirmed rate, `DEFAULT_EXCHANGE_RATE`), `MIN_USD_CUP_RATE` / `MAX_USD_CUP_RATE`, the
`setManualRate` validation and RPC, and the signature of every exported function. No database,
Edge Function or screen change.

## Acceptance (new test file; it mocks `getSupabaseClient` like the other tests in that folder and
calls `invalidateCache()` in `beforeEach`)

1. Out of order: empty cache; read A is pending; read B resolves 800; A resolves 970. A third
   `getUsdCupRate()` inside the TTL returns 800 and makes no new query. A itself still returned 970
   to its caller.
2. The same with `getConfirmedUsdCupRate()`.
3. `setManualRate(900)` while a 970 read is pending: after it resolves, the next read (inside the
   TTL, no query) returns 900.
4. `invalidateCache()` while an old read is pending: that read does not refill the cache; the next
   read queries again.
5. In order, as today: A resolves 970; inside the TTL the next read returns 970 with no query;
   with the clock moved to exactly 60 000 ms later, read B queries again, returns 800 and keeps it
   (the read after it, inside the new TTL, returns 800 with no query).
6. Cases 1 to 4 fail on the code before the change (checked by restoring the service file).

## Risks

- A read that loses the race still answers its caller with its own value: same as today, and the
  screens already ignore an answer older than their latest request.
- A stale read never empties or downgrades the cache. The fallback "last confirmed rate" branch
  reads `cachedRate` when it resolves, so it can only return a value the cache holds.
- Module state is shared by tests in the same worker: the new test resets it with
  `invalidateCache()` in `beforeEach`.

## Validation

From `packages/api`:
`node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/exchange-rate.test.ts src/__tests__/accept-preflight.test.ts src/__tests__/driver-keepalive.test.ts src/services/__tests__/ride.test.ts src/services/__tests__/admin.test.ts --maxWorkers=1`
From the root: `node node_modules/typescript/bin/tsc --noEmit -p packages/api`, and eslint on the
two files. The client and web wallet suites (`walletTab`, `riderOfflineWallet`,
`walletRideLinks`, `currencyName`) mock the service and are run to confirm no expectation moves.

## Verification commands for the reviewer

- `grep -n "function remember\|function readUsdCupRate\|invalidateCache\|cachedRate = usdCupRate" packages/api/src/services/exchange-rate.service.ts`
  shows the three places that write the cache today, with no ordering check.
- `git grep -n "getConfirmedUsdCupRate\|invalidateCache\|getUsdCupRate" -- apps packages ':!packages/api/src/services/exchange-rate.service.ts'`
  lists the consumers; none depends on a late read overwriting the cache.
- From the root: `node node_modules/typescript/bin/tsc --noEmit -p packages/api` passes today.
- From `packages/api`: `node ../../node_modules/vitest/vitest.mjs run src/__tests__/accept-preflight.test.ts src/__tests__/driver-keepalive.test.ts --maxWorkers=1`
  passes today (consumers that must keep passing).

## Plan review

`tg111cache-plan`, round 1 (Codex): APROVADO_COM_RESSALVAS. No P0 or P1; it ran 425 existing
tests and the type check. R1 (P3): case 5 did not expire the cache, so B would have been served
from the TTL. Fixed above: case 5 moves a controlled clock to the expiry and checks that B queries
again and keeps its value.
