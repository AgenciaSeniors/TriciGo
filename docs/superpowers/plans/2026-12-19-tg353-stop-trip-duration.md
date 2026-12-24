# TG-353: a ride with stops keeps the trip length the rider booked

## The bug

A moto ride Capitolio → Parque Central → Hotel Nacional (TG-107 test, 2026-12-19): booking said
"5.1 km · ~16 min", the search screen said "~9 min". The ride row ended with
`estimated_distance_m = 3517`, `estimated_duration_s = 506`.

`recalc_ride_estimate_with_waypoints` (00386, patched by 00708) runs from
`trg_recalc_fare_on_waypoint_change` on every INSERT, UPDATE and DELETE of `ride_waypoints`
and overwrites, on the ride and on the `estimate` snapshot:

- the distance with `_waypoint_pricing().path_road_m`: 1.3 × the straight line through the stops;
- the duration with that distance at a flat 25 km/h.

The app booked the road route through the stops (Mapbox/OSRM) and its minutes with
`calculateTripDuration` (per-vehicle speeds, TG-107 #1510). Every screen that reads the ride
(`estimated_duration_s`: the search, the trip, the history, the web, the share page, the driver's
offer) shows the server's numbers.

The same overwrite runs when the driver marks arrival or departure at a stop (an UPDATE of the
waypoint row), and when a stop is added or removed during the trip.

## The rule

- `ride_pricing_snapshots.pre_waypoints_distance_m` (new, nullable): the road distance of the ride
  without its stops, next to `pre_waypoints_total` (the fare without them). The snapshot is
  SELECT-only for clients (`rps_select`), so only SECURITY DEFINER code writes it.
- Distance of the ride = `pre_waypoints_distance_m + _waypoint_pricing().extra_road_m`: the same
  detour the surcharge is priced on, never under the straight line from pickup to dropoff. A
  stop's arrival or departure does not change the set, so the distance does not move.
- The first time the recalc runs for a ride (`pre_waypoints_distance_m` is NULL), the base comes
  from what the stored distance covers:
  - the ride is still `searching` and no recalc ran before (`pre_waypoints_total` NULL): these are
    the booking stops; the app's distance already covers them (00633, the route through the
    stops), so base = stored distance − extra of the current stops, even under the direct line
    or negative (an out-and-back stop, where 1.3 × the straight detour is longer than the road
    the app measured). The distance stays the app's, to the meter: no road is shorter than the
    straight line, so the floor never touches it.
  - not searching and no recalc ran before: the first stop added during the trip to a ride booked
    without stops; base = stored distance.
  - a recalc already ran (a ride with stops from before this migration): base =
    `path_road_m − extra_road_m` (1.3 × the direct line), what the old recalc implied. Those rides
    keep the old behaviour.
