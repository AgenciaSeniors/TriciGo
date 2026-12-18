# TG-122 · Evidence of the first implementation pass

Branch `claude/tg122-wallet-history-j94uyu`, from the plan commit `0eb329d`. 18 December 2026. No production database, Edge Function or external service was contacted. No migration was applied anywhere but the local rehearsal cluster.

## Product decisions still open (Eduardo)

Both are implemented with the plan's proposed values and can change before merge.

1. **Gift review threshold: 10,000 CUP.** One constant, `GIFT_REVIEW_THRESHOLD_CUP` in `packages/utils/src/ledger.ts`. An original peer gift at or above it gets a non-blocking "large amount" flag (`giftReviewReasons`). 9,999 does not flag, 10,000 does. The panel does not show the flag yet (section 3 is left).
2. **How "Este mes" counts.** `get_my_month_ride_value` (00778) counts the caller's rides as rider with status `completed` or `disputed` and `completed_at` inside the current America/Havana calendar month, half-open (from the first instant of the month up to, not including, the first instant of the next). Every payment method counts once, whole: cash, mixed, balance, split and company-paid. Canceled and unfinished rides do not count. The amount is the sum of stored `final_fare_cup` ("Valor de los viajes", the value of the rides, not personal spend), and it is null as soon as one of those rides has no stored fare, so the screen keeps the count and hides the amounts. Changing this means changing that function and the D1 to D4 checks of the rehearsal.

## What changed

| Commit | Content |
| --- | --- |
| `206c4bd` | `supabase/migrations/00778_wallet_history.sql` and `supabase/tests/00778/` (`run.sh`, `scaffold.sql`, `tests.sql`, `kinds.psv`) |
| `a6e11a5` | `packages/types/src/wallet.ts`, `packages/utils/src/{ledger,currency}.ts`, `packages/api/src/services/wallet.service.ts`, with their tests |

Money and access: the migration only creates three read functions (`SECURITY DEFINER`, `search_path = pg_catalog, pg_temp`, EXECUTE for `authenticated` only) and two helpers no client can run. No ledger, wallet, policy or table grant changes. The rehearsal checks that each personal read returns only the caller's own movements, refuses someone else's, a missing and a non-personal wallet with the same 42501 (admin, super_admin, operator and marketing included), and that direct reads and client write privileges stay as they were.

## Commands and results

Environment: Linux sandbox, Node from the repo, `corepack enable && pnpm install --frozen-lockfile` (exit 0), PostgreSQL 16.15 local cluster on 127.0.0.1:5433 as user `pgtest`. PostGIS is not installed; the 00778 rehearsal does not need it.

### SQL rehearsal

```
$ bash supabase/tests/00778/run.sh none
FAIL M0 get_my_wallet_movements, get_my_wallet_history_accounts and get_my_month_ride_value exist
exit 1

$ bash supabase/tests/00778/run.sh supabase/migrations/00778_wallet_history.sql
PASS
exit 0
```

The green run applies the migration twice, runs every check (M1 to M13, K0 and K1 over `kinds.psv`, D1 to D6), then a CRLF copy (same tests, same bodies) and three negative tests of the migration's own checks (anon allowed to run it, a wider `search_path`, a helper left runnable by clients): each stops the migration with its own message.

The first green attempt failed on a real bug that `CREATE` did not catch: `sum(bigint)` returns `numeric`, and the functions returned 42804 at run time. Fixed by summing the integer columns (`sum(integer)` is `bigint`).

Timing on the rehearsal data plus 100,000 synthetic entries on one wallet (local, warm): a page of 20 for "Todos" in about 0.19 s, the "Regalos" filter in about 0.72 s.

### TypeScript tests (red on the plan commit, green after)

```
$ cd packages/utils && npx vitest run src/__tests__/ledger.test.ts src/__tests__/currency.test.ts
red (before the implementation):   Test Files 2 failed (2)   Tests 33 failed | 112 passed (145)
green:                              Test Files 2 passed (2)   Tests 145 passed (145)

$ cd packages/api && npx vitest run src/services/__tests__/wallet.test.ts
red (before the implementation):   Test Files 1 failed (1)   Tests 9 failed | 13 passed (22)
green:                              Test Files 1 passed (1)   Tests 22 passed (22)

$ cd packages/utils && npx vitest run   ->  Test Files 112 passed (112)   Tests 2096 passed (2096)
$ cd packages/api && npx vitest run     ->  Test Files 190 passed (190)   Tests 3609 passed (3609)
```

### Type checks, i18n and whitespace

```
$ node node_modules/typescript/bin/tsc --noEmit -p packages/types   -> no output, exit 0
$ node node_modules/typescript/bin/tsc --noEmit -p packages/utils   -> no output, exit 0
$ node node_modules/typescript/bin/tsc --noEmit -p packages/api     -> no output, exit 0
$ node node_modules/typescript/bin/tsc --noEmit -p apps/web         -> no output, exit 0
$ node node_modules/typescript/bin/tsc --noEmit -p apps/admin       -> no output, exit 0
$ node node_modules/typescript/bin/tsc --noEmit -p apps/client      -> no output, exit 0
$ node node_modules/typescript/bin/tsc --noEmit -p apps/driver      -> no output, exit 0
$ node scripts/check-i18n-parity.mjs
✓ i18n parity: 5 namespace(s) × 2 locale(s), no missing translations
✓ quick-reply presets: every entry in QUICK_REPLIES has a locale entry for each role that sees it
✓ no duplicate keys shadowing each other
$ git diff --check   -> no output
```

No new user-facing copy keys were added in this pass (no screen changed), so the locale files are untouched. The Spanish server messages in 00778 use tú.

## For the coordinator

- Before release, compare the live `pg_policies`, `relrowsecurity`, table ACLs and `has_function_privilege` for anon, authenticated and service_role with the rehearsal scaffold, as the plan asks. The new functions are not granted to `service_role` on purpose (plan section 1: authenticated only).
- The CI "Migration rehearsal" check runs `supabase/tests/00778/run.sh` both ways.
- What is left of the plan is listed in its section 7.
