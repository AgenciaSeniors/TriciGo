# TG-8 · The driver's map

Drivers said the route line cannot be seen in the sun. Eduardo decided on 2026-12-20
(D21, D22): a neutral base (night blue in dark), an opaque orange route with a dark
casing, a black disc for the pickup, vehicles from above and much bigger, the part
already driven is not drawn, and the map follows the phone's theme in both apps.

This plan covers the driver's app: home, trip and trip detail. The colours and sizes
are the shared ones of `packages/utils/src/mapBrand.ts`, which this work only reads.

## Two pull requests

| Branch | What | Review area |
|---|---|---|
| `claude/tg8-driver-map` | `RideMapView` and everything it draws, `NavigationOverlay`, the tests | none of its own files |
| `claude/tg8-driver-map-home` | `app/(tabs)/index.tsx`: the home and the trip stop forcing the dark map, and what floats over it reads on both | dispatch |

The second includes the first. With only the first merged, the detail follows the phone
and the home and the trip stay dark, so there is no half state on screen.

## Where things are

| File in `apps/driver/src/components/map/` | Answers |
|---|---|
| `mapLayers.ts` | What is drawn: every layer as data, in the words of the Mapbox style spec |
| `NativeLayers.tsx` / `webMap.ts` | The same data on the phone and with mapbox-gl (web preview, review sheet) |
| `routeGeometry.ts` | How long the route is and what share of it is at each metre |
| `vehicleOnRoute.ts` | Where the vehicle is believed to be, fix by fix |
| `vehicleTracker.ts` | The glide between two fixes, outside React's state |
| `mapCamera.ts`, `DriverCamera.tsx` | Where the camera looks |
| `useMapLoad.ts`, `MapCover.tsx` | Whether there is a map, and what to say when there is not |

## Decisions

| Question | Options | Chosen |
|---|---|---|
| The line under a tilted map at arm's length | as wide as the rider's (5/8), or 7 with a casing of 10 | 7/10 on the whole way, also to the pickup |
| Dashed line in the sun | dashes with a dashed casing, or dashes over a solid casing | solid casing: the gaps keep the shape of the street |
| Size of a tilted vehicle | `iconPitchAlignment: map` and a bigger icon, or upright | upright: 44 pt are 44 pt at any pitch |
| Vehicle type not known | a car, or a dot | a dot: a car would be a guess |
| Demand zones | heat map, one colour per level, or orange circles | orange circles that grow and fill with demand. Green and yellow are for states |
| Demand pulses | keep, or still | still: they compete with the driver's own halo |
| Buildings | taller than the street, off, or low | 8 m at most and at 0.35, under the names and the route. At 12 m and 0.7 their shaded walls were the darkest thing of the light map |
| Street names and the route | the line over the names, or the names over the line | the names over it: the driver reads the street they are on, and no name is cut in half |
| No signal | a spinner, a grid, or the truth | the route the phone already has, the live position on it, why, and what to do. Without a position it says so instead of "live" |
| A position far from the last one | glide there, or appear there | a glide is measured along the line, not straight: the two arms of a U are 100 m apart and 2 km of street. Over 400 m, or over 60 m after 10 s without a position, the vehicle, the route and the camera appear in their place |
| A route the vehicle has no history on (a new one, or the whole trip that replaces the live one near the destination) | from its beginning, or from where the vehicle is | from the position and the heading: a street and its way back are closer than the GPS error. What was driven counts only on that same line |
| The theme changes while the driver looks around the map | back to the vehicle, or stay | stay: another theme is another map, and it opens with the centre, zoom, turn and tilt of the one it replaces |
| The GPS is lost in the middle of a trip | show the whole trip, or keep the view | keep it, also with a finger on the map. The whole trip is only for a trip that opens without a position |
| The phone's own hour for its dark theme | listen for it, or ask | the app forces its light scheme, so the phone sends nothing. It is asked on coming back to the app, when the notification shade closes, and every 5 minutes with the app in front |
| Tile that does not come | start the map again, or keep it | keep it. iOS reports every single tile |

## What the libraries do (read in the installed sources, `@rnmapbox/maps` 10.3.0)

- **`PointAnnotation` is a picture of one native view, taken once.** Android keeps the
  last child React Native gives it and iOS the first. A box with only a colour and a
  border lifts its text out as a sibling, so Android drew the number without its circle
  (PR 1993). Everything goes through `MapAnnotation`: one view with `collapsable={false}`
  and a `key` that changes with what it shows.
- **Layers stack in the order they mount.** A stop or a route that came later covered the
  vehicle. All layers stay mounted, with an empty shape when there is nothing to draw.
- **An `existing` layer that unmounts is deleted from the style.** Same answer.
- **A new shape reaches the map one to three frames after a new style.** A route worked
  out again showed for a moment the part already driven. There are two route slots: the
  new one is drawn first and the old one goes 120 ms later.
- **A `ShapeSource` writes its whole shape as text every time it renders**, changed or not. The
  route's source renders only with a new route; what is cut from it is a child of its own.
- **`lineTrimOffset` is a share of the line measured on the flat Mercator map**, and needs
  `lineMetrics`. `measureRoute` measures it the same way, so the line starts under the
  vehicle also in the middle of a curve.
- **A camera order with only padding fights the finger.** While the driver looks around the
  camera gets no order at all. An order given before the finger is not repeated either, also
  after the map is made again (`useCameraStop`).
- **Android never fires `onMapLoadingError` with this SDK, and iOS fires it for each tile.**
  Time and the phone's own connection decide what to show.

- **A box (`bounds`) in the first props of the camera comes to nothing on Android.** `CameraStop.kt`
  fits it with `cameraForCoordinateBounds`, and Mapbox answers with an empty camera until the
  map has drawn once and knows its size. The props do not change after that, so nobody asks
  again. A finished ride has its box from the first moment: its detail stayed on the whole
  city, with the pickup and the destination almost together (seen on the emulator). `frameStop`
  works out the centre and the zoom from the size of the view instead, and the map opens there.
  The zoom stops at 16: with no limit, a ride of a few metres opened on the paving stones.
- **`belowLayerID` waits for that layer, and draws nothing until it exists.** The route goes
  under `road-label-simple`, which `light-v11` and `dark-v11` both have
  (`mapbox-v11-layers.json`). Another style needs that checked first.

## The header of the home (2053)

On a phone of 360 points the role was cut ("Condu…"), and with the bell and "Fuera de línea"
the language covered half of the logo. The four parts asked for 442 points and there are 328.

- The role goes under the wordmark. The card is as wide as the wordmark and does not give way.
- The language is a round button of 44, like the bell.
- Its menu is a sheet, also in the login and the sign-up. Hanging from the button it was outside
  the box of its parent, and Android gives TalkBack only the part of a view that is inside.
- Only the state gives way: "Fuera de línea" goes in two lines at 320 points.
- Everything is 44 high, so `TRIP_HEADER_H` and what hangs from it stay as they were.

## Traps for whoever touches this next

- A colour or a size of the map goes in `mapBrand.ts`, not here. A guard in
  `driverMap.screen.test.tsx` fails if an old colour comes back.
- Views on the map only through `MapAnnotation`. Another guard fails if not.
- The distance the driver reads is not measured here. It has one source (TG-78).
- `useDrawableMapTheme` may answer with the other theme: without signal the map uses the
  one saved on the phone.

## Later

- The map's line and the voice's route come from two requests and can differ.
- `mapBrand.ts` has no size for the destination pin and no values for demand and buildings.
  They live in `mapLayers.ts` until the two apps agree on them.
