# TG-397 · Distances reported at the end of a driver trip

## Scope and plan

Capture the final HTTP request from the driver screen, with GPS summaries
simulated at the RPC boundary. Compare the normal finish button with the
recovery action, with and without a usable GPS summary. Test both sides of
100,000 and 200,000 m, point count and the relative distance guard. Keep
a separate reproduction of values over the absolute limit for diagnosis.

Inspect the distance and duration checks in the repository migrations.
Keep screen observations separate from SQL predictions. No database,
payments, real account, trip, product code or edits to the stop-duration PR.
This does not decide a booking or completion policy.

## Verification commands for the reviewer

```sh
pnpm --filter @tricigo/driver exec vitest run driverCloseDistance driverOfflineClose --maxWorkers=1
git grep -n 'p_actual_distance_m := v_server_distance_m' -- supabase/migrations
git grep -n '200km absolute limit' -- supabase/migrations
```

## Booking and the two distance calculations

On `f60c0ff7`, `ride.service.ts` checks the pickup-to-destination line
against `RIDE_CONFIG.MAX_DISTANCE_M` (50,000 m) in `getLocalFareEstimate`.
The stops come later. In migration 00386, `_waypoint_pricing` takes the
ordered path through the stops, multiplies its length by 1.3 and rounds
to whole metres. The recalculation writes that value to the ride.

A path of 153,846 m rounds to 200,000 m. At 153,847 m the result is
200,001 m. Two 80 km legs give 208,000 m even when the endpoints are
close. This is a trigger condition to test, not evidence of a booking.
The synthetic coordinates in the probe give a direct 2,047 m and a
161,721 m path with the app's spherical formula. Its estimate is 210,238 m.
PostGIS geography can differ. This analysis does not apply PR #1884.

## Observed requests

The screen calls `calculate_ride_distance`, then the regular closure RPC.
For a positive estimate the hook uses a reading with two or more points
unless it exceeds the smaller of 1.5 times the estimate and 100,000 m.
When it falls back to the estimate, the estimate itself can exceed the
ceiling. The recovery button calls a separate RPC without a distance.

| Estimate (m) | Reported GPS (m) | Points | Regular request (m) |
| ---: | ---: | ---: | ---: |
| 2,500 | 3,750 | 6 | 3,750 |
| 2,500 | 3,751 | 6 | 2,500 |
| 200,000 | 0 | 0 | 200,000 |
| 200,001 | 0 | 0 or 1 | 200,001 |
| 200,001 | 100,000 | 500 | 100,000 |
| 200,001 | 100,001 | 500 | 200,001 |
| 208,000 | 160,000 | 1,000 | 208,000 |

## What the server would check

These are readings of the repository migrations, not executed SQL. They
assume a regular driver and a changed distance on an otherwise eligible
ride. They predict one validation rule only. No fare or settlement was tested.

- The app's summary RPC (00267) skips jumps over 1 km. Completion instead
  computes its own trail distance from pickup (00537), discarding jitter
  under 3 m and implausible speeds over 35 m/s. Both filter by the current
  driver (00692). Their answers can differ.
- `complete_ride_and_pay` retains the caller's value for reporting and
  substitutes a positive server trail before setting the actual distance
  (00537). Validation blocks values strictly over 200,000 m (00408, 00671).
  The duration is measured separately on the server (00744).
- “Ya terminé el viaje” first requires trail proof. A missing proof gives
  `no_trail_proof` before the charge. If the other conditions are met, it
  passes the estimates into the same completion function. A failure there
  maps to `charge_failed` (00697). The wrappers in 00731 forward both calls.

| Request (m) | Server trail (m) | Checked (m) | Absolute distance rule |
| ---: | ---: | ---: | --- |
| 200,000 | absent | 200,000 | passes |
| 200,001 | absent or zero | 200,001 | blocks |
| 208,000 | 160,000 | 160,000 | passes |
| 208,000 | 200,000 | 200,000 | passes |
| 100,000 | 200,001 | 200,001 | blocks |

A client-only limit cannot settle the last case. A booking-only limit
leaves already active rides to consider. A policy decision and independent
plan review are pending for any change to dispatch, money or access.
Keep ordinary trips with stops, a missing trail, a usable short trail,
a genuine long trail and the recovery path in the eventual isolated
database rehearsal. Also verify the final charge exactly once.

## Repeat the over-limit observation

In a disposable checkout append this snippet to
`apps/driver/src/screens/__tests__/driverCloseDistance.screen.test.tsx`.
Run the driver command above with only `driverCloseDistance`.
Four assertions intentionally expose reports above the server threshold.
The extra geometry calculation is a control. These probes are separate
from the permanent controls so a disputed policy is not locked into CI.

```ts

it.each([
  [200_001, 0, 0],
  [200_001, 0, 1],
  [200_001, 100_001, 500],
  [208_000, 160_000, 1_000],
])('probe: estimate %i, GPS %i with %i points', async (estimate, distance, points) => {
  const result = await submit(estimate, distance, points) as { p_actual_distance_m: number };
  expect(result.p_actual_distance_m).toBeLessThanOrEqual(200_000);
});

it('probe: direct limit and a synthetic stop', async () => {
  const { haversineDistance, estimateRoadDistance, RIDE_CONFIG } = await import('@tricigo/utils');
  const at = (longitude: number) => ({ latitude: 23, longitude });
  const direct = haversineDistance(at(-82.4), at(-82.38));
  const via = haversineDistance(at(-82.4), at(-81.6)) + haversineDistance(at(-81.6), at(-82.38));
  expect(direct).toBeLessThan(RIDE_CONFIG.MAX_DISTANCE_M);
  expect(Math.round(direct)).toBe(2047);
  expect(Math.round(via)).toBe(161721);
  expect(Math.round(estimateRoadDistance(via))).toBe(210238);
});
```
