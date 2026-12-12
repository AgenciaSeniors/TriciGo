# Zone fare minimums (TG-36, part B): design

> **Status:** approved by Eduardo on 2026-12-05 ("Sí, con esas": the recommendations of decisions
> 1 to 4). Decision 5 had no recommendation and stays open; until he answers, the point stays
> outside the airport (see "Decisions"). Implementation plan:
> `docs/superpowers/plans/2026-12-05-zone-fare-minimums.md`.

**Goal:** a ride that starts or ends at José Martí airport costs at least 25 USD in Auto and 30 USD
in Confort. Playas del Este is a second zone, set up but off until Eduardo turns it on. Triciclo and
moto do not change.

**Decided by Eduardo (2026-12-05, TG-36 comment 10209):** zone prices yes; start with the airport,
25 USD Auto and 30 USD Confort; Playas del Este as a second, configurable zone. The market prices
behind it are in TG-36 comment 10200 (airport ↔ La Habana 25 to 40 USD by taxi or transfer;
TriciGo today 15 to 24 USD in Auto and 19 to 31 in Confort, depending on the time band).

---

## What exists today (measured in production, 2026-12-05)

- **`zones`** has 4 rows (Vedado, Centro Habana, Habana Vieja, Miramar): seed rectangles that no
  fare code uses. Only `get_driver_earnings_by_zone` reads the table, and no driver has a
  `zone_id`. `boundary` is a `geography` polygon. Anyone can read the table (`z_select` is `true`);
  admins write it. The panel page Configuración → Zonas lists the zones and lets an admin rename
  them and turn them on or off; it cannot draw or edit a boundary.
- **`pricing_rules.zone_id`** exists and is NULL in all 20 rows. Nothing reads it: the apps pick the
  rule with `matchPricingRule` (`packages/utils/src/fareCalculator.ts`), which only looks at the
  time window and the day of the week, and the snapshot's rule lookup does the same. The panel's
  "new pricing rule" form offers a zone selector anyway: a rule created with a zone today would be
  applied **citywide** by every app.
