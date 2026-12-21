# TG-36. Preserve zone quotes and reconcile passenger receipts

[Reproduction](https://edua56621636.atlassian.net/browse/TG-36?focusedCommentId=14277)
against `757db753eb238a9b4182af479222f184b8bc2e11`. Two independent fixes
share the ride service. Review and test each separately. No changes to
billing, pricing rules, server floors, client minimum versions or flags.

## Recover after a failed airport lookup

The confirmed floors for a passenger crossing the José Martí boundary
are USD 25 for Auto and 30 for Confort, converted at the applicable rate.
A price experiment cannot lower either floor. The zone query distinguishes
a crossing from two endpoints inside or two outside. Deliveries are exempt.

A local PostGIS fixture covered 169 ordered pairs and six service/mode
combinations (1,014 comparisons). With a synthetic 980 CUP/USD and a
shorter ordinary quote, the current estimator chose 24,500 and 29,400 CUP.
The 1.8.0 and 1.8.1 estimators missed the floor in all eight crossings
tested per version. These were source comparisons, not installed builds.
The current service also returned 3,824 and 4,845 CUP after an RPC failure.
An immediate Auto retry still returned 3,824 even with the RPC restored.
A fresh instance returned 24,500. The service turns a failed read into an
empty list, then caches that value as a successful result for 20 seconds.

1. In `packages/api/src/services/__tests__/ride.test.ts`, distinguish a
   successful empty result from a rejected, erroneous or malformed response.
   Drive concurrent vehicle estimates for the same endpoints. Fail first
   on retry with restored minimums, within the existing 20 second window.
2. In `packages/api/src/services/ride.service.ts`, keep the failed outcome
   separate until after deduplication. Share an in-flight lookup, retain
   valid empty lists, evict failures only if the map still owns that promise.
   Check the exchange rate helper as a local precedent. A stale response
   must not discard a newer successful quote. Preserve the existing
   first-failure behavior until an explicit degraded-booking policy is chosen.
3. Recheck Auto to Confort and back, passenger to delivery, late replies,
   mixed valid and malformed rows, timeouts, both crossing directions,
   distinct endpoint keys and negative price experiments. Verify quoted,
   selected and submitted amounts agree. A recovered quote must be displayed
   before confirmation. Never silently substitute a higher fare.

The cache fix alone cannot guarantee the first quote when zone data is
unavailable. Decide how to treat that first failure with the product owner
before any enforcement change. Older installations still need a QA run.
Keep 00725 and 00775 as deployed. Do not reapply them.

## Render the passenger's recorded amounts

The strict completion path in `supabase/tests/00744/live-bodies.sql`
writes the quoted gross as final subtotal. It already includes weather.
The service derives another surcharge from that subtotal and omits pickup
wait. With a synthetic multiplier of 1.7, the passenger HTML shows 41,650
plus 29,155 against 41,650 charged. With 291 of pickup wait alone, the
rows show 24,500 against 24,791. Eight of 25 simulated passenger breakdowns
failed. All 25 passenger totals and 25 driver net examples reconciled.
This is evidence about presentation. No real debit or PDF export was tested.

1. Add failing data and rendered-row assertions in the ride service tests
   above and `packages/utils/src/__tests__/receiptTemplate.test.ts`. Include
   weather with and without the airport floor, pickup wait, discounts,
   cash tips, zero, missing snapshots and legacy rows. For example,
   41,650 less 1,000 plus 291 plus 200 must display 41,141 exactly once.
2. Read the existing pickup wait amount in getReceiptData. Keep the
   server's recorded total and tip authoritative. In
   `packages/utils/src/receipt-template.ts`, represent a weather-inclusive
   amount as one line. Show only recorded adjustments and the actual
   applied discount. Do not reverse-engineer a base by dividing a rounded
   amount by a multiplier. If the persisted fields cannot reconcile,
   present the recorded fare and tip without speculative itemization.
3. Preserve charged-ride checks, data visibility, existing currency,
   tip and driver commission semantics. Check all receipt consumers and
   the pending currency change in #1575. Keep email and accounting unchanged.
   Verify actual exported receipts in each supported language in QA.
   Test a partially unavailable snapshot without exposing extra ride data.

## Verification commands for the reviewer

Run from the repository root with existing dependencies. Only local inputs.

```sh
rg -n 'fetchZoneFareMinimums|zoneKey|DEDUPE_TTL_MS|surgeAmountCup|totalChargedCup' packages/api/src/services/ride.service.ts
rg -n 'v_fare := v_est.total|v_wait_charge|v_surge, v_fare' supabase/tests/00744/live-bodies.sql
rg -n 'subtotalCup|surgeShown|tipShown|totalCharged' packages/utils/src/receipt-template.ts
(cd packages/utils && ../../node_modules/.bin/vitest run --maxWorkers=1 receiptTemplate.test fareCalculator.test)
```

After approval, run the focused ride service cases with HTTP doubles in
the permitted API runner, then repeat the rendered-line reconciliation
and the installed-client round before considering any release.

## Plan review

Work ID `tg36-fare-integrity-plan`. Pending independent review for money,
access and dispatch. No implementation or approval is claimed.
