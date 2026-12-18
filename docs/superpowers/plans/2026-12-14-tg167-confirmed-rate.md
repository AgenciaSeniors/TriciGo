# TG-167: confirmed USD/CUP rates for admin prices and ride booking

## Goal

Save USD price anchors only when the server can confirm the rate. Let a rider get a CUP quote
and book even when no USD equivalent is available. Give the database ownership of the rate at
insertion so direct bookings, deliveries, stops and older clients follow the same rule.

Draft against `origin/master` at `0484c361`. One proposed implementation PR, after plan review.
This document contains no migration. The scope ends at creation and display. It does not change
the fare formula, settlement, ledger, FX sync, wallet revaluation or payment authorization.

## Acceptance

1. A price save reads a fresh current rate once. With no usable answer, nothing in that save
   reaches either price table. The admin keeps the draft, sees why and can retry. A request
   without price fields makes no FX request.
2. A quote with no confirmed rate has `exchange_rate_usd_cup: null`. Its CUP and TRC amounts,
   ranges, insurance, stops, zone minimum and booking eligibility match the same quote with FX.
   A pending FX request cannot hold a quote indefinitely. Creating a ride requires no client FX
   request, even on a cold start.
3. The server records a fresh current rate or SQL NULL when the ride is inserted. An incoming
   number cannot override it. Any estimate snapshot agrees with the returned ride. Recovering a
   booking preserves its rate, including null, without repricing or a second ride.
4. No app displays a made-up conversion, even for one frame. Omit just the dependent line while
   the rate is unknown. Preserve original amounts, legitimate zero amounts, stored USD cents,
   split totals and protected-balance semantics. A real rate of 520 or 300 is valid. Test the
   source of the number, never blacklist its value.
5. No production caller under `apps/` or `packages/` uses `getUsdCupRate()` for a conversion,
   display or write. Keep the legacy getter and its TG-111 cache contract isolated and tested.

## Coordinator decisions (2026-12-14)

Production facts, read once and read-only on 2026-12-14 (about 00:50 UTC):

- `get_fresh_exchange_rate()` and `get_current_exchange_rate()` both exist, both
  `SECURITY INVOKER`, and both answer 970 right now. Live `md5(prosrc)`:
  `d693ecd2ee205bb782a486e2e8e8b9c7` (fresh) and `7377e83a3477419ad6c3897dca8a2835` (current).
  The implementation compares these with the repository bodies before relying on them.
- The fallback is not hypothetical. In the last 90 days, 3 rides stored exactly 520
  (2026-10-06 to 2026-11-24) and 37 stored NULL (2026-11-16 to 2026-12-13); the other rides
  of the last 30 days stored real rates between 915 and 985.
- `rides` has these BEFORE INSERT triggers today (they fire in name order):
  `rides_enforce_active_city`, `rides_fare_raise_insert_reset`, `rides_guest_booking_validate`,
  `rides_moto_deportiva_guard`, `rides_normalize_scheduling`, `rides_promo_grant`,
  `rides_scheduled_limit`, `rides_set_vehicle`, `rides_signup_promo`, `rides_sync_coords_trg`,
  `rides_validate_promo_discount`, `trg_enforce_one_active_ride_per_customer`,
  `trg_rides_address_backstop`, `trg_rides_rate_limit`, `trg_rides_validate_corporate`,
  `trg_rides_validate_estimated_fare`, `trg_rides_validate_insurance`, `zz_rides_version`.
  AFTER INSERT: `audit_rides`, `rides_create_estimate_snapshot`, `trg_on_ride_insert_dispatch`,
  `trg_rides_learn_poi_picks`. The new trigger's name must sort before `zz_rides_version`.
- No ride used TropiPay in the last 90 days, so `create-ride-payment-link`'s 520 for that
  legacy route stays out of scope (named in Risks only).
- Migration numbers: master ends at `00773`; the open PRs reach `00740`. The proposed number
  is `00774`, re-checked against master, open PRs and production right before it is applied.

Decisions:

1. **No-fail first.** The trigger may never make a ride insert fail: any error in the optional
   rate lookup leaves `exchange_rate_usd_cup` NULL and the insert continues. Unrelated errors
   from other triggers stay as they are.
