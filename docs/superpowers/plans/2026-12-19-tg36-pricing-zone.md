# TG-36 Airport minimum and ordinary pricing rules

## Plan

1. Check that the actual admin pricing screen cannot save a zone in ordinary Auto or Confort time-band prices, even with an active airport in the synthetic zone list. Older clients would apply a zone-specific rule citywide. Existing FX tests do not check this boundary.
2. Compare with the previous form in an isolated test copy. Assert the absence of an airport option and inspect the request sent through the real admin service to a fake backend.
3. Run the related fare tests for the rider, support quotes and price experiments on 0fd088a5. Confirm that the ordinary minimum in the panel remains independent of the airport floor.

Only a screen test and this plan are in scope. No migration execution, live rates, pricing edits or changes to product code. The public pages in TG-129 are unrelated.

## Evidence on 0fd088a5

The synthetic backend returns an active test airport and a legacy rule with its identifier. Seeing the airport name in the table proves the zone loaded before opening the form. The fixture simulates old data and makes no assumption that migration 00725 permits such an insert.

- In a disposable copy, reverse only the admin pricing page diff of #1377 (24e8a277). Both services expose an airport option and fail the new assertion.
- Restore the unmodified page. Both tests pass. A midnight to 06:00 rule is sent once to pricing_rules with a null zone, the selected service and a synthetic ordinary minimum of 2,940 CUP, anchored at 3 USD using a test rate of 980. There is no write to zones or zone_fare_minimums.
- The new tests, confirmedRate and panelPagination passed 15 checks. The API ride suite passed 277 and the utility fare calculator passed 49.

The existing 00725 pricing experiment cases in packages/api/src/services/__tests__/ride.test.ts use a synthetic 24,500 CUP Auto floor. A 0.9 variant cannot lower the rider or support quote below that floor. A separate local probe repeated the first two experiment cases with auto_confort in the service, experiment and zone fixtures, replacing 24,500 with 29,400. Both passed, including the delivery exclusion and the support quote without a ride count increment. The service implementation was unchanged.

## Limits

These tests check form requests and quotes given simulated zone responses. They do not exercise geofences, triggers, permissions, production settings or the database. The checked-in migration defines 25 and 30 USD for Auto and Confort and seeds zone_fare_floor_enforced as false. No activation or rollout is implied. Live application of 00725 requires separate authorization per [decision 13109](https://edua56621636.atlassian.net/browse/TG-36?focusedCommentId=13109).