- Duration: unchanged when the distance did not change (the app's own figure stays). When it
  changed, `_vehicle_trip_duration_s(distance, service_type)`, a copy of `calculateTripDuration`
  (`packages/utils/src/geo.ts`): the tiered speeds of `SPEED_PROFILES`, with the delay factor,
  in double precision with `floor(x + 0.5)` like `Math.round`.
- Fare, surcharge, commission: unchanged. The `ELSE` branch (no snapshot) is unchanged: there is
  nowhere to keep the base, and `complete_ride_and_pay`'s legacy branch caps the chargeable
  distance with `rides.estimated_distance_m`, so that branch keeps today's numbers.

## Money check

- `complete_ride_and_pay` strict parity charges `snapshot.total`; the snapshot's `distance_m` is only
  the fallback of `chargeable_distance_m` (a field in the final snapshot and the response). The
  legacy branch (no snapshot) is not touched.
- `tg_rides_validate_actuals` only raises a WARNING for an actual distance over
  `max(estimated × 2, 5000)` (00408): it never blocks a completion.
- `enforce_ride_update_columns` refuses a driver's JWT changing the estimates. A driver's waypoint
  UPDATE (arrival, departure) never changes them now; before, it rewrote them to the same value.

## Deliverables

1. Migration `00795_stop_trip_length.sql`: the column, `_vehicle_trip_duration_s`, the new
   `recalc_ride_estimate_with_waypoints` (guarded on the live md5 `07dc4362…`), asserts.
2. Rehearsal `supabase/tests/00795/` with the live bodies of `_waypoint_pricing`, the recalc and
   its trigger: booking with stops keeps distance and minutes; arrival keeps them; a stop added in
   `in_progress` adds the detour and the moto's minutes; removing it goes back; an out-and-back
   stop keeps the booked distance and, removed, leaves the straight line instead of 0 km; the fare
   is the same as with the old body in every case; the old rides keep their numbers.
3. `packages/utils/src/__tests__/tripDurationSql.test.ts`: the speeds and constants in the
   migration equal `SPEED_PROFILES` and the TS constants, and the rehearsal's expected seconds
   equal `calculateTripDuration`.

One app change (cross-review B2): the estimate without a router measures the distance through the stops (`getLocalFareEstimate`); every screen reads the ride, so nothing else changes. It ships with the next OTA; the server rule covers older apps.

## Not covered

- Support's service change (`_apply_ride_service_change`) keeps the ride's duration of the old
  vehicle. It did before too.
- A stop added by API while the ride is still searching counts as a booking stop (the distance
  stays). The apps offer "Agregar parada" only in `in_progress`. Display only, but a hand-made call
  could keep a long ride under `find_best_drivers`' 10 km long-trip preference.
- The base of booking stops is an estimate (booked road − 1.3 × straight detour): removing a
  booking stop leaves a distance that is not a measured road. Display only.
- A booking whose recalc returned early (`path_road_m < 100`) has no base; a later first stop
  event outside `in_progress` still takes the booked distance as covering the stops. Rare,
  display only.

## After the cross-review, round 1 (Codex, BLOQUEADO)

- B1: the floor lifted a booked route the app accepts up to 100 m under the straight line. The
  booking keeps the app's distance, and the same detour (arrival, departure) never recomputes.
- B2: without a router the app's distance left the stops out (`getLocalFareEstimate` fallback,
  pre-existing; the old recalc hid it). The fallback now goes through the stops, and the server
  takes its own measure when a booked distance is under the straight line through the stops by
  more than 100 m (older apps).
- B3: the stored base is now always the shown distance minus the current detour, so a stop added
  after the floor applied adds its detour.
