# TG-167 implementation and validation evidence

Status: application implementation prepared and locally verified. Database validation is blocked;
this is **not ready for rollout or merge**. No migration was applied and no commit, push or PR was made.

## Implementation by plan step

| Step | File | Change |
| --- | --- | --- |
| 1 | `supabase/migrations/00774_ride_exchange_rate.sql` | Invoker BEFORE INSERT trigger replaces incoming FX with fresh server FX or NULL, catches only optional lookup failures, checks 100 through 5000, revokes direct execution and sorts before version assignment. |
| 1 | `supabase/tests/00774/run.sh` | Runner copied from `_template`; applies the migration twice and preserves infrastructure failure exit codes. |
| 1 | `supabase/tests/00774/scaffold.sql` | Reuses 00773 RLS and invoker booking scaffolding, 00466 fresh reader, existing delivery and stop RPCs, and labelled dispatch, zone, version and stop-pricing stand-ins. Keeps the unresolved live fingerprint guard. |
| 1 | `supabase/tests/00774/snapshot-bodies.sql` | Unmodified estimate writer from 00725 and trigger wrapper from 00628; the rehearsal checks actual estimate rows, including replacement after stops. |
| 1 | `supabase/tests/00774/tests.sql` | Direct, delivery, stop and unpriced recurring inserts; omitted/NULL/client FX; valid, missing, stale, invalid and throwing sources; real 300 and 520; snapshot agreement, RLS, fare rejection, privileges and trigger order. |
| 1, 3 | `packages/api/src/services/ride.service.ts` | Removes all booking FX reads and payload fields; snapshots the returned/recovered row's nullable rate; bounds shared quote reads to one second and immediately evicts unavailable dedupe results. CUP/TRC calculation is unchanged. |
| 1 | `packages/api/src/services/__tests__/createRideLostAnswer.test.ts` | Keeps server-owned 970 and NULL through lost responses, later FX changes and recovery without duplicating the ride, stops or surcharge. |
| 1 | `packages/api/src/services/__tests__/create-ride-offline.test.ts` | Updates the FX double to distinguish legacy and confirmed reads. |
| 1, 3 | `packages/api/src/__tests__/ride.integration.test.ts` | Updates the confirmed quote-rate double. |
| 1, 3 | `packages/api/src/services/__tests__/ride.test.ts` | Tests all booking payloads and secondary snapshots, cold booking with a hung legacy source, missing RPC/notes retries, nullable/deferred quotes, parallel reads, retry, immutability, stops, zone minimum and insurance parity. |
| 2, 3 | `packages/api/src/services/exchange-rate.service.ts` | Adds uncached fresh RPC reader and nullable service conversions; leaves legacy getter and TG-111 cache ordering intact. |
| 2, 3 | `packages/api/src/services/_optional-rate.ts` | Shared bounded optional-read helper. Timed-out reads cannot resume a save or change an issued quote; timers are cleared. |
| 2 | `packages/api/src/services/admin.service.ts` | One fresh lookup per price payload, five-second read deadline, `FX_UNAVAILABLE` before any price mutation, exact unrounded USD anchors and zero preservation. |
| 2 | `packages/api/src/services/__tests__/admin.test.ts` | Covers all three saves, zero/waiting/subsets, invalid/rejected/deferred FX, no late mutation, explicit retry and FX-independent metadata/toggles. |
| 2, 3 | `packages/api/src/services/__tests__/exchange-rate.test.ts` | Fresh RPC cache isolation and validation, configured/last-confirmed sources, unavailable conversions, rounding and zero; preserves existing TG-111 ordering tests. |
| 2 | `apps/admin/src/app/settings/pricing/page.tsx` | Trims unchanged price fields; localized FX failure keeps edit/create drafts and releases busy state. |
| 2 | `apps/admin/src/app/settings/service-types/page.tsx` | Trims unchanged price fields and preserves drafts after localized FX failure. |
| 2 | `packages/i18n/src/locales/es/admin.json` | Cuban Spanish `pricing.rate_unavailable`. |
| 2 | `packages/i18n/src/locales/en/admin.json` | English `pricing.rate_unavailable`. |
| 2 | `packages/i18n/src/locales/pt/admin.json` | Portuguese `pricing.rate_unavailable`. |
| 2 | `apps/admin/src/screens/__tests__/confirmedRate.screen.test.tsx` | Real services over captured HTTP: both editors, create, retained drafts, zero writes on failure, explicit retry, name-only edit and direct three-locale assertions. |
| 3 | `packages/types/src/pricing.ts` | Makes estimate FX explicitly nullable. |
| 3 | `apps/client/app/(tabs)/index.tsx` | Guards all four quote conversion sites, including the Expo web 300 fallback. |
| 3 | `apps/web/src/app/book/page.tsx` | Narrows nullable quote FX before formatting USD. |
| 3, 4, 5 | `packages/utils/src/currency.ts` | Shared positive finite rate type guard used before optional conversions and formatters. |
| 4 | `packages/utils/src/useWalletExchangeRate.ts` | Account-scoped optional FX, independent of wallet requests; ignores old/unmounted/previous-account replies and keeps the last confirmed rate after transient failure. |
| 4 | `packages/utils/src/index.ts` | Exports the shared wallet hook. React hooks were already exported by this package; no dependency was added. |
| 4 | `apps/client/app/(tabs)/wallet.tsx` | Nullable independent native/Expo web FX; guards transaction captions, USD-mode CUP subtitle and recharge credit/rate together; preserves migration-rate precedence and USD charge/fee behavior. |
| 4 | `apps/driver/app/(tabs)/wallet.tsx` | Independent nullable confirmed FX; omits the balance equivalent and protected-value caption until usable. |
| 4 | `apps/web/src/app/wallet/page.tsx` | Nullable balance, monthly and transaction equivalents; preserves migration-rate precedence and unchanged-value FX rows. |
| 5 | `apps/client/app/(tabs)/rides.tsx` | Converts history rows only with their own usable stored rate, preserving charged amounts and tips. |
| 5 | `apps/client/app/ride/[id].tsx` | Omits only missing-rate USD captions and preserves settled split totals. |
| 5 | `apps/driver/app/(tabs)/trips.tsx` | Guards non-paid-trip USD captions and preserves paid-trip earnings and charged CUP. |
| 5 | `apps/web/src/app/rides/[id]/page.tsx` | Guards stored-rate USD and rate label; preserves TRC without a dangling separator and settled split totals. |
| 3, 4, 5 | `apps/client/src/screens/__tests__/confirmedRate.screen.test.tsx` | Native/Expo web wallets and quotes, pending and recovering FX, account changes, recharge preview, stored USD/migration rate, paired history rows, detail and split controls. |
| 4, 5 | `apps/driver/src/screens/__tests__/confirmedRate.screen.test.tsx` | Missing/pending/reordered FX, protected-balance semantics and non-paid history captions. Existing paid-trip controls also pass. |
| 3, 4, 5 | `apps/web/src/screens/__tests__/confirmedRate.screen.test.tsx` | Monthly totals and transactions, pending FX, migration precedence, unchanged FX rows, historical rates, split controls and booking eligibility without FX. |
| Evidence | `docs/superpowers/plans/2026-12-14-tg167-implementation-evidence.md` | File mapping, executed validation, baseline failures and unresolved database prerequisites. |

