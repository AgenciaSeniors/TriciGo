# TG-97: the driver's Earnings and Credit numbers match the database

Jira: TG-97. The 6/12 review with QA Triciclo (4 completed trips, 3 canceled, a 5,000 CUP approval bonus)
found five numbers on the driver's Earnings and Credit tabs that do not match the database.

## Goal and acceptance

Every number on Earnings and Credit matches the database for an `is_test` driver:

1. "Cancelas X %", "Completas X %" and the "Cancelaste el X %" banner count only the trips the driver
   canceled himself, without the reasons cancel_ride exempts (00486: no-show, breakdown, safety,
   emergency). A trip canceled by the rider, an admin or the system counts against nobody.
2. Under the Credit balance: the dollar equivalent of the whole balance at today's rate, and apart how
   much of it has a protected value (`anchor_usd_cents`), as Eduardo approved on 6/12 (Jira comment).
3. "Respondes en Xs" measures from the moment the offer reached the driver (`ride_offers`), not from
   the ride's creation.
4. "Actividad por hora" buckets trips by Cuba's clock, not the phone's.
5. The transaction lists (Credit and "Movimientos") show every transaction that moved the driver's
   wallet, the approval bonus included, so they add up to "Total ganado" / "Total gastado".

## Findings

- `rides.canceled_by` is a `users.id`: the caller in `cancel_ride` (00373), the admin in
  `admin_cancel_ride` (00485), NULL when the system cancels. A driver's own cancellations are
  `canceled_by = driver_profiles.user_id`. `getDriverStats` counted every canceled ride of the
  driver, and divided by `total_rides_offered` (every offer ever pushed, 00152).
- Rates now: `cancellation = canceled_by_driver / (completed + canceled_by_driver)` and
  `completion = completed / (completed + canceled_by_driver)`, where `canceled_by_driver` leaves out
  the exempt reasons of 00486 (`no_show`, `passenger_gone`, `breakdown`, `safety`, `emergency`, and
  the old app's free-text `passenger_no_show`): reported by the zone review. Same base the 30-day trend already used
  (`canceled / (completed + canceled)`, 00260), so the snapshot and the sparkline agree. QA Triciclo:
  completion 80 %, cancellation 20 % (was 57 % and 43 %).
- `get_driver_performance_trend` (00260/00701) has the same cancellation bug in its daily series:
  fixed in 00729 with a guarded in-place patch.
- `ride_offers` has `offered_at`, `expires_at`, `responded_at`. A re-armed offer (00524 dispatch,
  00708 fare raise, 00628 support) keeps `offered_at` and gets a new `expires_at`, so its
  `responded_at - offered_at` includes the time before the re-arm. Only offers whose window is one
  dispatch TTL (`expires_at - offered_at <= offer_ttl_seconds + 5 s`) are measured, and not one
  answered after it expired (support's "Asignar directo" marks a lapsed, still-pending offer
  accepted). The others are skipped. "—" when none is left. Without a configured TTL, 30 s, the
  same fallback as dispatch_ride.
- `HourlyHeatmap` used `new Date(...).getHours()`: the phone's zone. A new `havanaHourOf` in
  `@tricigo/utils` (Cuba's clock, `cubaTimeZone`, so the 2026-27 summer-time extension holds).
- The bonus is invisible because of RLS, not the client: `lt_select` on `ledger_transactions` is
  `created_by = auth.uid() OR is_admin()`, and the bonus is created by whoever approved the driver.
  Same cause as QA R9-09 (a received gift never shows) and the hidden FX revaluations.
  `get_wallet_summary` (SECURITY DEFINER) sums every entry, so the totals and the list disagree.
  Widening `lt_select` was rejected: it would show the other party `admin_adjust_wallet`'s free-text
  reason and admin id, and the sender's wallet in gift metadata. 00729 adds
  `get_my_wallet_transactions` (SECURITY DEFINER, own wallet only), and `walletService.getTransactions`
  reads it (falling back to the direct read on PGRST202). Rows someone else created come without
  reference_id, created_by, idempotency_key and metadata other than `kind`, and without description
  unless they are a gift from another user. The rule follows the row, not the writer's current role.
  `lt_select` and `le_select` do not change.

## Files

- `packages/api/src/services/driver.service.ts` (`getDriverStats` only) and a new
  `packages/api/src/services/_driver-stats.ts` (pure rate and response-time helpers).
- `packages/api/src/services/wallet.service.ts` (`getBalance` also returns `unbackedCup`).
- `packages/utils/src/currency.ts` (`walletUsdBreakdown`), `packages/utils/src/date.ts` (`havanaHourOf`),
  `packages/utils/src/historyExport.ts` (cells through `csvCell`: gift notes from other users now reach
  the driver's CSV).
- `apps/driver/app/(tabs)/wallet.tsx` (the USD line), `apps/driver/src/components/HourlyHeatmap.tsx`.
- `packages/i18n/src/locales/{es,en,pt}/driver.json` (two keys).
- `supabase/migrations/00729_driver_stats_truth.sql` + `supabase/tests/00729/`.

Not touched: `useDriverRide.ts`, `useFinishRide`, the active-trip screens, `ride.service.ts`. PR #1282
(tips in the earnings) touches `driver.service.ts` near line 925; this change stays in `getDriverStats`.

## Risks

- 00729 adds a SECURITY DEFINER read over money tables. Every writer of `ledger_transactions` was
  audited for what a non-creator would see; the zone reviews (money, access, schema, dispatch) found
  no P0/P1. Cross-review required (`pnpm review:areas`).
- The rider's lists (client, web) also start to show rows they never saw (dispute refunds, gifts
  received, admin credits, FX), with blank descriptions except gift notes.
- FX revaluations start showing in the lists ("Ajuste por tipo de cambio"). They are real movements
  of the wallet and count in the totals, so the list cannot add up without them.
- The rider wallet (client and web) shows the anchor the same way (R2-09). Not changed here.

## Validation

- `pnpm --filter @tricigo/api test`, `pnpm --filter @tricigo/utils test`,
  `pnpm --filter @tricigo/driver test` (screen tests for the wallet line and the heatmap).
- `supabase/tests/00729/run.sh none` must fail; `run.sh supabase/migrations/00729_*.sql` must pass.
- `pnpm lint`, `pnpm check-types`.
- Against prod (read-only, once the Supabase connector is signed in): QA Triciclo's canceled rides
  by `canceled_by`, accepted offers, ledger entries vs the list, as SQL acting as the driver.