- R1: "the first stop added during the trip" is only `in_progress`; stops that arrive in any other
  state before a recalc are booking stops (an older app's second request after an acceptance).

## Found during review, not caused by this change (own tickets)

- Pickup and dropoff within ~77 m: removing the only stop leaves `path_road_m < 100`, the recalc
  returns early and the stop's surcharge stays on the fare (both bodies).
- Support's service change does not reset `pre_waypoints_total`; a stop event after it can price
  on the old vehicle's fare.

## After the cross-review, round 2 (Codex, FIX_NAO_CONFIRMADO)

B3 confirmed. B1 and B2 still reproduced near the 100 m tolerance:
- B1: the server measured the straight line on PostGIS's ellipsoid, the app with a spherical
  haversine; east-west they differ by meters and a route the app accepted was replaced. The check
  now uses `_haversine_m`, a copy of `haversineDistance` (`haversine.psv` keeps them equal).
- B2: the older estimate without a router (1.3 × haversine pickup → dropoff) fell inside the
  tolerance when the stops were near the line, near the 10 km long-trip filter. It is now
  recognised by its exact value (±1 m) and replaced, like a distance more than 100 m under the
  app's line through the stops, by round(1.3 × that line): what the app's estimate without a router
  gives now.

## After the extra round (Codex, BLOQUEADO): stop guessing the origin

The extra round found that recognising the older fallback by its value replaces a real router
route that happens to equal 1.3 × the direct line (B1), that stops inserted one by one lose the
correction after the first (B2), and that removing one of several stops could leave less than the
line through the stops left (B3). Every guess at where a booked distance came from left an edge.

Final rule:
- Booking stops: the app's distance is kept, always. The app's estimate without a router goes
  through the stops since this change; an older app without a router keeps the distance (without
  the stops) it showed at booking. Accepted residual: for those rides the long-trip dispatch
  preference can see a shorter ride, as the rider did.
- Same detour (arrival, departure): nothing changes.
- Changed stops: base + new detour, never under the app's straight line through the stops left
  (`_haversine_m`, the copy of `haversineDistance`).

## After extra round 2 (Codex, BLOQUEADO): plausibleRoute's own lift

Keeping every booked distance let an older app's estimate without a router (stops left out) cap
the distance travelled in the three trip summaries (1.5 × the estimate): 13.5 km became 1.9 km.
The booking now applies the app's own rule: a booked distance more than 100 m under the straight
line through the stops (`_haversine_m`) is lifted to that line, otherwise kept. A current app
already did that lift, so its routes are never touched; the lift only raises, so stops inserted
one by one end on the same distance. Residual: an older fallback whose stops lie within 100 m of
the line keeps its distance (Y2).

Found by the review, not caused by this change (own tickets): a ride whose estimate is over
200 km and that ends without usable GPS sends that estimate as `actual_distance_m`, which the
server rejects over 200000 m (TG-397, see "The 200 km cap" below); the address mirror test of
`search-places-google` fails on a CRLF checkout.

## After extra round 3 (Codex, BLOQUEADO)

- B3 (concurrency): the recalc read the ride, the detour, the snapshot and the stops' coordinates in
  separate statements without a lock; a stop committed in between left a stored base that a later
  stop doubled (30947 m against 21602 m), and the same window could already drop a new stop's
  surcharge from the fare. The recalc now takes the ride's row (`FOR NO KEY UPDATE`) first: the
  same lock order as before (the waypoint row, then the ride, which the old body updated last).
  The rehearsal reproduces the race by giving the recalc a 2 s sleep (K1): it fails without the
  lock and passes with it.
- B2 (stops one by one): the lift was applied to the distance an earlier stop had already lifted.
  The snapshot keeps the distance the app booked (`booked_distance_m`) and the rule is applied to
  it: one by one and in one statement end the same (W1).
- B1 (> 200 km without GPS against the 200000 m check): own ticket, TG-397.

## After extra round 4 (Codex, BLOQUEADO)

- B2: the web's "add a stop" preview still promised the added minutes at 25 km/h. It now uses
  `addedTripMinutes` (`@tricigo/utils`): the difference between the two totals the trip will show,
  with the vehicle's model the server now uses. Tested in `geo.test.ts` (4001 m to 8000 m: +15 min
  triciclo, +13 min moto; the old preview said +10 for both). No screen test: the flow goes through
  the address search.
- R1: K1 now waits for session A by its PID, stops if it failed, and checks both rides have their
  three stops. A copy where session A fails ends with exit 2, no PASS.
