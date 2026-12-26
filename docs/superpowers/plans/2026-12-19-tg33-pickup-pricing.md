# TG-33 · Pickup province pricing plan

**Plan for item 9 only.** Matanzas is the first pilot. This does not set a launch date,
open a province, choose fares or change the airport floor. Cross-plan review is pending.

## What to establish before implementation

1. Run a counterexample against rideService with two synthetic bands at the same hour.
   Swap IDs and input order. Compare with a fixture that supplies only the pickup band.
2. Trace the same selection through public estimates, ride creation, server guardrails
   and the stored estimate. Identify incompatible clients and rollout dependencies.
3. Specify an isolated, versioned price schedule and tests for absence, boundary ambiguity,
   concurrency and rollback. Keep the existing schedule available to installed apps.

## Why a province filter on the panel is insufficient

At `5f505512`, the passenger home, `apps/client/src/hooks/useRide.ts` and
`apps/web/src/app/book/page.tsx` call `getLocalFareEstimate`. In
`packages/api/src/services/ride.service.ts` the query selects active rows
for the service with a null zone. In `packages/utils/src/fareCalculator.ts`,
`orderPricingRules` ranks day and window specificity, then uses the parent
or row ID. `matchPricingRule` takes the first matching time and day.
There is no pickup province in that selection. Public starting prices in
`apps/web/src/lib/public-fares-server.ts` also read the general schedule.

I simulated two same-service, all-day rows with different synthetic rates.
Both had a null zone. The province marker below is only a fixture label.
Each pickup was tried with the two possible ID assignments and both row
orders. These are simulated results, not a claim that these rows exist.

| Pickup | Lower ID belongs to | Both rows visible | Only pickup row visible |
| --- | --- | --- | --- |
| La Habana (CU-03) | CU-03 | 2/2 | 2/2 |
| La Habana (CU-03) | CU-04 | 0/2 | 2/2 |
| Matanzas (CU-04) | CU-03 | 0/2 | 2/2 |
| Matanzas (CU-04) | CU-04 | 2/2 | 2/2 |

Input order did not matter. ID order decided which province won. This
counterexample rules out adding rows to the legacy reader's result, even
with a correct province field on every record. The scoped control models
a server response. It does not test a polygon lookup or implement a fix.

## Proposed contract for independent review

1. **Resolve once on the server.** Use the pickup point in longitude,
   latitude order and the authoritative level-4 polygons of
   `public.cuba_admin_areas`. Use the ISO code from the single covering
   polygon. The existing mapping is in `packages/utils/src/cuba-geo.ts`.
   Driver profile, destination, geocoder label, a city rectangle and the
   selected panel filter cannot choose the price. Keep the opening policy
   separate from the tariff. A destination change can alter the route and
   the airport minimum, without changing the pickup code.
2. **Keep legacy reads isolated.** Add versioned provincial schedules in
   separate relations, including the service defaults and minimums, time
   bands, day masks and derived vehicle links. Never insert these into
   the global `pricing_rules` result. `zone_id` is reserved by the existing
   null-zone contract. Start with no publication and retain the old catalog.
   An unpublished pilot cannot affect Havana, installed clients or anonymous
   public fare pages. A published override must be complete for each enabled
   service. Validate overnight and weekday boundaries, unintentional overlaps,
   missing intervals and parent service references before publication.
3. **Publish a complete version atomically.** The settings route
   `apps/admin/src/app/settings/pricing/page.tsx` and `admin.service.ts`
   need a separate draft, preview and publish path. Keep existing general
   rules separate. Require the current pricing permission on the server,
   RLS and explicit least-privilege grants. Recheck the expected version
   under lock, reject stale edits, preserve author and change history, and
   make retries idempotent. Never expose drafts or customer coordinates in
   public reads. Keep historical versions available for existing bookings.
4. **Price and validate against one version.** Give app and web a common
   server quote for the resolved pickup and service. Pin the effective
   time, agreed Cuba time rules, schedule version, rule ID, service defaults,
   rates, minimums and quote validity. Bind the quote to the actual requester
   and trip inputs. Re-resolve on creation and reject stale or mismatched
   quotes with a refresh path before any ride or wallet write. A user cannot
   lower the fare by choosing a different province ID. Keep the fare floor,
   ceiling, experiments, service changes, discounts, stops and airport logic
   consistent with the same inputs. Preserve the existing server rounding
   and money units. A service change needs a fresh price and rider acceptance.
