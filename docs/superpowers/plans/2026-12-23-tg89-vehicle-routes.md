# TG-89 · Where each vehicle cannot go, and how to respect it

Analysis and design for approval, 23 December 2026, measured on `7eba0610`. No product code, no
writes and no paid calls. It fills in the figures that
[the design of 18 December](../specs/2026-12-18-tg89-vehicle-routing-design.md) left open and
chooses a path. **The summary and the decisions for Eduardo are at the end, in Spanish.**

- Drawing: [tg89-vehicle-routes.html](../../mockups/tg89-vehicle-routes.html) (open it in a browser).
- Prototype and tests: [scripts/qa/vehicle-routes](../../../scripts/qa/vehicle-routes/README.md).

**In short.** Every route is a car's. A tricycle or a motorbike that crosses the bay is quoted,
drawn and guided through a tunnel it may not use. Keep the provider, check every route with our own
function, and when it uses the tunnel ask again with one waypoint at the head of the bay. First
delivery: that tunnel only.

## 1. Where each route comes from today

All of them ask for a **car** (`driving`). None receives the vehicle; it only changes the minutes
shown and the rate.

| What | Where | Provider, in order |
| --- | --- | --- |
| Quote (app, web, support) | `ride.service.ts:735` `getLocalFareEstimate`, routes at 846-849 and 869; support `AssistServiceChange.tsx:95` | `fetchRoute` / `fetchMultiStopRoute`; without a route, straight line × 1.3 (957-971) |
| `fetchRoute` | `packages/utils/src/geo.ts:1246` | Google through `directions-google` (off), Mapbox `driving` (1361), public OSRM (1398) |
| Rider's map | `useRoutePolyline.ts:59`, `useDriverToPickupRoute.ts:159` | the same |
| Rider's arrival time in the trip | `useETA.ts:172`, and `mapbox.service.ts:37` through `RideActiveView.tsx:303` | the same, and Mapbox directly |
| Time of nearby drivers | app `(tabs)/index.tsx:4335`: **straight line**; web `book/page.tsx:493`: Mapbox Matrix (`geo.ts:1567`), OSRM table (1601) | |
| Offer card, "al recoger" | `IncomingRideCard.tsx:186` | `fetchRoute`; straight line until it answers |
| Driver's line and voice | `useLiveDriverRoute.ts:125`; `useInAppNavigation.ts:309` with `fetchNavigationRoute` (`geo.ts:1721`) | Mapbox, OSRM |
| Driver's remaining distance | `useDriverETA.ts:75` | the voice's route; straight line × 1.3 without it |
| Waze and Google Maps | `apps/driver/src/utils/navigation.ts` | only the destination: they choose the way |
| Web booking and tracking | `book/page.tsx:714`, `TrackingMap.tsx:481` | the same `fetchRoute` |
| Panel, ride detail | `rides/[id]/page.tsx:307` | the stored distance |

**What is charged** is the total agreed when booking (the estimate snapshot, 00299), so the price
error is made in the quote and never corrected. The distance the driver app sends does not show it
either: `useDriverRide.ts:1512` replaces a GPS distance above 1.5 × the estimate with the estimate, so a
tricycle that went the long way is sent as the short one.

**Where the server uses a straight line:** price ceiling (00725:418), stops surcharge × 1.3 (00386:118,
00633:94), choice and order of drivers (00524:141-198), nearby vehicles (00645:138), arrival checks
(00783:223), proximity notices (00702:57). GPS distance (00537:76) is the only real path.

Production, read on 23 December: `routing_google_enabled` is false and Google was called once in its
history. `fetchGoogleRoute` (`geo.ts:1172`) still makes a round trip to the function for every route.

## 2. What is forbidden, and to whom

