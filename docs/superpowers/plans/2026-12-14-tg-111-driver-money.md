# TG-111 driver money screens

## Goal and scope

Every money figure the driver sees appears once, with a name that says what it is, and every commission names its
ride. Driver app only: `Ganancias` (earnings tab), `Crédito` (the TriciCoin wallet tab), `Recargar`, and `Mis
viajes`. Display only: no write, no RPC, no migration. The rider part shipped in #1503
(`2026-12-13-tg-111-rider-wallet.md`). Review area: money.

Out of scope: `IncomingRideCard.tsx` and `apps/driver/app/(tabs)/index.tsx` (another branch changes them), the
rider app, the web, the server.

## Earnings (`apps/driver/app/(tabs)/earnings.tsx`, `src/components/earnings/EarningsStatsCards.tsx`)

Today the hero card shows `periodStats.netEarnings` ("GANASTE ESTE MES 38,270") and `EarningsStatsCards` shows it
again ("TE LLEVAS 38,270 · 48,004 CUP/h"). Measured on master with the QA driver, view «Mes».

- The hero keeps one figure, «Te quedan», `netEarnings` as today (`periodEarningsStats`: fares − commission + tips).
- Under it, one breakdown that adds up on screen: «Cobraste» = `totalEarnings` (the fares, `final_fare_cup ??
  estimated_fare_cup`), «Comisión» = −`totalCommission` (the final snapshot's `commission_amount`, or the rate when
  absent, as today), «Propinas» = +tips, only when tips > 0. `periodEarningsStats` returns `totalTips` so the screen
  does not recompute it. Cobraste − Comisión + Propinas = Te quedan, by construction.
- The repeated «Te llevas» card goes away. «CUP/h» goes away: its hours are the sum of trip durations, not the time
  online, so it overstates (48,004 CUP/h against 38,270 in the month). `earningsPerHour` stays in the type only if
  another reader uses it; otherwise it is removed.
- Hoy, Semana and Mes use the same component, so the three periods change together.

## Movements and Transactions (`RecentActivitySection.tsx`, `apps/driver/app/(tabs)/wallet.tsx`)

`get_my_wallet_transactions` (00729) returns `reference_id` only for rows the driver created. In production (last
120 days, tricicoin accounts of drivers) all 65 `commission` rows with `reference_type = 'ride'` were created by the
driver; the 7 `ride_payment` rows created by a paying rider come without it.

