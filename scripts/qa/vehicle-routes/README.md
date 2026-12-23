# Which roads each vehicle cannot use (TG-89 prototype)

Nothing in the apps imports this folder. The design it supports is
[2026-12-23-tg89-vehicle-routes.md](../../../docs/superpowers/plans/2026-12-23-tg89-vehicle-routes.md)
and the drawing is [tg89-vehicle-routes.html](../../../docs/mockups/tg89-vehicle-routes.html).

```bash
node --test scripts/qa/vehicle-routes/vehicle-routes.test.mjs
```

```bash
node scripts/qa/vehicle-routes/report.mjs
```

| File | What it is |
| --- | --- |
| `vehicle-routes.mjs` | `checkRoute(coordinates, service)`: is the route allowed, forbidden (which stretch, which way, between which metres) or unreadable. `overlandFloorM(from, to)`: the least a trip round the bay can measure, without a router. |
| `rules.mjs` | The public stretches, who cannot use them, the source and whether someone confirmed it. **Restricted areas never go here.** |
| `fares.mjs` | Copies of the product's price, minutes and server ceiling. The tests compare the first two with the product's source; the ceiling is SQL and is a hand copy of 00725. |
| `fixtures/` | Real routes, 400 random pairs, 48 trips between the two banks of the channel, and the price list of 23 December 2026. |
| `build/` | How the fixtures were made. |

## Limits

- The line has to be the full geometry (`overview=full`, what the product asks for). A straight line,
  a hole of more than 3 km or a point outside Cuba is `unknown`, and `unknown` is not a yes.
- It does not know road levels. Tunnels are described by their part under the water, where no street
  runs above them. A flyover over a forbidden street would need its own care.
- An area rule asks whether the line enters it. It does not know its gates.

## How the fixtures were made

23 December 2026, in a container without access to the public OSRM server or to Geofabrik.
Python 3.13 with `osrm-bindings` 26.10, `pyvalhalla` 3.9.3, `osmium`, `pyarrow`, `shapely`, `numpy`.

1. `overture_get.py` downloads the roads, water and municipalities of Overture Maps 2026-12-16.0
   (OpenStreetMap data) for `-82.60,22.95,-81.95,23.25`.
2. `overture_to_osm.py` turns the roads into an OSM file, with one-way streets, access per vehicle,
   speeds and turn restrictions. Rules that depend on the hour are skipped.
3. OSRM builds two graphs: the stock `car.lua` on port 5051, and the same with `car.lua.diff` on 5052,
   which can leave the bay tunnel out. Valhalla builds a third one.
4. `matrix.py` measures 600 random street points against each other, with and without the tunnel.
5. `make_fixtures.py` writes the fixtures and `make_map.py` the base map of the drawing.

The app uses Mapbox, not these engines: its figures can differ by some metres and minutes.

Map data © OpenStreetMap contributors, [ODbL 1.0](https://www.openstreetmap.org/copyright), via
Overture Maps.
