# TG-89: the surcharge of a stop across the bay

Follows `2026-12-23-tg89-vehicle-routes.md`. Migration 00829, not applied.

## The problem

With `vehicle_routes_enabled` on, a motorbike, a tricycle or a bicycle is priced the way round the
bay (#2076, 00813). The server measures the surcharge of the stops in a straight line, so a trip that
crosses the bay for a stop pays 1,266 CUP for 39.9 km of road.

## Decisions

1. **The server measures the way round itself.** It has no router and cannot trust a distance the
   client sends. It keeps today's formula, 1.3 x straight legs x the rate per km, and changes the legs
   that cross the bay.
2. **Two points draw the way round:** the head of the bay (23.1185, -82.3425) and, for the shore north
   of 23.14 up to the junction of the Vía Monumental (23.140, -82.300), that junction too.
3. **The direct trip is measured the same way**, so a stop that is already on the way round is not
   charged twice.
4. **Each ride keeps the rule it was requested with** (`stops_around_bay`), because the surcharge is
   computed again when the driver marks a stop. NULL, every ride before the migration, is the old rule.
5. **A car never changes**, nor any trip on one side of the bay.

## The measure

Roads of OpenStreetMap (Overture 2026-12-16.0) with our own OSRM, 600 random street points of the 15
municipalities, with and without the tunnel (`scripts/qa/vehicle-routes/build/matrix.py`).

| Road / result of the formula | p5 | median | p95 |
| --- | --- | --- | --- |
| Trips on one side, 1.3 x straight line (as today) | 0.87 | 0.99 | 1.28 |
| 48 trips between the two banks, today | 8.0 | 12.2 | 24.6 |
| 48 trips between the two banks, with the way round | 1.02 | 1.08 | 1.18 |

On 16,148 random trips that cross the bay for a stop and come back, the surcharge misses 4.3 km of road
today (median) and 1.0 km with the migration. It stays a little under the road on purpose.

## Order

1. Merge and apply 00829: nothing changes, the switch does not exist.
2. #2076 and the version of the apps that carries it.
3. Wait until few people use an older version (`app_opens`). An older app prices the direct trip
   through the tunnel, and the server takes it as paid the way round: a stop on the far side would
   then add less than today.
4. Create the switch and turn it on, at a quiet hour.

Better before step 4, in its own change: adding a stop to a company's ride above its cap leaves the
stop without a surcharge, because the trigger that prices the stops swallows the refusal (00341,
00625). It happens today; with the way round the amounts are 14 times larger.
