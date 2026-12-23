# Vehicle markers

One SVG per vehicle the maps draw, seen from above and pointing north: black body, white outline, and orange where the person or the parcel rides. Family A of TG-8 (D21), in the flat style approved in TG-456 and chosen by Eduardo on 2026-12-23, with the electric triciclo and the almendrón. Every marker PNG of the two apps, the web and the panel comes out of these files.

```bash
node scripts/generate-vehicle-markers.mjs
```

It writes the PNGs of every map at every density and the Moto Deportiva's glow. It fails if a drawing has an empty margin or if `VEHICLE_ARTWORK_LENGTH` (`packages/utils/src/mapBrand.ts`) does not say its length. Never edit a PNG: `packages/utils/src/__tests__/vehicleMarkerArtwork.test.ts` compares each one with a fresh render of its drawing.

| Drawing | What tells it apart at 28 pt | Width × length |
|---|---|---|
| `triciclo` | The black roof over the driver, white waves, and the orange canopy as wide as the wheels | 28 × 48 |
| `moto` | Grips and mirrors, a narrow waist, a thin tail | 24 × 48 |
| `auto` | Almendrón: two chrome bumpers, round headlights and fenders, a long hood and trunk around a short orange roof | 24 × 48 |
| `confort` | Round corners, mirrors, an orange ring around the glass roof | 26 × 48 |
| `bicicleta` | Thin frame, handlebar and pedals, the orange box behind the saddle | 22 × 48 |
| `mensajeria` | The parcel with its tape and label. It never turns, so it has no front | 36 × 48 |

The Moto Deportiva is the moto, 10 % bigger, on top of its glow. It needs no drawing of its own.

## Changing the drawings without touching code

The script takes any drawing with a transparent background, pointing north: `<vehicle>.svg` or `<vehicle>.png`, one of the two per vehicle. An SVG 48 long is used as it is. Anything else (an illustration, a generated image) is trimmed, centred, made 48 long and given the white outline, so it should come without one. A PNG needs the vehicle at least 300 px long, or it would be soft at @3x.

1. Look at the other version first, without changing any app: `node scripts/generate-vehicle-markers.mjs --sheet <folder>`, and open `docs/qa/tg8-vehicles/index.html`. It appears beside this family in every comparison.
2. To ship it, replace the files of this folder with its files and run the script with no arguments.

## Rules of the family

1. **The viewBox is the edge of the drawing.** 48 long and centred on 0,0, so a map turns the marker around its middle and `vehicleIconSize(points, 48)` is exact. No margin and no shadow.
2. **Three flat colours of the brand:** Trici Black `#111111`, `#FF4D00` and `#FFFFFF`. No gradients, no gloss, no greys, no transparency.
3. **White outline of 1.75 all around** (`#rim`: the body with a white stroke of 3.5). It separates the vehicle from the route and from the dark map; on the light map the black body does it. Fill with white the small gaps between a handlebar and its fork, or they fill with map at 28 pt.
4. **Orange marks where the person or the parcel rides:** canopy, seat, roof, box, tape. Nothing else is orange.
5. **White says which way is ahead.** Lights and windshield are white and sit in front of the orange, so the order from nose to tail is always black, white, orange. The almendrón is the exception behind: it has a chrome bumper and a window there too, both thinner than the ones in front.
6. **`#front` holds the headlights,** in the front third. A test fails if they are not in the top third and centred, so a drawing upside down never ships.
7. **Few details.** Nothing thinner than 0.8: at 28 pt on a 2x screen that is about one pixel.

## A new vehicle

Draw it here, add its name to `MAP_VEHICLES` (`packages/utils/src/markers.ts`), to `VEHICLE_ARTWORK_LENGTH` and to the script, run the script, and register its PNG in `apps/client/src/components/mapMarkerImages.ts` and `apps/driver/src/components/mapMarkerImages.ts`. Both registries are typed with that list, so an app does not compile while a vehicle is missing. A map layer that names an image nobody registered draws nothing and says nothing.

Then open `docs/qa/tg8-vehicles/index.html`: it draws every vehicle at 28 and 44 pt, in eight headings, on each surface and as a colour-blind person sees it.