2. One implementation PR, as proposed. The migration is applied (md5 of the live bodies,
   rehearsal with ROLLBACK, apply, verify) before the app code merges; the app already stores
   NULL safely before that.
3. The completion-time fallback (a NULL booking rate replaced by the current rate at
   completion) is not changed here; it is a separate settlement question.

## Evidence on master

### Rate sources and repository history

- `packages/utils/src/currency.ts:13` defines 520. In
  `packages/api/src/services/exchange-rate.service.ts:7,17-32,45-73,161-203,211-225` the two
  getters share a 60 s cache. The reader tries the current `exchange_rates.usd_cup_rate`, then
  `platform_config.exchange_rate_fallback_cup`, then the last confirmed in-memory value, even
  after expiry. Ordinary read failures are caught internally. Only the legacy getter exposes
  the final built-in 520. The confirmed getter skips a cached constant and returns null if
  nothing has ever been read. A failed refresh can renew the last known rate. Confirmation
  alone gives no age guarantee.
- Preserve the order of successful reads, manual writes and invalidations
  (`exchange-rate.service.ts:119-123,153-158,205-225`). A local fallback cannot displace a
  newer server write or prevent a pending success. Each caller can still receive its own older
  answer. See `docs/superpowers/plans/2026-12-14-tg-111-rate-cache-order.md:23-36,56-61`
  and the screen pattern in `apps/client/src/hooks/useConfirmedUsdCupRate.ts:15-46`.
- `docs/qa/bugs-rondas.md:947` records the same 5,456 TRC showing as $5.77 and $10.49 on
  different rides. `docs/WEB_CLIENT_PARITY.md:337` documents migration-rate precedence for
  transaction captions. `docs/WEB_CLIENT_TECHNICAL_REFERENCE.md:537` describes the creation
  snapshot. `docs/review/money.md:28-29` requires real rates.
- `CLAUDE.md:5572-5576` identifies USD anchors as the source of future CUP prices and the
  service minimum as a booking floor. `CLAUDE.md:5379-5383` explains why the server checks
  fares. Wallet anchors are a separate ledger concern (`CLAUDE.md:4985`).
  `docs/AUDIT_2026-06-20_FINDINGS.md:58-59` explains the impact of a rate typo. Migration
  `00445_exchange_rate_sanity_bound.sql:21-25` bounds stored rates to 100 through 5,000.
- `CLAUDE.md:4255-4275` records the frozen feed, watchdog and prohibition on loosening FX
  controls. Its note about hardcoded payment windows is historical. The current payment path
  uses `supabase/functions/create-netopia-payment-intent/index.ts:455-465` and
  `supabase/functions/_shared/fx-freshness.ts:24-27,62-69`. Keep that separate from previews.

### Complete caller inventory

Paths in the first four rows are relative to `packages/api/src/services/`. The seven calls
below include the two within the service. The remaining rows cover constant initializers,
imports and historical fallbacks. Comments alone are identified separately.

