# TG-397: the longest ride counts its stops

**Decision (Eduardo, 2026-12-23):** the 50 km maximum counts the stops. A new ride is refused when
pickup -> stops -> destination, in a straight line between points, passes it.

## The problem

Only pickup to destination was measured. With far stops a ride could pass 200 km, and
`tg_rides_validate_actuals` refuses an actual distance over that from anyone who is not staff. The
driver could not finish the trip (diagnosis in #1904).

## Facts read in production (read only, 2026-12-23)

- 433 rides in 90 days. The longest estimated distance is 28.8 km.
- 20 rides ever had stops. The longest straight path is 6.8 km.
- `tg_ride_waypoints_client_guard` is the body of 00655 (md5 `8acf6877...`).

So no ride needs a repair, and the 200 km limit stays as it is: 50 km in a straight line x 1.3 is 65 km.

## What changes

1. `rideTooFarCause(points)` in `@tricigo/utils`: `ends`, `stops` or `null`. One rule for every caller.
2. `getLocalFareEstimate`, the booking sheet and `estimateWaypointAddition` use it. The error is the
   `RIDE_TOO_FAR` that exists, with the cause, so the text says to change the stop and not the pickup.
3. 00797 adds the same rule to the insert of `ride_waypoints`, for installed apps and direct
   requests, behind `platform_config.ride_stops_max_length_enforced`, off. Off, the stop is saved and
   a ride over the maximum is written to `rpc_attempt_log`. On, the stop is refused. 100 m of slack:
   the server never refuses a stop the app accepted.
4. The ride's row is locked before its stops are read. Two stops sent at the same time each fit alone
   (38 and 42 km) and together make 82 km. The ride goes first, as in `accept_ride_v2`,
   `cancel_ride`, `raise_ride_fare` and `complete_ride_and_pay`, so there is no deadlock with them.

## Not done, on purpose

- Rides that already have far stops: there are none.
- `tg_rides_validate_actuals` is not touched.

## When

00797 can be applied any time: with the switch off it refuses nothing. The app 2.0.0 and the web
refuse the stop before booking and do not depend on it.

**Turn the switch on when this gives 0** (947 on 2026-12-23):

```sql
SELECT count(*) FROM public.app_opens
 WHERE app = 'client' AND last_opened_at > now() - interval '30 days'
   AND (app_version IS NULL OR app_version !~ '^[0-9]+(\.[0-9]+)*$'
        OR string_to_array(app_version, '.')::int[] < ARRAY[2, 0, 0]);
```

The rider app 1.8.1 inserts the ride and then its stops, and ignores an error of the second request.
With the switch on, a booking with a far stop from that app would be made without the stop and
without a word. Publishing the 2.0.0 does not update every phone, so the date of the release is not
the condition.

What the query cannot see:

- Builds older than 1.8.0 do not report to `app_opens`. This one counts who booked with no report,
  which is the web or one of those builds (5 on 2026-12-23). Look at them before turning it on:

```sql
SELECT count(DISTINCT r.customer_id) FROM public.rides r JOIN public.users u ON u.id = r.customer_id
 WHERE r.created_at > now() - interval '30 days' AND NOT coalesce(u.is_test, false)
   AND NOT EXISTS (SELECT 1 FROM public.app_opens o WHERE o.user_id = r.customer_id
                    AND o.app = 'client' AND o.last_opened_at > now() - interval '30 days');
```

- A phone with the 1.8.1 that comes back after more than 30 days. If the log shows no ride over the
  maximum in that time, leaving the switch off costs nothing:

```sql
SELECT created_at, target_id, metadata FROM public.rpc_attempt_log
 WHERE rpc_name = 'ride_stops_max_length' ORDER BY created_at DESC LIMIT 20;
```

## Checks

- `supabase/tests/00797/run.sh none` fails; with the migration, applied twice, it passes. It includes
  three races with two real sessions: the second stop is refused, both are measured with the switch
  off, and a stop and a change of the same ride do not deadlock.
- Tests in `packages/utils`, `packages/api`, the rider app and the web, each seen failing without its code.