| Stretch | Who | Evidence | State |
| --- | --- | --- | --- |
| Bay tunnel, two tubes, 23.1464,-82.3567 to 23.1491,-82.3554 | motorbike, tricycle, bicycle | OSM `motorcycle=no`, `bicycle=no`, `minspeed=60`; Ley 109 art. 123: no tunnel for a vehicle that cannot keep 60 km/h; press on the "ciclobús" | **Rule of the ticket.** The sign, for large motorbikes: Operations |
| Quinta tunnel, 23.1299,-82.4110 | motorbike, tricycle, bicycle | the same three tags | Operations |
| Línea tunnel, 23.1285,-82.4110 | tricycle, bicycle | `minspeed=60`, `bicycle=no`; nothing on motorbikes | Operations |
| Quinta Avenida, about 10 km | motorbike, bicycle | OSM; one reader's comment in Cubadebate (2018). Fewer than 5 of our motorbike trips go along it | Operations |
| Vía Blanca, Vía Monumental, motorways | tricycle, bicycle? | `bicycle=no` on Vía Blanca. Art. 115 names tractors; we found nothing on tricycles | **Operations, first: the way round uses Vía Blanca** |
| Malecón | bicycle, lorries | OSM only. Nothing on motorbikes or tricycles | Operations |
| Pedestrian streets of Habana Vieja | all | OSM: 57 stretches, 8 km (Obispo, Mercaderes, San Ignacio, Oficios, San Rafael) | OSRM avoids them. Hours: Operations |
| Ports, private premises | all | OSM: 16 port or shipyard areas, 368 km of private roads, 580 gates | Operations |
| Military areas | all | OSM marks 73 areas | Private list. **No boundary in the repo, an app or a drawing** |
| Temporary closures | the notice says | [Tunnel, 23 and 24 December 2026](http://www.cubadebate.cu/noticias/2026/12/22/cerraran-parcialmente-el-tunel-de-la-bahia-de-la-habana-los-dias-23-y-24-de-diciembre/): outbound tube closed from 9:00 | Start, end and direction in the rule |

**How far to trust OSM.** Good for the tunnels: way, direction, ban and minimum speed agree with the
law. Weaker for streets: 460 one-way blocks picked at random against our own GPS (aggregates only) gave
142 with traffic. In 118 every pass went with the arrow; in 15 (11 %) most passes went against it.
That can be the map or the drivers. A missing tag proves nothing.

**Only the bay tunnel leaves today's price far short.** 600 random street points, 359,050 pairs:

| Rule | Pairs it changes | Typical change |
| --- | ---: | --- |
| Bay tunnel | 7.9 % | +2.3 km (p90 +8.3, worst +16) |
| Quinta Avenida and its tunnel, on top | 4 % | -0.3 km, slower |
| Línea and Quinta tunnels, on top | 5.8 % | -0.3 km, slower |
| Motorways, if they were forbidden | 33.5 % | -1.1 km, slower |

## 3. What each provider can do

Read on 23 December 2026. **docs.mapbox.com, mapbox.com, developers.google.com, valhalla.github.io and
project-osrm.org did not open from here**: their content was read through the search engine.

| | Mapbox Directions | OSRM, ours | Valhalla, ours | Google Routes |
| --- | --- | --- | --- | --- |
| Vehicle | `driving`, `walking`, `cycling`. No motorbike | a graph per profile | `motorcycle` (beta), `motor_scooter`, `bicycle` | `TWO_WHEELER`: [Cuba is not listed](https://developers.google.com/maps/documentation/routes/coverage-two-wheeled) |
| Leave a road out | [`exclude`](https://docs.mapbox.com/api/navigation/directions/): `motorway`, `toll`, `ferry`, `unpaved`; `tunnel` and up to 50 `point()` in beta, **not guaranteed**: it can use the road and say so in `notifications` | [classes](https://github.com/Project-OSRM/osrm-backend/blob/master/docs/profiles.md) chosen when the graph is built; the stock profile cannot exclude tunnels | [50 points, polygons](https://valhalla.github.io/valhalla/api/route/api-reference/) up to 10 km around, no levels | not studied further |
| Silent waypoint | yes, `waypoints=0;2` with `steps=true` | yes | yes | not checked |
| Money | [100,000 a month free, then USD 2 per 1,000](https://www.mapbox.com/pricing/) | the server | the server | price not read |

Measured here with 4 processors, for all of Cuba: OSRM builds in 28 s with 864 MB at most, takes 396 MB of
disk and 279 MB of memory, and answers in 2 ms (p95 3.3). Valhalla: 17 s, 1,077 MB, 526 MB of disk.
Valhalla's motorbike avoids the bay tunnel by itself, thanks to the OSM tag. A polygon over the tunnel
left El Morro with no route, because it also covers the streets above.

The public OSRM server is a demonstration one,
[without guarantees](https://github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy). It stays a fallback.

**A single waypoint is enough, if it is in the right place.** At the head of the bay
(23.1200,-82.3235 eastbound; 23.1195,-82.3239 westbound) none of 1,500 random trips came back through
the tunnel; the median trip was as long as the best legal one and p99 1.3 km longer. Two kilometres
further on, 15 % came back through it. That is why every answer is checked.

## 4. How it would work across the system

### The routing step, once for everyone

One function in `@tricigo/utils`, used by the quote, both maps, the voice, the offer card and the web:

```
route = fetchRoute(points)                      // as today, shared with the car
if checkRoute(route, vehicle) is allowed → use it
route = fetchRoute(points + silent waypoint)    // only 8 % of trips, only restricted vehicles
if checkRoute(route, vehicle) is allowed → use it
otherwise → "no route for this vehicle"         // never the forbidden one
```

The extra waypoint makes a different request, so the caches never mix a car's route with a tricycle's.
If the car's fastest route is legal for the vehicle, it is also that vehicle's fastest.

The December 18 design put the decision on the server. Here the apps route and **the server checks**:
a call to an Edge Function on every quote adds a round trip on slow networks and one more thing that can
fail. The server needs no router: `overlandFloorM`, the distance through the head of the bay, was
shorter than the legal trip in all 52,548 pairs that cross it.

### Case by case

| Case | What happens |
| --- | --- |
| **Order** | 1. migration, everything off. 2. Apps and web, reading one switch for quote, map and voice. 3. Test accounts. 4. Everyone. 5. The guard for old apps. |
| **Old apps** | They keep quoting short, as today. In 14 days, 1,006 installs opened 1.8.1, which takes OTA, and 34 opened 1.8.0, which does not. Later, a guard refuses a quote under 1.1 × the floor: it catches 71 % of the trips quoted at half the legal distance or less, with 0.008 % false alarms. The message says to update or choose a car. Check first which text 1.8.0 shows for a new code. |
| **Server ceiling** | Today it would refuse **37 of 384** honest quotes between the two banks (`fare_above_ceiling`). For these vehicles, count the route as at least 2 × the floor: 0 refused, and the ceiling stays about 2 × the honest price. Support's change of vehicle uses the same rule. |
| **Rides under way** | They keep the agreed price. A new route never changes it. |
| **No network** | Straight line × 1.3 gives 1.9 km to El Morro instead of 19.4. Use the floor × 1.4 (the median) when the trip crosses the bay, and say it is approximate. |
| **Pin on a forbidden street** | Move it to the nearest allowed corner and ask. It is 1 of 600 random points, and without this it has no route at all. |
| **Pin inside a restricted area** | The server answers only "not available here" and, if there is one, a public entrance to confirm. The rider, the driver and the arrival check use that entrance. |
| **Deliveries** | The vehicle's rules, with or without the sender. An old `mensajeria` without a vehicle gets every restriction. The bicycle too. |
| **Stops** | Each leg is checked. The surcharge is still straight line × 1.3 and stays short when a stop is across the bay: second delivery. |
| **Waze and Google Maps** | They will offer the tunnel. On these trips keep our guide as the main button and warn on the other. |
| **Dispatch** | A tricycle in Casablanca looks 1.5 km from Habana Vieja and is 16 km away. Second delivery: measure with the floor. The offer card shows the real distance from the first one. |

### Operations

One rule can live in the code with its switch. From the second on, a table `vehicle_route_rules` (stretch,
vehicles, direction, dates, source, photo, who confirmed it, review date, public or private) and a panel
page: proposed, confirmed, retired. A second person confirms. Private rows never leave the server.
A monthly count of passes against each rule, from our GPS and with no cell under 5, says which to review.

## 5. The prototype, and how much a tricycle detours

`checkRoute` agreed with the engine on 3,000 random routes: 1,500 through the tunnel, 1,500 not. It takes
0.35 ms. 38 tests; 22 of the first 33 failed with today's behaviour (every route accepted), and
20 deliberate breakages are all caught.

Tricycle, 06:00 to 12:00, outbound, from `report.mjs`, which prints every vehicle, hour and direction:

| Trip | km | Minutes shown | CUP | Car, CUP |
| --- | --- | --- | --- | ---: |
| Vedado to Habana del Este | 7.9 → 18.4 | 30 → 64 | 5,088 → 11,484 | 8,853 |
| Habana Vieja to Casablanca | 5.3 → 16.2 | 20 → 57 | 3,499 → 10,172 | 6,007 |
| Habana Vieja to Regla | 9.0 | 33 | 5,718 | 9,979 |
| Habana Vieja to El Morro | 3.7 → 19.4 | 14 → 67 | 2,524 → 12,081 | 4,264 |
| Habana Vieja to Guanabo | 26.6 → 29.8 | 91 → 102 | 16,235 → 18,240 | 28,839 |

**How often it happens.** 481 requests in Havana since 25 June, without test accounts: 14 crossed the
bay and 8 on a motorbike or tricycle were shorter by the tunnel; fewer than 5 were completed. Few, but
each one is quoted at a fraction of its price.

## 6. Three paths

| | A. Mapbox + our check | B. Our own engine | C. A warning only |
| --- | --- | --- | --- |
| Fixes price, map and voice | yes | yes | no |
| Money a month | USD 0: even 100 routes per request are 8,000 of the 100,000 free | USD 0 if it fits in the current server (its free memory is unknown); a [separate one](https://www.hostinger.com/vps-hosting.md) about USD 12 to 15 | USD 0 |
| Maintenance | a short list of stretches | refresh the map monthly, monitor, update, keep a fallback | none |
| Risk | one waypoint per obstacle does not scale to dozens of rules | depends on OSM alone, and no engine means no price | drivers are still sent into the tunnel |

**A**, and B if Operations confirms more than a handful of stretches that change the way. The rules, the
check and the server guard are the same for both, so nothing is thrown away.

## 7. First delivery, one PR

Bay tunnel; motorbikes, tricycles and bicycles; Havana; one switch, off.

1. `packages/utils`: the rule and `checkRoute`, with these tests, and the routing step in `fetchRoute`,
   `fetchMultiStopRoute` and `fetchNavigationRoute`.
2. `getLocalFareEstimate` and the maps, voice and offer card pass the service. Google's round trip is
   skipped while it is off.
3. The vehicle card says why: "Da la vuelta a la bahía: 18.4 km". Without a route, it cannot be chosen.
4. Migration: the switch, the floor in SQL, the ceiling, and the guard off. Rehearsal with
   `channel.json` and `pairs.json`.
5. Screen tests: both apps and the web show the same kilometres and price for one trip.

It touches money and dispatch: plan and code cross-review. JavaScript only, so it ships by OTA.
Second delivery: stops, choice of drivers, nearby times. Third: table, panel page, private areas.

## 8. Not verified

- **Mapbox on this tunnel.** Its default way, the silent waypoint and `exclude`. Four calls settle it.
  Until then, its figures may differ from these, which come from OSRM.
- Whether tricycles may use Vía Blanca and Vía Monumental. If not, there may be **no** way round.
- The text of Ley 109 comes from the search engine and press, not from the Gaceta.
- Free memory of the server, and our real monthly use of Mapbox.
- Trips across the bay against GPS: fewer than 5 were completed, too few to compare.

Seen on the way, outside this task: some points of interest are on the wrong bank (two entries for El Morro and
La Cabaña in Habana Vieja and Plaza), so choosing them quotes another trip.

## Resumen para Eduardo

**Qué encontré.** La app calcula una sola ruta para todos: la del auto. Cuando esa ruta cruza el túnel de
la bahía, el triciclo, la moto y la bici reciben un precio, un mapa y una voz para un camino que tienen
prohibido. Del Vedado a La Habana del Este, por la mañana, un triciclo recorre de verdad 18.4 km y tarda
64 minutos. Hoy le decimos al pasajero 7.9 km, 30 minutos y 5,088 CUP, cuando serían 11,484. A Regla no
cambia nada. Son pocos viajes: 8 pedidos en seis meses. De los tramos que revisé, es el único que deja
el precio muy corto.

**Mapa.** Los tramos prohibidos y cada viaje de antes y después están en la
[lámina](../../mockups/tg89-vehicle-routes.html).

![Del Vedado a La Habana del Este en triciclo: hoy por el túnel y por donde sí puede](../../qa/tg89/1366-light.jpg)

**Qué puede hacer cada proveedor y cuánto cuesta al mes, con unos 80 pedidos.**

| Proveedor | Qué puede hacer | Al mes |
| --- | --- | --- |
| Mapbox, el de hoy | No sabe de motos ni triciclos, pero podemos pedirle que dé la vuelta y comprobarlo | USD 0 |
| Un motor propio | Una ruta para cada vehículo, y hay que mantenerlo | USD 0 a 15 |
| Google | Sus rutas para moto no incluyen a Cuba | no sirve para esto |

**Tu decisión: qué camino tomamos.**

1. **Mapbox con nuestra comprobación encima. Es lo que recomiendo.** Arregla el precio, el mapa y la voz,
   no suma gasto y empieza por un solo cambio: el túnel de la bahía.
2. **Un motor de rutas propio.** Conviene si Operaciones confirma muchos tramos más. Lo que hagamos ahora
   sirve igual.
3. **Solo avisar.** No cuesta, pero el precio sigue corto.

**Otras preguntas que solo puedes contestar tú.**

| Pregunta | Mi recomendación |
| --- | --- |
| Si el triciclo sale más caro y más lento que el auto, ¿lo mostramos? | Sí, con su precio real y una línea que lo explique |
| ¿Las motos grandes también dan la vuelta? | Sí, hasta tener la foto de la señal del túnel |
| ¿Quién confirma los tramos en la calle? | Una persona de Operaciones, con foto y fecha. Lo primero: si un triciclo puede ir por Vía Blanca |
| ¿Qué hacemos con las apps que no se actualizan? | Nada al principio. Después, el servidor rechaza esas cotizaciones y pide actualizar |
| ¿Autorizas cuatro consultas de prueba a Mapbox? | Sí, caben en lo gratis y es lo que falta comprobar |
| ¿Dónde guardamos las zonas militares? | En una lista privada del servidor, con el visto bueno de un abogado antes de reunirla |

**Pendiente de la base:** nada bloquea esta decisión.