5. **Preserve traceability.** The repository version of migration 00725
   includes `tg_rides_validate_estimated_fare`, `_write_ride_estimate_snapshot`
   and `_ride_service_change_error`. Its snapshot query takes a matching
   rule with LIMIT 1 without ordering. Capture the selected quote's rule and
   rates in the same transaction instead of looking up a potentially
   different rule later. Keep the zone minimum and its source distinct.
   Verify the actual deployed function bodies and dependency order before
   proposing a new migration. This plan does not assume 00725 is installed.
   Do not edit historical migrations.
6. **Stage and roll back.** Deploy additive storage and disabled readers
   first. Keep regional activation off until clients, public price pages,
   scheduled/recurring rides and support-assisted paths have compatible
   behavior. Never silently charge a different amount than was displayed.
   Roll back new quotes by reverting the active version pointer. Keep
   accepted snapshots intact. Do not delete pricing history or reprice
   existing rides.

### Decisions still open before activation

- An unresolved point or shared polygon boundary needs an explicit policy.
  Keep the feature disabled until this and legacy client handling are agreed.
- Confirm the approved rates and coverage for each service, opening date,
  scheduled quote validity and behavior for interprovincial routes. Coordinate
  with TG-36 and TG-90. No amount in this example is a recommendation.

### Required verification for implementation

- Run an isolated PostGIS rehearsal twice. Include points on each side of
  the boundary, on the boundary, outside all polygons, and duplicate geometry.
  Reverse pickup and destination. Test no pilot, incomplete draft and enabled
  pilot against unchanged Havana fixtures.
- Check both mobile and web estimates against the RPC, validator and snapshot
  at band boundaries and a week rollover. Include an airport trip, delivery,
  a stop, a service change, a discount, an older client and a stale cached quote.
- Race two publications from the same version and a quote against publication.
  Exactly one competing edit should win. Retry the accepted request. Check
  uniqueness, unchanged balances on rejection, proper grants and role denials.
- Review money, dispatch, access and schema before changing product code.
  Recheck all affected paths and both installed app versions for rollout.

## Reproduce the counterexample

In a disposable checkout with dependencies, create a sibling to the existing
ride test. Copy only the mocks and constants preceding the first describe.

```sh
cd packages/api
dir=src/services/__tests__
probe="$dir/tg33-probe.test.ts"
test ! -e "$probe" || exit 1
sed '/^describe(/,$d' "$dir/ride.test.ts" > "$probe"
cat >> "$probe" <<'PROBE'
describe('TG-33: pickup selection', () => {
  for (const pickup of ['CU-03', 'CU-04']) {
    for (const firstId of ['CU-03', 'CU-04']) {
      for (const reverse of [false, true]) {
        it(pickup + ' smaller=' + firstId + ' reverse=' + reverse, async () => {
          vi.clearAllMocks();
          const rows = ['CU-03', 'CU-04'].map(code => ({
            ...TRICICLO_CONFIG, service_type: 'triciclo_basico',
            id: code === firstId ? 'a' : 'b', province: code,
            base_fare_cup: code === 'CU-03' ? 8000 : 4000,
            day_of_week: null, time_window_start: null, time_window_end: null,
            zone_id: null, derived_from: null,
          }));
          if (reverse) rows.reverse();
          const wanted = rows.find(row => row.province === pickup)!;
          const data = process.env.SCOPED === '1' ? [wanted] : rows;
          const chain = createMockQueryChain({ data, error: null });
          chain.single.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
          chain.maybeSingle.mockResolvedValue({ data: null, error: null });
          mockFrom.mockImplementation(() => chain);
          const havana = pickup === 'CU-03';
          const estimate = await rideService.getLocalFareEstimate({
            service_type: 'triciclo_basico',
            pickup_lat: havana ? 23.135 : 23.043, pickup_lng: havana ? -82.36 : -81.577,
            dropoff_lat: havana ? 23.138 : 23.047, dropoff_lng: havana ? -82.359 : -81.579,
            time_zone: 'America/Havana',
          });
          expect(estimate.pricing_rule_id).toBe(wanted.id);
        });
      }
    }
  }
});
PROBE
# Four failures out of eight are expected in the mixed response.
SCOPED=0 pnpm exec vitest run --maxWorkers=1 tg33-probe
# The scoped control should pass all eight.
SCOPED=1 pnpm exec vitest run --maxWorkers=1 tg33-probe
pnpm exec vitest run --maxWorkers=1 src/services/__tests__/ride.test.ts
```

The original 277 ride tests passed. No live traffic, accounts, database
queries, migrations or changes to the quoting services were involved.