| File and lines | What happens today when FX cannot be read | Decision |
| --- | --- | --- |
| `admin.service.ts:130-158,783-799,816-851` | **Writes money.** `withUsdAnchors` divides CUP by the last value or 520. A thrown error or nonpositive value returns the CUP payload unchanged and still writes. | Require a fresh server answer for every save containing a mapped numeric field, including zero. Reject the whole save otherwise. |
| `ride.service.ts:726,741-777,990-1001,1021-1049` | **Quote and display.** The shared read normally resolves to the last value or 520. Only a rejected promise activates 300. A slow promise stalls the parallel block. | Bound the confirmed read and return nullable FX. Keep CUP and TRC independent. |
| `ride.service.ts:1131-1156,1198-1200,1417-1429,1484-1503` | **Writes a financial snapshot.** A new ride or a recovered null gets the legacy rate. An unexpected rejection aborts booking. The local value also goes into a best-effort estimate insert. | Remove the read and the incoming rate field. Use the returned or recovered row for the secondary snapshot. |
| `exchange-rate.service.ts:126-148` | **Conversions only.** `trcToUsd` divides and rounds to cents, `usdToTrc` multiplies and rounds to whole units. Both can compute with 520. No app or package calls these service methods today. The similarly named pure utilities take an explicit rate. | Both methods return `Promise<number \| null>` from the confirmed reader. Missing or rejected FX gives null. Preserve rounding and a true zero. |
| `apps/driver/app/(tabs)/wallet.tsx:43,110,145-151,508-515,629` | **Display.** Initial 520, legacy read and explicit 520 on rejection can all value the balance. | Nullable confirmed rate. Omit the approximate balance line until known. |
| `apps/client/app/(tabs)/wallet.tsx:26,149,201,219-228,545-546,588-599,2026-2028` | **Expo web display.** A rejection leaves initial 520 in place. A resolved 520 also prices transaction captions without a migration rate. | Nullable confirmed rate. Keep a valid stored migration rate for these captions. |
| Same file `:679,825-827,892-909,1327-1328,1386-1397,1464-1486,1934-1955` | **Native display.** The current CUP balance line already waits for confirmation. Transaction captions, the legacy USD balance's CUP subtitle and the recharge credit preview can still use initial 520. The intent sends the entered USD at `:1112-1116`. | Remove the initializer. Guard each conversion, keeping valid migration FX only where already used. Hide the credit and rate together. Keep the USD charge, fee, limits and intent unchanged. |
| `apps/web/src/app/wallet/page.tsx:12,198-222,914-923,1034-1051` | **Next.js display.** The balance line is guarded. Monthly spend, average and transaction captions can use initial 520 while loading or after failure. | Use the nullable confirmed state everywhere. Keep migration precedence for transactions and the special unchanged-value text on FX rows. |
| `apps/client/app/(tabs)/rides.tsx:11,729-730,853-857` and `apps/client/app/ride/[id].tsx:20,470-475` | **History and detail.** A missing ride rate gives a CUP fare a synthetic USD equivalent at 520. | Use only the stored ride rate. Keep the split branch and tip. |
| `apps/driver/app/(tabs)/trips.tsx:36,275-280,381-435` | **History.** Computes USD with 520 on null. Only the non-paid branch renders that caption. | Guard that branch. Preserve the paid trip's net and charged CUP figures. |
| `apps/web/src/app/rides/[id]/page.tsx:11,675-689` | **Detail.** The non-split total falls back to 520 even when the rate label is absent. | Guard USD and the rate label together. Keep TRC without a dangling separator. |

`apps/driver/src/hooks/useRechargeRate.ts:16` mentions the legacy getter only in a warning.
Lines 31-44 already check the current row and expiry. The other comment-only references are
`exchange-rate.service.ts:20,29,59`, the client wallet at 826 and the web wallet at 199.
The 520 placeholder in `apps/admin/src/app/settings/exchange-rate/page.tsx:171` is an input
example. That page reads the current row via `admin.service.ts:1835-1836`.

### What the 300 does

`getFareEstimate` delegates to `getLocalFareEstimate` (`ride.service.ts:655,1072-1080`).
The deduplicated rate feeds `calculateFareRange` and the estimate's rate field.
`packages/utils/src/fareCalculator.ts:229-252` calculates the CUP bounds from variance and
surge, copies them 1:1 to TRC and divides each by FX for the rounded USD bounds. The service
returns only the CUP and TRC bounds. The USD bounds are discarded. The total and insurance
use `cupToTrc` independently (`ride.service.ts:990-1014`, `packages/utils/src/currency.ts:315`).
Booking reads FX again today. It does not promote the estimate's 300 to the ride.

There is a second 300 in the Expo web quote at `apps/client/app/(tabs)/index.tsx:1971`.
Native paths at `:5155-5156,5636-5638,5655-5657` and Next.js at
`apps/web/src/app/book/page.tsx:1960-1961` need null-safe narrowing before division or formatting.

### What is persisted

**Admin.** The mapped fields are base, per km, per minute, minimum and waiting minute for
`service_type_configs`. The pricing rule create and edit types expose the first four.
Each supplied CUP value and its unrounded quotient in the corresponding `*_usd` column go
in one request. With a true rate of 1,000, saving 1,040 CUP at a fabricated 520 stores
2 USD instead of 1.04. A later recompute at 1,000 sets 2,000 CUP. Skipping only the USD part
can restore an old price. See `supabase/migrations/00441_usd_anchored_pricing.sql:36-51,194-221`
and `00725_zone_fare_minimums.sql:677-714`. The latter also has its own last-resort 520 at
690 and a zone trigger at 184. These are separate SQL conversions outside the panel save.

