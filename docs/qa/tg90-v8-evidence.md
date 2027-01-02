# TG-90 v8: evidence for B1, B2, B3 and R1 (cross-review pr1434-tg90-v6, round 1)

Base: 130360b70. The tests were committed first (ff88cc3) and run against the unchanged code.

## 1. Red on 130360b70 (tests of ff88cc3, code unchanged)

### B2 and B3, service (`packages/api`, `createRideLostAnswer.test.ts`)

B2: each case makes the first write save nothing (a missing RPC answers PGRST202, or the notes
columns are missing, PGRST204) and changes `stillConfirmed` while that answer is pending.
B3: a scheduled delivery whose `create_ride_with_delivery` committed but whose answer was lost.

```
$ cd packages/api && node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/createRideLostAnswer.test.ts --no-cache --maxWorkers=1
× create_ride_with_delivery missing: a schedule changed meanwhile saves nothing 8ms
× create_ride_with_stops missing: a schedule changed meanwhile saves nothing 2ms
× the notes columns missing: a schedule changed meanwhile saves nothing 2ms
× the same confirmation after a lost answer returns the original id: one whole delivery 19ms
× a lost answer alone is recovered inside the same call 14ms
× a refreshed fare on the retry is the same confirmation 9ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 6 ⎯⎯⎯⎯⎯⎯⎯
AssertionError: promise resolved "{ customer_id: 'user-1', …(29) }" instead of rejecting
AssertionError: promise resolved "{ …(30) }" instead of rejecting
AssertionError: promise resolved "{ …(28) }" instead of rejecting
AssertionError: expected '4e33ab6d-ef23-4f87-a3fb-c87465455333' to be '2c735734-f8ae-4a7f-8b49-09ca65190c09' // Object.is equality
NetworkError: Network request failed
AssertionError: expected '378f1ef1-8883-4a4e-9553-e6add03e6a33' to be '8ebe4811-abf1-480f-a7b8-10f035fa126f' // Object.is equality
Tests  6 failed | 34 passed (40)
```

### B1, the two web confirmations (GoTrue's `/auth/v1/user` held, then the hour changed or "Programar" off)

```
$ cd apps/web && node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/scheduleRideCaller.screen.test.tsx --no-cache --maxWorkers=1
× changing the hour sends nothing and asks to confirm again 1612ms
× turning "Programar" off sends nothing and asks to confirm again 506ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯
AssertionError: expected [ { method: 'POST', …(3) } ] to have a length of +0 but got 1
AssertionError: expected [ { method: 'POST', …(3) } ] to have a length of +0 but got 1
Test Files  1 failed (1)
Tests  2 failed | 1 passed (3)

$ cd apps/client && node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/scheduleRideWebBuildCaller.screen.test.tsx --no-cache --maxWorkers=1
× changing the hour sends nothing and asks to confirm again 634ms
× turning "Programar" off sends nothing and asks to confirm again 506ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯
AssertionError: expected [ { method: 'POST', …(3) } ] to have a length of +0 but got 1
AssertionError: expected [ { method: 'POST', …(3) } ] to have a length of +0 but got 1
Test Files  1 failed (1)
Tests  2 failed | 1 passed (3)
```

### R1, the old composite rehearsal with 00781 as it is in master and in production

```
$ git show 130360b:supabase/tests/00739/composite.sh > composite.sh   # with 00781 restored to master
$ bash supabase/tests/00739/composite.sh
FAIL 00781 (B, pass 2): ... ERROR:  00781: public.notify_offline_drivers_for_searching_rides() has an unknown body (md5 4cd079f1748e2e78648c2a8b4a64456b): re-read it from production and redo the patch
```

## 2. The fixes

- B1 (9832f50): `apps/client/app/(tabs)/index.tsx` (web build) and `apps/web/src/app/book/page.tsx`
  pass `stillConfirmed` to `createRide`. The app compares the schedule key (`later:<hour>` or `now`);
  /book uses its `stillCurrent()`, which includes the schedule generation. A changed schedule sets
  `common:schedule.changed_confirm_again` (already in es/en/pt) and `BOOKING_CHANGED` keeps the form.
- B2 (7270594): `createRide` asks `stillConfirmed` right before every write: the first one, the
  `create_ride_with_stops` call after a missing `create_ride_with_delivery`, the INSERT after a missing
  RPC, and the INSERT without notes after PGRST204. A refusal also drops the pending booking.
- B3 (7270594): a scheduled delivery gets a scheduled key (time plus the draft without its quote, the
  package details included) and a stable ride id. `create_ride_with_delivery` (00733) takes every key of
  `p_ride` that is a column of `rides`, so it takes the caller id; the stops get the booking's ids too.
  A lost answer is read back by id (`getRideById`), and a saved delivery from the atomic path counts
  as having its details and stops (`booking.atomic`); after the two-request fallback the details are
  read before writing them again. No SQL function was added.
- R1 (af063d5): `00781` restored byte for byte to `origin/master`. `00739` keeps all its md5 guards
  (it already knows the bodies 00781 leaves); only its header comment changed. `composite.sh` rehearses
  only the production order: 00769 and 00781 applied, then 00739 twice, then 00740 twice, and checks the
  final shared bodies (offer bb359cab, assign 71499ed4, notify 4cd079f1) before composite.sql.

## 3. Green

```
$ cd packages/api && node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/createRideLostAnswer.test.ts src/services/__tests__/scheduledRides.test.ts --no-cache --maxWorkers=1
Test Files  2 passed (2)
Tests  50 passed (50)
$ cd packages/api && node ../../node_modules/vitest/vitest.mjs run --no-cache
Test Files  197 passed (197)
Tests  3800 passed (3800)

$ cd apps/web && node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/scheduleRideCaller.screen.test.tsx src/screens/__tests__/scheduleRide.screen.test.tsx --no-cache --maxWorkers=1
Test Files  2 passed (2)
Tests  18 passed (18)

$ cd apps/client && node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/scheduleRideWebBuildCaller.screen.test.tsx src/screens/__tests__/scheduleRideWebBuild.screen.test.tsx src/screens/__tests__/scheduleRideExpoWeb.screen.test.tsx src/screens/__tests__/scheduleRideStaleDraft.screen.test.tsx src/screens/__tests__/scheduleRide.screen.test.tsx --no-cache --maxWorkers=1
Test Files  5 passed (5)
Tests  38 passed (38)

$ npx tsc --noEmit -p tsconfig.json   # packages/api, apps/web, apps/client: no errors
$ node scripts/check-i18n-parity.mjs
✓ i18n parity: 6 namespace(s) × 2 locale(s), no missing translations

Postgres 16.15, local cluster (no PostGIS needed by these scaffolds):
$ bash supabase/tests/00739/composite.sh
PASS
$ bash supabase/tests/00739/run.sh none
exit 1 (FAIL N9, W1, W2, W4 ...: the migration is needed)
$ bash supabase/tests/00739/run.sh supabase/migrations/00739_scheduled_rides_search_at_their_time.sql
PASS   (X5 runs composite.sh inside)
$ bash supabase/tests/00740/run.sh none
exit 1 (FAIL P2, W1, W2, W6 ...)
$ bash supabase/tests/00740/run.sh supabase/migrations/00740_scheduled_rides_search_early.sql
PASS
$ git diff --quiet origin/master -- supabase/migrations/00781_cargo_only_mode_and_bicycle_dispatch.sql && echo identical
identical
```
