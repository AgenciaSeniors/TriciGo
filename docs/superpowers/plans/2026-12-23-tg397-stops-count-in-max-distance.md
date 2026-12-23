# TG-397: the longest ride counts its stops

**Decision (Eduardo, 2026-12-23):** the 50 km maximum counts the stops. A new ride is refused when
pickup -> stops -> destination, in a straight line between points, passes it.

## The problem

Only pickup to destination was measured. With far stops a ride could pass 200 km, and
`tg_rides_validate_actuals` refuses an actual distance over that from anyone who is not staff. The
driver could not finish the trip (reproduced in #1904).

## Facts read in production (read only, 2026-12-23)

- 433 rides in 90 days. The longest estimated distance is 28.8 km.
- 20 rides ever had stops. The longest straight path is 6.8 km.
- `tg_ride_waypoints_client_guard` is the body of 00655 (md5 `8acf6877...`).

So no ride needs a repair, and the 200 km limit stays as it is: 50 km in a straight line x 1.3 is 65 km.

## What changes

1. `rideTooFarCause(points)` in `@tricigo/utils`: `ends`, `stops` or `null`. One rule for every caller.
2. `getLocalFareEstimate`, the booking sheet and `estimateWaypointAddition` use it. The error is the
   `RIDE_TOO_FAR` that exists, with the cause, so the text says to change the stop and not the pickup.
3. 00797 adds the same rule to the insert guard of `ride_waypoints`, for installed apps and direct
   requests. 100 m of slack: the server never refuses a stop the app accepted.

## Not done, on purpose

- Rides that already have far stops: there are none.
- `tg_rides_validate_actuals` is not touched.

## Order

First the apps (2.0.0) and the web, then 00797. Until 00797 is applied, only the new apps refuse the
stop. The rider app 1.8.1 inserts the ride and then its stops, and ignores an error of the second
request: with 00797 applied, a booking with a far stop from that app would be made without its stops
and without a word. No ride ever came near the limit, so waiting costs nothing.

## Checks

- `supabase/tests/00797/run.sh none` fails; with the migration, applied twice, it passes.
- Tests in `packages/utils`, `packages/api`, the rider app and the web, each seen failing without its code.