The panel warns about anchoring at `apps/admin/src/app/settings/pricing/page.tsx:353-357`
but treats a synthetic or CUP-only save as success. It reloads and closes the form. Real
failures show generic save or create errors (`:222-237,259-295` and
`apps/admin/src/app/settings/service-types/page.tsx:76-95`). Both editors prefill prices
(`:198-206` in pricing and `:53-61` in service types). A name-only or schedule-only edit can
thus send unchanged prices. Send only changed price fields on edits. Keep active toggles
independent of FX and always include required prices on creation.

**Ride.** All migration references below are under `supabase/migrations/`.

1. `00017_exchange_rate_billing.sql:7-33,79,95-97` defines the current row, original seed
   and nullable ride and snapshot columns. `packages/types/src/ride.ts:167,356` agrees.
   `ride.service.ts:1188-1200,1250-1269,1282-1310` supplies the same row to direct INSERT,
   `create_ride_with_delivery` and `create_ride_with_stops`, including missing-RPC fallbacks.
   The latest definitions in `00733_create_ride_with_delivery.sql:102-116,189-191` and
   `00773_create_ride_with_stops.sql:91-105,136-138` insert the JSON keys as the caller
   and return the row. Neither supplies FX. The separate recurring writer in
   `00435_round7_fleet_sched_hardening.sql:195-205` omits FX. Its later flag and time-zone
   changes are in `00655_ride_side_writes_guards.sql:125-150` and `00670_cuba_kept_summer_time.sql:67`.
2. No booking-time override was found. `00725_zone_fare_minimums.sql:324-452` checks the
   fare. The AFTER INSERT trigger in `00299_pricing_strict_parity.sql:183-187` calls the
   wrapper in `00628_support_assisted_matching.sql:312-326`. The latest writer in
   `00725_zone_fare_minimums.sql:454-492,544-582` copies the ride's rate on insert and
   replacement. It skips unpriced rows and missing services. The wrapper warns on failure.
   This is independent of the API's best-effort second write.
3. `00466_exchange_rate_freshness_guard.sql:29-70` changed the old fallback setting and
   makes `get_current_exchange_rate()` try current, latest by `fetched_at`, configured rate,
   then literal **640**. It cannot certify provenance. Sync also maintains the setting
   (`supabase/functions/sync-exchange-rate/index.ts:326-330`). Use the existing
   `get_fresh_exchange_rate()` at `:75-109` of 00466 for writes. It requires a current row
   with a timestamp and checks the configured age (default 24 hours). It returns null on
   missing or stale data. Do not change either global accessor or the revaluation policy.
4. A null booking rate does **not** guarantee a null completed ride. The completion path
   coalesces to `get_current_exchange_rate()` and writes the result to both ride and final
   snapshot (`00537_sync_far_pin_override_and_server_distance.sql:528-532,582,614-620`,
   `00678_final_snapshot_before_completion.sql:80-93`, `supabase/tests/00744/live-bodies.sql:205-209,262-277`).
   `00744_ride_real_duration.sql:144` patches duration. The conversion in
   `00379_cup_to_trc_centavos_1to1.sql:39-48` ignores FX. A missing booking rate therefore
   need not stop a CUP ride. The completion-time fallback remains a separate risk below.

## Files and implementation order

Write each regression first on unchanged master and capture the failing assertion. Keep the
following steps in one PR. The database change below is a proposal for implementation only.
Obtain the migration number and verified definitions before writing SQL.

1. **Server ownership and booking.** Propose `supabase/migrations/<number>_ride_exchange_rate.sql`
   and `supabase/tests/<number>/` from `_template`. Add a narrow BEFORE INSERT trigger on
   `rides` that always replaces the supplied FX field with the fresh server value or NULL,
   including old clients, delivery, stops and recurring inserts. Use the existing reader,
   check the 100 to 5,000 band, and treat a malformed FX setting as unavailable. Scope any
   error handling to the optional lookup. Keep unrelated errors, access checks and cancellation
   visible. Use a fixed search path, invoker rights with verified read access, no callable new
   RPC, no new table and idempotent DDL. Verify trigger order and privileges in rehearsal.
   Keep `zz_rides_version` last (`00731_ride_version.sql:21,98-99`).
   Do not change the ride's other fields or write a later UPDATE.
   In `ride.service.ts` omit FX from every new row. Use `rideData.exchange_rate_usd_cup ?? null`
   at 1500 for both recovery paths (`:1134,1312-1317,1417`). The projection includes it
   (`_ride-projection.ts:19`). Preserve IDs, stops and all existing retry boundaries.
   Before migration, omission safely stores NULL. Prefer deploying the trigger first so older
   clients also benefit. No retry of a booking just to fill USD.