## Executed application checks

All commands below were run from the indicated package. They are targeted files, not whole-repository suites.

```sh
# packages/api: Test Files 6 passed (6); Tests 433 passed (433)
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/exchange-rate.test.ts src/services/__tests__/admin.test.ts src/services/__tests__/ride.test.ts src/services/__tests__/createRideLostAnswer.test.ts src/services/__tests__/create-ride-offline.test.ts src/__tests__/ride.integration.test.ts --maxWorkers=1

# apps/admin: Test Files 1 passed (1); Tests 5 passed (5)
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/confirmedRate.screen.test.tsx

# apps/client: Test Files 6 passed (6); Tests 120 passed (120)
node ../../node_modules/vitest/vitest.mjs run --project screens src/screens/__tests__/confirmedRate.screen.test.tsx src/screens/__tests__/walletTab.screen.test.tsx src/screens/__tests__/riderOfflineWallet.screen.test.tsx src/screens/__tests__/bookingSheetTg106.screen.test.tsx src/screens/__tests__/zoneMinimumExpoWeb.screen.test.tsx src/screens/__tests__/rideDetail.screen.test.tsx

# apps/driver: Test Files 3 passed (3); Tests 29 passed (29)
node ../../node_modules/vitest/vitest.mjs run --project screens src/screens/__tests__/confirmedRate.screen.test.tsx src/screens/__tests__/wallet.screen.test.tsx src/screens/__tests__/tripsCardGrouping.screen.test.tsx

# apps/web: Test Files 4 passed (4); Tests 28 passed (28)
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/confirmedRate.screen.test.tsx src/screens/__tests__/walletRideLinks.screen.test.tsx src/screens/__tests__/rideDetailTrail.screen.test.tsx src/screens/__tests__/bookWalletShort.screen.test.tsx
```

Total: **615 passing cases in 20 targeted test files**, including **78 newly added cases**.

From the root, these all exited 0 with no type errors:

```sh
node node_modules/typescript/bin/tsc --noEmit -p packages/api
node node_modules/typescript/bin/tsc --noEmit -p packages/utils
node node_modules/typescript/bin/tsc --noEmit -p packages/types
node node_modules/typescript/bin/tsc --noEmit -p apps/admin
node node_modules/typescript/bin/tsc --noEmit -p apps/client
node node_modules/typescript/bin/tsc --noEmit -p apps/driver
node node_modules/typescript/bin/tsc --noEmit -p apps/web
```

ESLint against the changed/new TS and TSX paths with
`node node_modules/eslint/bin/eslint.js --config tools/lint-rules.config.mjs <changed paths>`:
**0 errors, 24 existing warnings**. No new hook warning remains.

