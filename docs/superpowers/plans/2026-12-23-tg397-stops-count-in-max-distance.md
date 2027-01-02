# TG-397: the longest ride counts its stops

**Decision (Eduardo, 2026-12-23):** the 50 km maximum counts the stops. A new ride is refused when
pickup -> stops -> destination, in a straight line between points, passes it.

## The problem

Only pickup to destination was measured. With far stops a ride could pass 200 km, and
`tg_rides_validate_actuals` refuses an actual distance over that from anyone who is not staff. The
driver could not finish the trip (diagnosis in #1904).

## Facts read in production (read only, 2026-12-23)

- 433 rides in 90 days. The longest estimated distance is 28.8 km.
- 20 rides ever had stops. The longest straight path is 6.8 km. None is over 50 km.

So no ride needs a repair, and the 200 km limit stays as it is: 50 km in a straight line x 1.3 is 65 km.

## What changes

1. `rideTooFarCause(points)` in `@tricigo/utils`: `ends`, `stops` or `null`. One rule for every caller.
2. `getLocalFareEstimate`, the booking sheet and `estimateWaypointAddition` use it. The error is the
   `RIDE_TOO_FAR` that exists, with the cause, so the text says to change the stop and not the pickup.
3. `addWaypointToActiveRide` measures again right before it saves, with the stops the ride has at that
   moment. The list on the screen loads on its own and can come after the preview, so an empty list
   there can mean "not loaded". One read gives the position of the new stop and the distance, and if it
   fails nothing is saved. The screen keeps the stop that was chosen (review of #2038).

## Why the server does not refuse the stop

Two versions of a migration did (00797, removed). The review found a problem in each that comes from
refusing in the database, not from how it was written:

1. **An old app loses the stop.** The rider app 1.8.1 inserts the ride and then its stops, and ignores
   an error of the second request. A refusal there books the ride without the stop and without a word.
   No date or count makes it safe: a phone can come back with the 1.8.1 long after the 2.0.0.
2. **The locks go the wrong way.** Two stops sent at once have to be measured one after the other, so
   the ride must be locked before its fare. A stop that is reached or removed recalculates the fare
   first and the ride after. The two orders can deadlock, and that recalculation swallows its errors,
   so a fare could be left without its surcharge.

It protects little in exchange. The stops surcharge is already charged for the whole detour, and a
ride like that can be finished by support from the panel, which the 200 km limit does not stop.

A trigger that only wrote the case to `rpc_attempt_log` was left out too: no page reads that table for
rides, and the stops are saved, so this query says the same for every ride there ever was (0 today):

```sql
WITH points AS (
  SELECT id AS ride_id, pickup_location::geometry AS geom, -1 AS ord FROM public.rides
  UNION ALL SELECT ride_id, location::geometry, sort_order FROM public.ride_waypoints
  UNION ALL SELECT id, dropoff_location::geometry, 1000000 FROM public.rides
), legs AS (
  SELECT ride_id, ST_DistanceSphere(geom, lead(geom) OVER (PARTITION BY ride_id ORDER BY ord)) AS m
    FROM points WHERE ride_id IN (SELECT ride_id FROM public.ride_waypoints)
)
SELECT ride_id, round(sum(m)) AS length_m FROM legs GROUP BY 1 HAVING sum(m) > 50000 ORDER BY 2 DESC;
```

What stays as it is on master: a rider with the 1.8.1 can still book that trip.

## Not done, on purpose

- Rides that already have far stops: there are none.
- `tg_rides_validate_actuals` is not touched.

## Checks

Tests in `packages/utils`, `packages/api`, the rider app and the web, each seen failing without its code.