2. **Admin writes.** In `exchange-rate.service.ts` expose a separate uncached read of the
   existing fresh-rate RPC. Normalize a numeric answer, reject non-numeric, non-finite and
   out-of-band results. In `admin.service.ts` use it once per price payload, with a proposed
   five-second deadline on the read alone. On null, error, missing RPC or timeout, throw
   `AppError` (`packages/api/src/errors.ts:7-17`) with code `FX_UNAVAILABLE` before any mutation.
   An expired read cannot later save. Retry only on another explicit save. A cached display
   rate or config-only answer is insufficient for a lasting price. Update the two settings
   pages above to trim unchanged prices, handle the code, preserve input and release busy
   state. Keep other failures distinct.
3. **Quotes and conversions.** In `ride.service.ts` deduplicate a confirmed read with a
   proposed one-second ceiling inside the existing parallel block. Resolve missing, rejected
   or timed-out reads to null. Clear timers and avoid retaining a failed result for the
   20 s dedupe window (`:274-297`). Share in-flight FX across vehicle quotes and let the
   existing TG-111 cache serve successes. Never apply a late answer to an issued quote.
   Change `FareEstimate.exchange_rate_usd_cup` in `packages/types/src/pricing.ts:100,127`
   to `number | null`. For the existing range helper only, use its documented-by-test
   zero-rate branch when absent (`packages/utils/src/__tests__/fareCalculator.test.ts:325-334`).
   Discard both USD outputs as today. Keep zero out of the estimate, UI and storage. This
   avoids changing the mirrored calculator (`supabase/functions/_shared/fare-calculator.test.ts:92-99`).
   Guard the four Expo quote sites and Next.js booking above with a narrowed positive finite
   rate. Switch the two service conversions to the nullable contract in the inventory.
4. **Wallet screens.** Replace all four 520 state initializers in the three wallet files
   with nullable state. Use `getConfirmedUsdCupRate()` independently of the balance and
   transaction requests. Keep the last successful display rate on transient refresh failure
   within the same account. Ignore stale, unmounted and previous-account responses. Preserve
   focus, reconnect, pagination and TG-111 sequence checks. Guard before any formatter
   (`currency.ts:156-177` can turn invalid input into a misleading zero).
5. **Ride screens.** Update the four history/detail files in the inventory. Never substitute
   today's rate for a missing historical one. Follow the receipt's existing conditional
   rendering (`packages/utils/src/receipt-template.ts:268-269,310-311`). No backfill.

### Copy

Add `pricing.rate_unavailable` to `packages/i18n/src/locales/{es,en,pt}/admin.json` and use
the admin namespace on both pages. Hiding optional amounts requires no new screen text.

| Locale | Toast |
| --- | --- |
| es | No pudimos confirmar la tasa de cambio. No se guardaron los cambios. Inténtalo de nuevo. |
| en | We couldn't confirm the exchange rate. Your changes weren't saved. Try again. |
| pt | Não foi possível confirmar a taxa de câmbio. As alterações não foram salvas. Tente novamente. |

## Tests

Use the exact test paths below as the file list. New screen files are named
`confirmedRate.screen.test.tsx` in each app. Use `installFakeSupabase` with real services,
HTTP request capture and controlled responses (`CLAUDE.md:5662-5673`). Seed stores and reset
the FX cache between cases. Cover Expo web explicitly as in
`apps/client/src/screens/__tests__/zoneMinimumExpoWeb.screen.test.tsx:40`. Keep existing
success cases as controls. Each new regression must expose a failure on master with services
and pages unchanged, without relying on missing mock methods or type errors.