`node scripts/check-i18n-parity.mjs`: all namespace/locale, quick-reply and duplicate-key checks passed.
`git diff --check`: exited 0. Working-tree area detection with `--stdin` identifies access,
dispatch, money and schema. The default committed-range command does not include uncommitted work.

## Observed failures against origin/master

The changed implementation files were backed up, temporarily replaced byte-for-byte with
`git show origin/master:<path>`, and restored in a `finally` block after the runs. New tests
and distinguishable legacy/confirmed doubles stayed in place. No branch or index operation
was used. The baseline selection was `-t 'TG-167 (?!uncached)' --maxWorkers=1`.

| Group | Observed failing new cases | Examples of the failing behavior |
| --- | ---: | --- |
| API | 23 | Price saves succeeded without fresh confirmation; anchors used 680 instead of 970; ride payloads included 300; recovered NULL snapshots were refilled; absent quote FX returned 300; unavailable conversions produced 1.87 or 504400. |
| Admin | 5 | Failed confirmation still saved/closed drafts; name-only edit sent prices; locale key absent. |
| Client | 11 | Native/Expo web fabricated transaction captions; pending FX blocked data; old-account reply replaced Expo web FX; history invented USD; native quote returned 520; Expo web quote showed a synthetic equivalent. |
| Driver | 6 | Missing FX valued balances at 520; pending FX blocked CUP; late older reply won; invalid/null historical rates produced captions. |
| Web | 7 | Monthly/transaction captions used initial 520; historical totals invented USD; absent quote FX displayed USD. |
| Total | **52** | Behavioral assertions, not missing mock methods or compilation failures. |

The 17 uncached-reader contract cases exercise a newly introduced method, so they are not
counted as baseline regression failures. Existing and new valid-rate, migration-rate, split,
rounding and zero cases serve as positive controls. Two added split controls passed with the
implementation; they are not counted as baseline failures.

## Database blockers and checks to run outside this sandbox

The repository's 00466 function bodies do not hash to the live fingerprints quoted by the plan:

| Reader | Repository LF `md5(prosrc)` | Plan's live fingerprint |
| --- | --- | --- |
| `get_fresh_exchange_rate()` | `3bf41cb1ad9aec2a6c8691a0432dffa1` | `d693ecd2ee205bb782a486e2e8b9c7` |
| `get_current_exchange_rate()` | `c50bf3dfaeba8152ba9b1f6e3aed30c4` | `7377e83a3477419ad6c3897dca8a2835` |

Neither CRLF normalization nor trimming explained the difference. The coordinator was asked
for the authorized live body or confirmation of the exact rehearsal source. The scaffold
retains the supplied live fingerprint as a blocking assertion; it will refuse its copied
body until this discrepancy is resolved. Neither global accessor was changed.

Actual attempt:

```text
$ bash supabase/tests/00774/run.sh none
supabase/tests/00774/run.sh: line 30: /usr/lib/postgresql/16/bin/psql: No such file or directory
could not create rehearsal_00774
exit 2
```

There is no available `psql` binary. The installed Docker client has no running daemon.
This is an infrastructure failure, **not an observed RED assertion**. The GREEN run was
not attempted against the same unavailable runtime. `bash -n supabase/tests/00774/run.sh`
passed, but SQL behavior, idempotence and grants have not been executed here.

After resolving the source fingerprint, use disposable Postgres 17 with PostGIS and the
template's `PGBIN`/`PGHOST`/`PGPORT`/`PGUSER` parameters:

```sh
bash supabase/tests/00774/run.sh none
# Required: exit 1 with behavioral FAIL assertions, not exit 2.
bash supabase/tests/00774/run.sh supabase/migrations/00774_ride_exchange_rate.sql
# Required: exit 0, PASS; the runner applies the file twice.
```

The rehearsal uses actual delivery/stop RPC and estimate-writer bodies. Its recurring case
mirrors the enabled scheduler's unpriced owner insert; it does not run the scheduler or cron.
Dispatch, zone geometry, fare rejection and version assignment have explicit local stand-ins.
These limits must remain visible when reviewing the database evidence.

## Scope intentionally left unchanged

- Completion-time NULL replacement, settlement, ledger writes and wallet revaluation: explicitly
  excluded by the coordinator's decisions and the reviewed plan.
- Legacy TropiPay payment-link fallback: excluded by the production usage decision; remains a
  separate risk if that route is re-enabled.
- Global `get_current_exchange_rate()`, FX sync and pricing recomputation: excluded by the plan.
- Legacy `getUsdCupRate()` and its cache contract: retained for TG-111 tests; no production
  caller under apps/packages uses it for a conversion, display or write.
- Historical backfill: source provenance cannot be inferred from equality to 300 or 520.
- Production application, deployment, commits, pushes and PRs: prohibited in this worktree task.
- Independent code review: left to the coordinator after committing the final changes, as
  cross-review requires committed input and this task forbids commits.