- B1 (> 200 km without GPS against the server's 200000 m check), raised again: not fixed here
  (TG-397).

## The 200 km cap (TG-397)

Earlier versions of this plan said the cap also stops rides without stops. Checked on 2026-12-20,
that is wrong in practice: the app refuses a booking over 50 km in a straight line from pickup to
dropoff (`getLocalFareEstimate`), so only stops, which that check does not count, can take an
estimate over 200 km. In production the longest booked distance is 50.6 km without stops and
8.8 km with stops, over 20 rides with stops. Luis decided on a separate ticket and to open the PR.

Since the access review below, this change no longer makes the cap easier to reach: over 200 km
the ride has the distance the server measured before. TG-397 is only about rides that are over
200 km by that measure too.

## Access review (after merging master, 2026-12-20)

- P2, caused by this change: the recalc kept the rider's `estimated_distance_m` with no upper
  limit. A declared 2147483647 m overflowed a sum, the trigger swallowed the error and the stops
  had no surcharge (1500 instead of 2364 in the rehearsal, V1 and V4). Now a booked distance over
  200000 m is not kept, and no change of stops takes a ride over it when the server's own measure
  does not (V1-V6). The limit suggested by the reviewer (4 x the line + 5 km) was not used: stops
  are inserted one by one, and with only the first one in, a real route through all of them can be
  over that.
- P3: the migration now checks that clients cannot execute any of its three functions. Production's
  grants were read on 2026-12-20 and are closed.
- Another finding is already on master and not caused by this change; it is reported to the team apart.

## After extra round 5 (Codex, work-id tg353-stop-duration-r7, BLOQUEADO)

It accepted the 200 km cap as bounded by this change (3.5 million combinations, none worse than
the old measure).

- B1: the booked minutes had the same problem as the booked distance: kept with no upper limit,
  a huge declared value overflowed `tg_rides_validate_actuals` when the driver finished the ride.
  Now minutes over 8 hours (that function's own limit) are replaced by the vehicle's. The
  rehearsal has the live validator and a driver finishing the ride (U1-U4).
- R1, accepted: the web's preview gets the detour from the RPC in km with two decimals, so it can be
  up to 5 m off and, at the edge of a minute, say one minute less than the trip will show. Fixing
  it means redefining the preview RPC.
- R2, not caused by this change: the address mirror test on a CRLF checkout.

Round 2 of the same work-id (FIX_NAO_CONFIRMADO) accepted the recalc's part and asked for the other
half: the check of a finished ride itself. `tg_rides_validate_actuals` now multiplies the ride's
estimates in bigint; its limits and warnings stay (U5-U8).

## Extra round 6 (Codex, work-id tg353-stop-duration-r8): APPROVED_WITH_RESERVATIONS at bda8ce93e

- R1, accepted: for a ride whose stops were measured before the migration, the web's preview counts
  from the vehicle's minutes and not from the old ones stored, so it can say +3 when the trip moves
  from 15 to 23. Only rides in progress when the migration is applied, and only once per ride.
- R2, not caused by this change: the address mirror test on a CRLF checkout.

## Applied in production (2026-12-24)

00795 was applied by MCP on 2026-12-24 (version `20261224042002`), after a reverted rehearsal in
production with the final file (md5 `e09495a2…`): a booking with a stop, a stop added during the
trip, the fare and commission when the driver finished, and a ride with a huge stored estimate
finished. Checked by object afterwards: the bodies with the expected md5, no `\r`, and no client
EXECUTE on the three functions.

## Merge of master (2026-12-24)

`master` was merged into the branch (2b4f3a770) to clear the PR's conflict. The only conflict was
the import line of `apps/web/src/app/track/[id]/page.tsx` (master's line plus `addedTripMinutes`).
Master changed `ride.service.ts` and that page too, so the review line went stale and a new round
(r9) reviews the merged result.

## Extra rounds 7 to 9 (Codex, work-ids tg353-stop-duration-r9, -r10, -r11)

- r9, on the merged result (281c485c5): APPROVED_WITH_RESERVATIONS. R1 (P2): after a support service
  change the trip keeps its stored minutes, but the web's preview counted from the new vehicle's, so
  a car trip of 6000 m (914 s) moved to a triciclo showed +4 for a 1 km stop instead of +10. Fixed
  in 96ce39e4e: `addedTripMinutes` takes the minutes the trip shows as its base.
- r10 (96ce39e4e): APPROVED_WITH_RESERVATIONS. R1 (P2), a regression of that fix: a stop with no
  detour showed the vehicle's difference (+6), while the server keeps the minutes when the distance
  does not change. Fixed in e48fef83b: no detour adds 0.
- r11 (e48fef83b): APPROVED_WITH_RESERVATIONS, accepted:
  - R1: a first stop with no detour on a trip booked under the straight line through the stops: the
    server lifts the distance to that line and the minutes with it, the preview says +0.
  - R2: the preview RPC rounds the detour to 0.01 km, so 1 to 4 m reads as none, and at the edge of
    a minute a larger detour can be one short.
  - R3: the pre-existing CRLF mirror test.

  R1 and R2 only touch the preview before confirming, never the fare. A precise preview needs the
  preview RPC (`estimate_waypoint_surcharge_preview`) to return the resulting duration, in a new
  migration.