1. **SQL and API booking.** The rehearsal must fail on master when an input 520 survives a
   current 970 or a missing rate stays client-controlled. Check direct, delivery, stops and
   recurring inserts, including omitted, null, 300, 520 and arbitrary different inputs.
   Assert the stored row, returned row and estimate match on priced bookings for fresh,
   absent, stale and malformed-config cases. For an enabled unpriced recurring ride, check
   the ride field and the continued absence of an estimate. Include real 300 and 520, a
   missing age setting (default 24 hours), a rejected fare and an
   unauthorized insert. Check idempotence and normal caller privileges. In `ride.test.ts`
   capture direct and both RPC bodies, missing-RPC and missing-notes retries. No FX key or
   client lookup, even with a never-resolving legacy read. Return 970, then null, and verify
   the secondary snapshot with a complete breakdown. In `createRideLostAnswer.test.ts`
   recover both a stored value and null after the rate changes, including transport recovery.
   Assert one ride, one set of stops, no repeated surcharge and no FX refill. Update stale FX
   doubles in `create-ride-offline.test.ts` and `ride.integration.test.ts` as needed.
2. **Admin.** In `exchange-rate.test.ts` and `admin.test.ts` cover the fresh RPC with a warm
   conflicting cache, null, stale, error response, rejection, invalid value and delayed reply.
   With fake timers, assert no mutation before confirmation or after a timeout, even when
   the late response succeeds. Exercise all three methods, field subsets, zero, waiting,
   unchanged prices and a toggle. Assert the exact CUP and USD payloads and one write on
   explicit retry. In admin screens edit both tables and create a rule. On failure assert
   zero PATCH/POST mutations to price tables, localized toast, retained draft, enabled retry
   and no false success. Recover and save once. Exercise a metadata-only edit with FX down.
   Check the three locale values directly so fallback language cannot hide a missing key.
3. **Quote and conversions.** In `exchange-rate.test.ts` cover both rounding directions,
   current, config-only, last confirmed, cached constant, empty and rejected sources. Hold
   an older read across a newer success and retain the TG-111 manual/invalidation tests.
   In `ride.test.ts` contrast the same route with 970, no row, failed reads and a deferred
   read past the deadline. Check all non-FX amounts, parallel calls, retry after timeout
   and the immutability of the returned estimate. Include stops and a zone. In client and
   web screens, quote with both rate endpoints unavailable, confirm CUP and booking remain
   usable and no 300/520 conversion appears. Restore FX and verify the next quote. For
   already guarded branches use real quote requests so the master service exposes the bug.
4. **Wallet screens.** Exercise driver balance, Expo web and native transactions, native
   USD-mode subtitle and recharge preview, Next.js monthly totals and transactions.
   Hold FX while CUP loads, then fail both reads, recover on refresh and reverse response
   order. Use nonzero fixtures with distinct results at 300, 520 and 970. Assert protected
   text, migration precedence, unchanged FX rows and entered USD intent payload where
   applicable. Never pass a test just because the entire screen stayed in a loading state.
5. **History screens.** Render paired rides with and without stored FX while a different
   current rate is available. Cover rider list and detail, driver non-paid and paid rows,
   Next.js detail, split and non-split totals. Check exact original amounts and absence of
   the generated caption or dangling separator. Include invalid rates and real 520.

## Risks and open questions

- **Rollout.** Which migration number is reserved, and do the deployed trigger order, grants,
  RPC definitions and column defaults match these files? Obtain the authorized live definitions
  before implementation. Verify the invoker can read the current row and age setting in every
  insert context. No live database was consulted. Before the trigger, old binaries can still
  send a fallback and old displays can invent USD for null. After it, a client cannot choose
  its booking rate. Roll back UI independently while keeping the server guard.
- **Pricing race.** A new current row can arrive between the admin read and write. This plan
  removes fabricated anchors but does not serialize those requests. If the product requires
  exact commit-time parity, move conversion and save into one admin-authorized transaction
  with coordinated FX locking. The proposed read deadlines are UX choices to verify on a slow
  connection. They never time out or replay a mutation.
- **Historical provenance.** A numeric snapshot has no source flag. Existing fabricated
  values cannot be identified by equality. Should a separate settlement change preserve
  null all the way through completion if only the 640 floor remains? Check
  `packages/types/src/ride.ts:369-373` and `apps/driver/src/hooks/useDriverRide.ts:1446-1450`
  before changing that contract. Do not globally change 00466.