- **Who computes the fare:** the device, in `rideService.getLocalFareEstimate`
  (`packages/api/src/services/ride.service.ts`), with the rates it reads from `pricing_rules` and
  `service_type_configs`. The server does not recompute it. It checks a **floor**
  (`tg_rides_validate_estimated_fare`, BEFORE INSERT: the service's `min_fare_cup`) and, for
  clients, a **ceiling** (00631). The estimate snapshot stores the declared fare as the total, and
  `complete_ride_and_pay` charges that (strict parity). Support's service change
  (`_ride_service_change_error`, 00628) takes a fare computed in the panel and checks it against
  the service minimum and 5 × the old fare.
- **Demand at the airport:** 10 requests in 180 days, all in triciclo or moto, 2 completed. **No
  Auto or Confort request ever started or ended there**, so the minimum would not have changed any
  past ride.
- **App versions** (`app_opens`, rider app, last 14 days): 1.8.1 in 478 installs, 1.8.0 in 98
  (17 %). OTA updates reach 1.8.1 only.

## Approaches considered

1. **New table `zone_fare_minimums` that points to `zones` (recommended).** The installed apps do
   not read it, so nothing changes for them by accident; the new code reads it through one RPC.
2. **Zone rows in `pricing_rules`: rejected.** Every installed app would apply an airport row to the
   whole city, because `matchPricingRule` ignores `zone_id` and takes the first row whose time
   window matches.
3. **A point and a radius in `platform_config`: rejected.** The terminals are 1.6 km apart
   (Terminal 3 in the west, Terminals 1 and 2 in the east); one circle that covers them takes in
   the houses and hostels around the airport. It also could not be reused for Playas del Este.

How the app learns the minimum:

- **An RPC that answers for a pickup and a dropoff (recommended).** PostGIS decides, with the same
  check the server uses for the floor and the ceiling, and the polygons never travel to the phone.
  The four service cards of the home screen share one call per route (the same dedupe the route
  and the weather surge already use).
- Download the polygons and test the points in JavaScript: rejected. It duplicates the geometry
  check in two languages, and a difference between them means the server rejects a fare the app
  showed.

## Design

### Data

- **Zones** are rows of `zones`, as today: `Aeropuerto José Martí` (active) and `Playas del Este`
  (`is_active = false`). Turning a zone on or off is the existing toggle in Configuración → Zonas.
  They keep `type = 'operational'`: adding a value to the `zone_type` enum needs its own migration,
  and nothing reads the type for logic.
- **`zones.boundary` becomes `geography(MultiPolygon, 4326)`** (it is `geography(Polygon)` today),
  because the airport is three separate circles. The 4 existing rows convert with `ST_Multi`.
  Nothing depends on the type: no view reads the column, the panel never selects it, and
  `get_driver_earnings_by_zone` uses `ST_Contains` on a geometry, which takes both.
- **`zone_fare_minimums`** (new):

  | Column | Meaning |
  |---|---|
  | `zone_id` | FK to `zones`, `ON DELETE RESTRICT` |
  | `service_type` | `auto_standard`, `auto_confort`, … (UNIQUE with `zone_id`) |
  | `min_fare_usd` | The minimum, source of truth (`> 0`) |
  | `min_fare_cup` | Derived from the current exchange rate |
  | `is_active` | Turns one service's minimum off without touching the zone |

  RLS on; read for everyone (prices are public, like `pricing_rules`), write for super_admin only
  (like `pricing_rules`, 00292); explicit GRANTs including `service_role` (CI's
  `check:migration-grants`). `recompute_cup_from_usd_prices()` is patched in place (md5 guard) to
  also derive `min_fare_cup`, so the minimum follows the dollar like every other price.
- Seeded rows: airport Auto 25 USD and Confort 30 USD (24,500 and 29,400 CUP at 980). Playas del
  Este is created off and **without minimums**: turning the zone on does nothing until a migration
  adds the values Eduardo picks (decision 4), so nobody can switch on a beach price by accident.

### When a minimum applies

- **One end inside the zone and the other outside** (the ride enters or leaves it). A ride with both
  ends inside keeps the normal fare: a transfer between Terminal 3 and Terminal 1, or a ride inside
  Guanabo, should not cost 25 USD (decision 2).
- **Passenger rides only** (`ride_mode = 'passenger'`): deliveries keep their vehicle price
  (decision 3).
- Only the services that have a row: Auto and Confort. Moto Deportiva follows the moto, so it is
  never affected.
- If the two ends were in two different active zones, the higher minimum wins.
- The zone minimum works like the band's minimum fare: `fare = max(base + km × per_km + min ×
  per_min, band minimum, zone minimum)`. The weather surge and a pricing experiment multiply it,
  the stops surcharge adds on top, and promotions discount from it, exactly as with the band
  minimum today. An experiment may raise the zone fare but never take it under the zone minimum
  (review of #1377): the quote stops at the minimum after the experiment, support's re-quote too,
  because the server's floor is the bare minimum. The conservative choice until the owner decides
  otherwise; no experiment exists today.

### Server

- **`_zone_fare_minimum(service_type, ride_mode, pickup, dropoff)`**: returns the minimum in CUP and
  the zone (NULL when none applies). One helper used by everything below, so the RPC and the
  server's checks cannot disagree.
- **`get_zone_fare_minimums(pickup_lat, pickup_lng, dropoff_lat, dropoff_lng)`**: the RPC for the
  apps. Returns one row per service with a minimum for that pair of points (service, CUP, zone
  name). Executable by `anon` and `authenticated` (the web quotes before sign-in).
- **Ceiling (00631), patched in place:** `GREATEST(GREATEST(highest band minimum, route formula) ×
  surge × 1.5, zone minimum × surge × highest active experiment)`. The zone term has no 50 % on top
  (see "Promo collusion" under Risks). Without this, a legitimate short airport ride is rejected: Auto from the
  terminal to a hostel 500 m away has a ceiling of 19,980 CUP today, under the 24,500 minimum
  (Confort: 27,600 under 29,400).
- **Floor, patched in place:** for clients, a fare under the zone minimum is rejected with `P0001`,
  `DETAIL = 'zone_fare_minimum'` and a sentence in Spanish. It only runs when
  `platform_config.zone_fare_floor_enforced` is `true` (decision 1). The ceiling change does not
  depend on the switch.
- **Snapshot:** two new nullable columns in `ride_pricing_snapshots`, `zone_min_fare` and
  `pricing_zone_id`, written by `_write_ride_estimate_snapshot` (patched in place). The charge does
  not change (the total is still the declared fare); the columns let a report count the rides that
  paid the airport minimum.
- **Support's service change** (`_ride_service_change_error`, patched in place): the floor and the
  5 × range include the zone minimum. Today a moto request at the airport (about 4,000 CUP) could
  not be switched to Auto at 24,500 (`fare_out_of_range`).
- **`pricing_rules.zone_id`:** a `CHECK (zone_id IS NULL)` and the zone selector removed from the
  panel's pricing form, so nobody can create a rule the apps would apply citywide.

Every patch starts from the live body (`pg_get_functiondef`) with an md5 guard, as in 00628 and
00708; a later migration that redefines any of these functions has to keep the zone lines.

### Apps (rider app, web, panel)

- `getLocalFareEstimate` calls the RPC once per route, deduped across the four service cards, and
  uses `max(band minimum, zone minimum)` before `calculateBaseFare`. Any error (including
  `PGRST202`, the migration not applied yet) means "no zone minimum": the quote never fails because
  of the zone.
- `FareEstimate` gets two optional fields, `zone_min_fare_cup` and `pricing_zone_name`. The rider
  app and the web show one line under the price when the minimum applied: "Tarifa mínima de zona:
  Aeropuerto José Martí" (es/en/pt). The driver's offer card is unchanged: it already shows the fare.
- `createRide` turns `DETAIL = 'zone_fare_minimum'` into an `AppError` with the server's sentence,
  like `fare_above_ceiling`.
- The panel's re-quote (`/rides/[id]/assist`) uses the same function, so support quotes the minimum
  with no extra work.
- Ships by OTA to 1.8.1, plus the web and panel deploys.

### Installed apps

- 1.8.1 gets the new estimate by OTA; the first session after the OTA still runs the old bundle.
  1.8.0 (17 % of the rider installs) never gets it and keeps quoting the old fare.
- With the floor switch **off**, an old app books at the old fare and the server accepts it: the
  rider pays what they saw, never more. With the switch **on**, an old app gets the error "Actualiza
  la app para pedir este viaje" at the airport, in Auto and Confort only.
- Recommendation: launch with the switch off and turn it on with the 2.0.0 update, or when 1.8.0 is
  under 5 % of the openings. The floor only guards against a modified client: the server already
  accepts any declared fare between the floor and the ceiling today (it does not recompute it).

### Geometry

- **Airport:** the union of three circles, so the houses and hostels around the airport stay out:

  | Area | Center | Radius |
  |---|---|---|
  | Terminal 3 (international, the main curb) | 22.9972, -82.4070 | 400 m |
  | Terminal 2 | 23.0019, -82.3962 | 150 m |
  | Terminal 1 (domestic, Avenida Van Troi) | 22.9962, -82.3928 | 200 m |

  Measured on production data: 9 of the 10 past airport requests fall inside, and so do the 7
  airport places listed at Terminal 2. The one outside is a point named "Aeropuerto José Martí" at
  22.9892, -82.4092, 950 m south of Terminal 3; decision 5 is whether it belongs to the airport.
  Terminal 1 has 200 m because a barbershop of the neighbourhood to its east sits 260 m from its
  center. Terminal 2 has the small circle because the Alturas del Aeropuerto neighbourhood starts
  right behind it: the nearest place to stay ("Hospedaje MIGABY") is 71 m outside the zone, the next
  ones ("Cuba Hostal Aeropuerto", "Hospedaje Anyely", "Hostal Aeropuerto") 280 to 353 m.
- **Playas del Este:** the coastal strip north of the Vía Blanca from Bacuranao (-82.245) to the east
  end of Guanabo (-82.10), between latitude 23.155 and the sea. It starts off; the exact polygon is
  checked on a map before turning it on.
- Editing a boundary is SQL (or a migration) for now: the panel cannot draw polygons.

## Decisions (Eduardo, 2026-12-05)

1. **Server floor:** off at launch (`zone_fare_floor_enforced = false`), on with the 2.0.0 update.
2. **Rides with both ends inside the zone** keep the normal fare.
3. **Deliveries** keep their price.
4. **Playas del Este:** the zone is created off and without minimums until Eduardo picks them. For
   reference, the market quotes 55 USD for a transfer from La Habana; with the airport's 25 and 30
   USD, Centro ↔ Santa María del Mar (22 km, 19 to 30 USD in Auto today) would cost at least 25.
5. **The point at 22.9892, -82.4092:** open. It stays outside the airport for now; adding it later
   is a fourth circle in a small migration.

## Rollout (each step with its own OK)

One PR holds the migration and the app changes; each half works without the other, so the
production steps can go in any order:

1. **Merge:** deploys the web and the panel. Until the migration is applied, the RPC is missing
   and every quote stays as today.
2. **Apply the migration:** table, zones, helper, RPC, the in-place changes of four functions (the
   fare trigger's ceiling and switchable floor, the snapshot, the service change, the recompute),
   the `zone_id` CHECK. The installed apps keep quoting the old fare and the switch is off, so
   nobody is rejected.
3. **OTA** to 1.8.1: the rider app quotes the minimum.
4. **Measure** with the TG-36 query (airport requests and how many paid the minimum, from the
   snapshot).
5. **Turn the floor switch on** when decision 1 says so.

## Testing

- **SQL rehearsal** (`supabase/tests/<n>/`, PostGIS): the helper applies the minimum when only the
  pickup or only the dropoff is inside, not when both or neither are, not for an inactive zone or
  rule, not for a delivery; the RPC answers as `anon`; a 500 m Auto ride from Terminal 3 at 24,500
  passes the ceiling (and fails it without the patch); with the switch on, 24,499 is rejected with
  `zone_fare_minimum` and 24,500 passes; with it off, both pass; the snapshot records the zone; the
  service change accepts Auto at the minimum; the recompute derives `min_fare_cup`; a pricing rule
  with a `zone_id` is rejected. Negative proofs of every md5 guard and assertion, and a CRLF copy.
- **Unit (vitest):** `getLocalFareEstimate` applies the minimum from the RPC, ignores an RPC error,
  and makes one RPC call for the four services of a route.
- **Screen test** (`@tricigo/screen-test`): booking from the airport in Auto shows the minimum line
  and sends the minimum in the INSERT.

## Risks and limits

- A rider can set the pickup just outside a circle (a short walk) and pay the normal fare.
  Accepted: the circles are drawn around the curbs.
- The weather surge multiplies the minimum, as it does with every band minimum.
- The server still does not recompute the fare (pre-existing): between the floor and the ceiling,
  a modified client can declare less. The switch closes that only for the zone minimum.
- **Promo collusion (money review, 2026-12-05).** A promo above the commission (25 % against 15 %)
  pays the driver 10 % of whatever fare fits under the ceiling, once per phone. The zone term of
  the ceiling is the minimum times the declared surge and the highest active experiment, with no
  50 % on top: at surge 3 a 500 m airport Auto tops out at 73,500 CUP (7,350 for the driver),
  against 59,887 outside the zone. With the 50 % it was 110,250. The real lever is the surge: the
  client declares it and 00631 only bounds it to [1, 3]. Tying it to `get_weather_surge()` would
  close this for every ride; it is a follow-up, not part of this change.
- **Deliveries (money and access reviews).** The apps quote a delivery with the vehicle's slug and
  keep one quote per slug, shared with the passenger card. A passenger quote lifted by the zone
  minimum carries `delivery_estimate` (the same quote with the band minimum), and every place that
  picks a delivery price reads it through `estimateForRideMode`.
- **Admins and the zone (access review).** `zones` lets any admin write (00001). A trigger keeps a
  zone with minimums for the super admin: others may only rename it.
- **Locks when applying (access review).** A client's ride insert reads `pricing_rules` and then
  writes `ride_pricing_snapshots`. The migration takes both (and `zones`) in one LOCK at the start
  with a 500 ms lock_timeout, under production's 1 s deadlock_timeout, so in a cycle the migration
  gives up and the ride keeps its estimate snapshot.

## Out of scope

- Minimums by time band inside a zone, minimums for triciclo or moto.
- Long-distance fares between provinces (TG-33): the per-km price should fall with distance there,
  which is a different mechanism.
- Drawing zones in the panel.