- For loaded rows with `reference_type = 'ride'` and a `reference_id`, batch-read the rides once per page with the
  driver's session (`rides` RLS lets a driver read his own rides): `id, created_at, completed_at, final_fare_cup,
  payment_method, dropoff_address`. Unique IDs only; results scoped to the signed-in account; a late answer for a
  previous account is dropped.
- A commission row with its ride reads «Comisión · Viaje a <destino>, 10 dic 8:11» (time in Cuba with
  `cubaTimeZone`) and opens `/trip/<id>` on tap. On a cash ride it also says the cash collected: «Cobrado en
  efectivo 820 · Comisión −123». The signed amount on the right stays the ledger entry of this account.
- A row without `reference_id`, a ride the read does not return, or a failed read keeps today's text and is not
  tappable. Nothing is parsed out of descriptions or idempotency keys.
- The page and its pagination stay usable while the ride read is pending.

## Coverage (`wallet.tsx`, `apps/driver/app/wallet/recharge.tsx`)

- Average commission: one read, `driverService.getTripHistoryFiltered({ driverId, status:
  ['completed', 'disputed'], page: 0, pageSize: 30 })` (ordered by `created_at` desc; it joins
  `ride_pricing_snapshots` and flattens the `final` snapshot's `commission_amount`, null when there is none).
  Canceled rides are left out by the status filter. Of those rows, take the first 10 with `commission_amount` > 0
  and average them; a ride without a final snapshot or with commission 0 is skipped. Fewer than 10 is fine; none
  means no average. The driver profile ID comes from `useDriverStore((s) => s.profile?.id)`, as on the trips tab (`trips.tsx:72`); without it, no average. The plain
  `getTripHistory` is not used: it selects only `rides.*` and has no commission.
- Crédito: «Alcanza para unos N viajes», N = floor(balance / average). With balance > 0 and N = 0: «Recarga para tu
  próximo viaje». With balance ≤ 0 or no average: no line.
- Recargar: under each amount, after the CUP equivalent already shown, «≈ N viajes» with N = floor(credit CUP /
  average). No average: no line.

## Trips (`apps/driver/app/(tabs)/trips.tsx`)

The card date is `getRelativeDay(created_at)` with no time. Add the time in Cuba, «10 dic · 8:11», with the same
helper the rider app uses (`cubaTimeZone` from `@tricigo/utils`). Today Cuba is UTC−4: 12:11 UTC shows 8:11.

## Acceptance and validation

Screen tests in `apps/driver/src/screens/__tests__/` (real screens, fake backend), each failing on master:

1. Earnings, a month with 2 rides (fares 1,000 and 820, commission 150 and 123, tip 50): «Cobraste 1,820»,
   «Comisión −273», «Propinas +50», «Te quedan 1,597» once each; no «CUP/h»; no second «Te llevas» card.
2. Movements: a cash ride's commission row shows «Viaje a …», the time in Cuba and «Cobrado en efectivo 820»; a tap
   opens `/trip/<id>`. A row without `reference_id` keeps its text and has no button.
3. Crédito: the fake backend answers the rides read with the nested `ride_pricing_snapshots` (so the real adapter
   runs): rides with final commission 123, one canceled ride (filtered out by the request) and one completed ride
   without a final snapshot (skipped). Balance 1,000 gives «Alcanza para unos 8 viajes»; balance 50 gives the
   recharge line; balance 0 gives none. The test checks the request asks for `completed,disputed` only.
4. Recargar: «≈ N viajes» under each amount from the same average; none without history.
5. Trips: a ride at 12:11 UTC on 10 Dec shows «8:11».

Existing tests of these screens keep passing; one that asserted the repeated card or «CUP/h» is updated, saying why.
New strings in es, en and pt `driver.json`, in tú, without «—». Driver type check, lint of the touched files, the
driver screen tests above, then the whole driver suite.

## Risks

- Tips: shown as their own line so the sum adds up; an earlier reader of `netEarnings` (goal card, chart, trend)
  is unchanged.
- The ride read adds one request per movements page. Batched by unique ID and skipped when a page has no ride IDs.
- Coverage is an estimate from history; the wording says «unos» and «≈».

## Verification commands for the reviewer

From the root:

```bash
rg -n "CASE WHEN lt.created_by = v_uid THEN lt.reference_id" supabase/migrations/00729_driver_stats_truth.sql
rg -n "netEarnings|earningsPerHour|totalTips" apps/driver/src/utils/periodEarningsStats.ts apps/driver/src/components/earnings/EarningsStatsCards.tsx
rg -n "earnings.net_today|/h" apps/driver/src/components/earnings/EarningsStatsCards.tsx
rg -n "getRelativeDay|router.push\(\`/trip/" "apps/driver/app/(tabs)/trips.tsx"
rg -n "async getTripHistoryFiltered|ride_pricing_snapshots\(snapshot_type, commission_amount\)|snapshot_type === 'final'" packages/api/src/services/driver.service.ts
rg -n "PRESET_AMOUNTS_USD|presetCreditCup" apps/driver/app/wallet/recharge.tsx
node node_modules/typescript/bin/tsc --noEmit -p apps/driver
```

From `apps/driver`:

```bash
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/earnings.screen.test.tsx
```

## Plan review

- Work id `tg111drv-plan`, reviewer Codex (`cross-review-tricigo`, kind plan, area money).
- Round 1: BLOQUEADO with B1 (P1). The plan named `driverService.getRideHistory`, which does not exist, and plain
  `getTripHistory` returns no commission. Fixed by using `getTripHistoryFiltered` with `profile.id`,
  `status: ['completed','disputed']`, page 0 of 30, the first ten positive commissions, and tests that use the real
  adapter with nested snapshots, a canceled ride and a ride without a snapshot.
- Round 2: FIX_CONFIRMADO, no reservations. The reviewer checked `packages/api/src/services/driver.service.ts:1253-1320`
  and ran the adapter against a controlled fetch: commission 123, and `floor(1000 / 123) = 8` trips for a balance of
  1,000.