- **Other consumers.** `supabase/functions/create-ride-payment-link/index.ts:80-87,101-109`
  still uses 520 for a completed, pending TropiPay ride without FX. Current booking validation
  excludes that method (`packages/api/src/schemas.ts:60-65`). Is the legacy payment route
  still deployed or used? Review it separately before allowing that method again. The old
  cancellation calculation (`00121_cancel_ride_rpc.sql:90-92`) is no longer the cancellation
  money path (`00373_cancel_ride_reputation.sql:6-8`, `CLAUDE.md:2304`).
- **Review.** Route the plan through `cross-plan-tricigo` before implementation. Review
  `docs/review/general.md`, money, dispatch, access and schema against the eventual diff
  (`docs/review/areas.json:112-158,206-246`). No native dependencies or permission changes.
  Confirm the area map again and get the independent code review after tests.

## Verification commands for the reviewer

From the worktree root, reproduce the inventory and trace the writers on the baseline.

```sh
git grep -n -E 'getUsdCupRate|DEFAULT_EXCHANGE_RATE|getConfirmedUsdCupRate|exchange_rate_usd_cup' origin/master -- apps packages ':!**/__tests__/**' ':!**/*.test.*' ':!**/*.spec.*'
git grep -n -E 'withUsdAnchors|updateServiceTypeConfig|updatePricingRule|createPricingRule|exchangeRateService\.(trcToUsd|usdToTrc)' origin/master -- apps packages ':!**/__tests__/**'
rg -n -i 'exchange_rate_usd_cup|insert into (public\.)?rides\b|get_(fresh|current)_exchange_rate\(|_write_ride_estimate_snapshot' supabase/migrations
rg -n -i 'exchange_rate_fallback_cup|USD anchor|00466|tasa de respaldo|DEFAULT_EXCHANGE_RATE' docs CLAUDE.md
```

During implementation, run each group from its named package before and after the change.
Keep both getters in the baseline doubles with distinguishable answers. Record the red
assertions and green summaries. The proposed tests have not been run in this planning task.

```sh
# packages/api
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/exchange-rate.test.ts src/services/__tests__/admin.test.ts src/services/__tests__/ride.test.ts src/services/__tests__/createRideLostAnswer.test.ts src/services/__tests__/create-ride-offline.test.ts src/__tests__/ride.integration.test.ts --maxWorkers=1
# apps/admin
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/confirmedRate.screen.test.tsx
# apps/client
node ../../node_modules/vitest/vitest.mjs run --project screens src/screens/__tests__/confirmedRate.screen.test.tsx src/screens/__tests__/walletTab.screen.test.tsx src/screens/__tests__/riderOfflineWallet.screen.test.tsx src/screens/__tests__/bookingSheetTg106.screen.test.tsx src/screens/__tests__/zoneMinimumExpoWeb.screen.test.tsx src/screens/__tests__/rideDetail.screen.test.tsx
# apps/driver
node ../../node_modules/vitest/vitest.mjs run --project screens src/screens/__tests__/confirmedRate.screen.test.tsx src/screens/__tests__/wallet.screen.test.tsx src/screens/__tests__/tripsCardGrouping.screen.test.tsx
# apps/web
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/confirmedRate.screen.test.tsx src/screens/__tests__/walletRideLinks.screen.test.tsx src/screens/__tests__/rideDetailTrail.screen.test.tsx src/screens/__tests__/bookWalletShort.screen.test.tsx
```

From the root after implementation, with the orchestra running the rehearsal on disposable
Postgres 17 with PostGIS. Set `N` to the assigned migration number. The first rehearsal must
exit 1 with a `FAIL` assertion. The second must exit 0 after applying the file twice.

```sh
bash "supabase/tests/${N}/run.sh" none
bash "supabase/tests/${N}/run.sh" "supabase/migrations/${N}_ride_exchange_rate.sql"
node node_modules/typescript/bin/tsc --noEmit -p packages/api
node node_modules/typescript/bin/tsc --noEmit -p packages/types
node node_modules/typescript/bin/tsc --noEmit -p apps/admin
node node_modules/typescript/bin/tsc --noEmit -p apps/client
node node_modules/typescript/bin/tsc --noEmit -p apps/driver
node node_modules/typescript/bin/tsc --noEmit -p apps/web
node scripts/check-i18n-parity.mjs
node scripts/review-areas.mjs --base origin/master
git diff --check
```
