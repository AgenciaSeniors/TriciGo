# TG-89 — Routes a vehicle can legally follow

**Design for discussion, 18 December 2026.** Reviewed against `97b084b7`.
No production reads, route requests with personal data, tariff changes or implementation.
The real-trip comparison below is a prerequisite for choosing an engine. No results are
available yet. The ticket supplies the tunnel rule as a product requirement. Operations
still needs to confirm each rule, direction and affected vehicle with a local source.

## Decision in brief

The same two pins can have different legal distances. A motorbike and a car currently
share the same route request. Changing the speed only changes the minutes. Changing
the directions URL alone would still leave a shared cache, a different voice route
and an unconditional fallback to a router that knows nothing about our rules.

**Recommendation to evaluate:** put one vehicle-aware decision on the server. Compare
Mapbox with point exclusions for public road restrictions against a private Valhalla
graph for the same synthetic pairs. Reuse Mapbox for the first public segment only if
both directions, route steps, cost, safety checks and the fare ceiling pass. Prefer
private routing where confidential policy or repeated failures rule out hosted search.
Keep the existing engine for routes proved unaffected. Defer the choice until the
aggregate study and provider checks are in hand.

## Where the numbers and lines come from

The provider order below follows executable calls. Several hook comments still
describe an OSRM-only route. See [the Mapbox change](https://github.com/AgenciaSeniors/TriciGo/pull/209)
and [the optional Google experiment](https://github.com/AgenciaSeniors/TriciGo/pull/446).

| Surface | Current behavior | Where to check |
| --- | --- | --- |
| Direct and multi-stop geometry | Optional Google Directions via the Edge Function, then Mapbox Directions, then public OSRM. All three receive a driving route. Google defaults off in the repo, has a daily cap and its own cache. Live settings are unknown. | [fetchRoute, fetchMultiStopRoute](../../../packages/utils/src/geo.ts), [directions-google](../../../supabase/functions/directions-google/index.ts) |
| Quote on phone, web and support service change | The local estimate shares a request across service cards. A suspiciously short answer is raised by `plausibleRoute`. A missing answer falls back to straight-line distance × 1.3. Neither proves passability. | [getLocalFareEstimate](../../../packages/api/src/services/ride.service.ts), [support quote](../../../apps/admin/src/components/support/AssistServiceChange.tsx) |
| Rider map and moving driver | The booking line and live pickup or destination lines request geometry separately. Stops can change in flight. Web also computes a direct line for progress and a separate driving-time ETA to the current target. | [app line](../../../apps/client/src/hooks/useRoutePolyline.ts), [moving line](../../../apps/client/src/hooks/useDriverToPickupRoute.ts), [web booking](../../../apps/web/src/app/book/page.tsx), [tracking map](../../../apps/web/src/app/track/TrackingMap.tsx), [web ETA](../../../apps/web/src/app/track/%5Bid%5D/page.tsx) |
| Pickup ETA before a booking | The app estimates from haversine distances to nearby vehicles. Web picks a nearby vehicle per type, then Mapbox Matrix or OSRM Table with a vehicle time adjustment. A driver across the water can look closest. | [nearestDriverETA and etaByVehicleType](../../../apps/client/app/%28tabs%29/index.tsx), [fetchETAsToPickup](../../../packages/utils/src/geo.ts) |
| Live rider ETA | `useETA` uses the shared geometry and a distance-based fallback. `RideActiveView` also requests Mapbox driving directly through `getRouteETA`, with a separate 30-second cache and first-stop estimate. | [useETA](../../../apps/client/src/hooks/useETA.ts), [active view](../../../apps/client/src/components/RideActiveView.tsx), [Mapbox service](../../../apps/client/src/services/mapbox.service.ts) |
| Offers and dispatch | Driver selection uses geographic distance, availability and eligibility. The offer card separately asks for a road distance to pickup. Vehicle identity matters again after reassignment. | [find_best_drivers](../../../supabase/migrations/00524_driver_network_expansion.sql), [chosen vehicle](../../../supabase/migrations/00745_multi_vehicle_drivers.sql), [offer card](../../../apps/driver/src/components/IncomingRideCard.tsx) |
| Driver navigation | The live line uses the shared router. Turn instructions use Mapbox driving with steps, then OSRM with steps. Driver ETA follows the matching leg of that route or estimates geometrically. Waze and Google Maps receive only a destination, so they can independently propose the tunnel. | [live line](../../../apps/driver/src/hooks/useLiveDriverRoute.ts), [turns and reroutes](../../../apps/driver/src/hooks/useInAppNavigation.ts), [ETA](../../../apps/driver/src/hooks/useDriverETA.ts), [external navigation](../../../apps/driver/src/utils/navigation.ts) |

### What is priced

- Direct fares use road distance and neutral driving duration. The rider sees
  `calculateTripDuration` at vehicle-specific speeds. Keep those two clocks separate
  even when using motorcycle costing to choose edges. Establish a neutral duration
  **over the approved path** before comparing prices. Preserve time-based
  `triciclo_cargo` pricing, the service floor, weather and zone rules.
- With stops, direct fare plus **one** server surcharge is the contract. The preview
  uses [00633](../../../supabase/migrations/00633_preview_stops_surcharge.sql).
  [00386 waypoint pricing](../../../supabase/migrations/00386_waypoint_additive_surcharge_pricing.sql)
  uses the extra geodesic distance × 1.3, rate and surge. It can rewrite both
  `rides.estimated_distance_m` and the estimate snapshot distance. A legal detour
  through a stop may therefore be underpriced even after fixing direct routing.
  Compare the current surcharge with one based on the nonnegative difference between
  legal via and legal direct distances. Changing that rule requires separate approval.
  In either case keep preview, add, edit, remove and charge consistent, preserve
  the direct discount base and never add the detour twice.
- [00725](../../../supabase/migrations/00725_zone_fare_minimums.sql) checks a client
  fare against the highest applicable component rates with an allowance of
  `4 × straight_km + 5` at 6 min/km, surge and a 1.5 factor. The zone floor has
  a separate ceiling branch. For a synthetic straight line of 1 km the route
  allowance is 9 km. A legal 12 km route needs a **CUP** ceiling check, since
  length alone does not imply rejection. Replay both branches with actual rate
  bands. Preserve the guard and surface `fare_above_ceiling` before confirmation.
  If genuine quotes exceed it, consider a separately reviewed exception bounded
  by a fresh server-computed quote. Never raise the global limit to fit one case.
- [00537 completion](../../../supabase/migrations/00537_sync_far_pin_override_and_server_distance.sql)
  uses a positive server trail distance when available, otherwise the submitted
  distance, which can itself be the [driver's estimate](../../../apps/driver/src/hooks/useDriverRide.ts).
  With an estimate snapshot, the gross fare follows its agreed total, with discounts
  and waiting handled separately. The legacy path without one can use measured
  distance capped at 1.3 × a positive estimate and neutral 40 km/h time. A longer
  GPS trail therefore does **not** generally recover the missing fare. A reroute
  during a trip must preserve the agreed price.

## Restriction inventory for Operations

| Rule | Vehicles and actions | Evidence and handling |
| --- | --- | --- |
| Havana Bay tunnel | Both directions excluded for standard and sports motorcycles and all tricycles. Cars and comfort cars remain eligible absent a separate closure. | Confirm both directed segments and connectivity from lawful public data and local signage. OSM `tunnel=yes` describes structure only. Inspect `motorcycle=no`, general access and direction-specific exceptions. |
| Restricted area | All services, including pickup approaches, stops, drop-offs and deliveries. Reject entry, transit and pins inside or on a prohibited boundary. | Only authorized private records. Return a generic unavailable result. Never disclose the boundary, its category or a nearest point on it. |
| Private premises | Public access ends at an approved entrance. No through route. Apply to all vehicles unless explicitly authorized. | Inspect `access=private`, `motor_vehicle`, barriers and entrances. Offer only a verified public-side meeting point and ask for confirmation before replacing the pin or repricing. |
| One-way, turn or pedestrian restriction | Direction, time and mode dependent. A car permission need not extend to motorcycles or tricycles. | Check `oneway`, turn relations, `highway=pedestrian`, conditional access and posted exceptions. Verify the reverse trip too. |
| Temporary closure | Affected vehicles, directions and local validity window. | Dated authority notice or reviewed field report. Record start, review date, expiry and restoration evidence. |

No Cuba-wide tag completeness figure is established. Sample public road segments
against a dated OSM extract and field confirmations. Record missing, stale and
contradictory tags by class. Review both directions after every graph refresh.
A missing tag is inconclusive. Keep private corrections separate from public map edits.

An operations view should show proposed, reviewed, effective and retired rules.
Record an owner, evidence, affected modes, direction, effective dates, exceptions,
public entrances, version and review history. Require an independent reviewer and
synthetic preview before publication. Notify owners of expiring rules and preserve
a last known safe policy. Escalate overdue safety reviews instead of silently
reopening a blocked area. Restrict sensitive editing to explicitly permitted staff,
audit access and exclude raw shapes from clients, ordinary admin views, analytics,
logs, screenshots, support exports and third-party requests.

## Provider trade-offs and cost

| Candidate | What can be controlled | Limits and operating cost |
| --- | --- | --- |
| Mapbox Directions | [RouteOptions](https://github.com/mapbox/mapbox-java/blob/main/services-directions-models/src/main/java/com/mapbox/api/directions/v5/models/RouteOptions.java) documents `exclude=point(longitude latitude)`. Driving, driving-traffic, walking and cycling profiles do not give a Cuban tricycle profile. | Lowest infrastructure burden. Confirm [API availability, point count, profile support](https://docs.mapbox.com/api/navigation/directions/) and [account rates](https://www.mapbox.com/pricing/) before relying on this. A point can snap to an adjacent road. It does not define an area or guarantee a compliant Matrix answer. Validate the entire returned path and each leg. |
| Private OSRM | Prepare graphs with [Lua profiles](https://github.com/Project-OSRM/osrm-backend/blob/master/docs/profiles.md) for each access class. The [HTTP API](https://github.com/Project-OSRM/osrm-backend/blob/master/docs/http.md) excludes prepared combinations of classes. | Provision extract, processing, graph copies, updates and failover. New arbitrary boundaries need preprocessing or an independent policy layer. The public service cannot load our profiles. The [car profile](https://github.com/Project-OSRM/osrm-backend/blob/master/profiles/car.lua) prioritizes motorcar, motor vehicle, vehicle and general access tags. |
| Private Valhalla | [Motorcycle costing](https://github.com/valhalla/valhalla/blob/master/src/sif/motorcyclecost.cc), [exclude_polygons and exclude_locations](https://github.com/valhalla/valhalla/blob/master/src/worker.cc). Define tricycle access separately. | Own tile builds, memory, monitoring, high availability and rollback. The [configuration generator](https://github.com/valhalla/valhalla/blob/master/scripts/valhalla_build_config) reviewed sets defaults of 10,000 m total perimeter, 100 vertices and 50 excluded locations. Check the deployed version and [limit handling](https://github.com/valhalla/valhalla/blob/master/src/loki/worker.cc). Never drop excess rules to obtain a route. |

**Sizing example, hypothetical.** At 500 completed trips/day for 30 days, two
additional uncached calls per completed trip add 30,000 calls/month. Separately
count abandoned quotes, stops, pickup checks, retries, live reroutes and matrix
elements. Compare the bill at each usage tier with current usage. The historical
USD 10–15/month marginal estimate in PR #209 predates this change. For private
engines cost two serving replicas, peak build capacity, duplicate storage during
refresh, traffic, monitoring and staff hours at the operating rate. Compare monthly
cost per successful legal quote and p95 latency under the same workload. No current
vendor quote or host benchmark has been obtained.

**External comparison still open.** For Uber, check designated pickup zones and
airport meeting points. For DiDi, check how the app handles a pin outside service
and whether moving it triggers a fresh quote. For Yango, check permitted pickup
suggestions and driver guidance after a change. Capture a public operator source,
market, date and observed behavior per result. These are research questions.
No evidence reviewed here establishes how these companies implement road bans.
A pickup suggestion alone cannot establish route enforcement.

## Proposed behavior to validate

1. Resolve the service and the physical vehicle on the server. Moto Deportiva
   inherits motorcycle restrictions and keeps its own pricing offset and minimum.
   Every tricycle variant follows the tricycle rules. [Delivery](../../../packages/utils/src/delivery.ts)
   ordinarily combines the vehicle slug and cargo mode. Require an explicit
   eligible vehicle for ambiguous legacy `mensajeria` requests. Never default to a car.
2. Screen original pins, snapped road points, ordered stops, approach legs and
   any suggested entrance. Recheck saved places, pin changes, service switches,
   support changes and new stops. A confirmed entrance must be consistent on the
   rider map, driver destination and arrival checks. Keep existing GPS gates.
3. Obtain legal direct and via paths. Validate all segments against the effective
   policy, including segments crossing a boundary between two valid vertices.
   Distinguish road level and direction at tunnels and overpasses. Reject routes
   too simplified to verify. Apply the same checks to every alternative and
   every fallback. If no safe path can be verified, withhold the affected quote
   or guidance and give an actionable retry or alternative. Do not draw a line
   across water or silently retry without exclusions.
4. Bind the quote to caller, class, service, cargo mode, confirmed points in order,
   tariff, policy revision and expiry. Revalidate atomically at creation and on
   changes through server-owned operations. Requote a changed total and require
   confirmation. Cover [delivery creation](../../../supabase/migrations/00733_create_ride_with_delivery.sql),
   scheduled requests, older clients and direct writes. Enforce the decision
   server-side even when a client cannot display the new controls.
5. Reuse geometry only across genuinely equivalent requests. Include routing
   class, ordered points, direction, revision, time window, provider, graph
   version and whether steps are required in cache and in-flight keys. Invalidate
   on a policy change. The existing six-decimal estimate keys, 30-minute
   five-decimal route cache and four-decimal Google cache do not encode policy.
   Never send restricted shapes to a hosted provider or expose them in results.
6. Use geographic proximity to shortlist drivers. Check legal approach to pickup
   and onward reachability with the chosen vehicle before an affected offer.
   Recheck at acceptance and [redispatch](../../../supabase/migrations/00753_redispatch_on_driver_cancel.sql).
   Keep network calls outside database locks and verify that the decision still
   matches the locked ride, version and vehicle. Preserve offer retries and expiry.
7. Compute the displayed path, steps and ETA from the same approved leg. Reject
   stale answers after a driver, vehicle, stop, destination or policy change. Keep
   remaining-distance and voice progress synchronized. Where external navigation
   cannot preserve a restriction, keep guidance in-app. Offline, retain only a
   still-valid approved leg. On expiry or deviation suppress unverified turns,
   preserve trip state and provide a safe recovery path.

## Measurement required before choosing

An authorized analyst should run this comparison **in place** on a read-only
source. Share only aggregates meeting the organization's privacy threshold.
Do not copy GPS points, coordinates, identifiers, exact times or small cells to
a PR, Jira, a vendor or a local fixture.

1. Freeze the study window, graph date and cohort rules before inspecting errors.
   Start with the latest 90 days covered by retained GPS data. Record any shorter
   period. Select completed non-test rides with pickup and destination in opposite
   public shore catchments in both directions. Check crossing using independent
   trail evidence. Select by geography before looking at discrepancy. Split
   motorcycles and tricycles, distinguish cargo, and retain comparable cars and
   same-side trips as controls.
2. Use the original confirmed quote's positive distance in meters, reconciling
   the estimate snapshot against the ride. Keep unchanged trips without stops as
   the primary cohort. Separate edited destinations, changed service, stops,
   reassignment, missing original estimates and ambiguous vehicle identity. A
   current snapshot may have been overwritten. Never infer the original provider
   from today's flags.
3. Reconstruct distance from the final assigned driver's `ride_location_events`
   between pickup and first destination arrival, or completion if absent, using
   [00744 server event boundaries](../../../supabase/migrations/00744_ride_real_duration.sql).
   Apply [00692 driver scoping](../../../supabase/migrations/00692_trail_current_driver_only.sql)
   and the 00537 ordered trail rules (ignore jitter under 3 m, reject jumps above
   35 m/s). Check clock drift, duplicates, replay, endpoint coverage and gaps.
   Separate low-quality or ambiguous traces and publish exclusion counts. Compare
   with the server distance as a diagnostic. A fallback value identical to the
   estimate cannot establish GPS accuracy.
4. For each eligible trip calculate signed error in meters as trail minus quote,
   absolute error, and percentage error relative to quote. Report count, median,
   p90, share underestimated and GPS coverage by vehicle and direction. Repeat
   with stricter quality filters. A gap through a tunnel can bias even the car
   control. With insufficient evidence report uncertainty and arrange consented
   field checks on permitted roads.
5. Independently replay synthetic public pairs on the candidate engines, holding
   tariff inputs fixed. Compare legal distance, neutral duration, displayed
   minutes, change in integer CUP, rejected quotes, latency and cost. Report
   ceiling hits separately. A long historical trip alone does not identify a
   routing error or justify changing a fare.

## Acceptance cases and decision gates

| Test with synthetic data | Expected evidence |
| --- | --- |
| Same pins, simultaneous car, motorcycle, sports motorcycle and tricycle requests, both directions | Legal paths per class, no cache leakage, no forbidden maneuver, cars retain the permitted option. |
| Endpoint inside, edge crossing with both endpoints outside, stop behind a gate, one-way reversal, temporary closure at expiry | Denial or explicit entrance confirmation as appropriate. No sensitive geometry in client responses or logs. |
| Google on/off, missing token, provider ignores exclusions, oversized polygon, network failure, stale cache, old app | A prohibited path cannot become a confirmed ride or spoken instruction through a fallback. |
| Offer, cancellation, new driver, stop edit during reroute, external navigation, offline recovery | One active leg, lawful approach and updated instructions. Repeated actions preserve existing state and payment invariants. |
| Minimum, weather, discount, zone, cargo, stop added twice, no snapshot, price near ceiling | Preview and server agree. Accepted total survives a detour. No double surcharge or global relaxation of the price guard. |

**Pending decisions.** Operations must verify the public restriction inventory
and approve the data study. Product should review its results, fallback experience,
provider costs and any proposed stop-pricing change. Only after the design is
approved should a separate implementation plan enter money, dispatch and access
review. The code PR requires independent cross-review and explicit merge approval.
