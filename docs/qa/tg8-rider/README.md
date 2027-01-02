# The rider's map, before and after (TG-8)

Open `index.html` in a browser: a live map to zoom and drag, and every state of a ride before and after, in light and dark. The pictures are in `captures/`.

## What it draws

The app's own files, not a drawing of them. `source/` builds the rider's screens (`apps/client/app/(tabs)/index.tsx`, `ride/[id].tsx`, `RideActiveView`, `ConfirmLocationScreen`) with React Native Web and the Tailwind of the app, and gives them a ride over the streets of Mapbox's tiles. `source/mapbox-native.tsx` is `@rnmapbox/maps` over mapbox-gl: the style, the paint of every layer and their order go to Mapbox untouched.

"Before" is the same build pointed at a checkout of the commit before the change.

## What it cannot show

- The native side: how Android and iOS load a style, draw annotations and move the camera. In `master` a layer that joined the map before its style lost its paint on the phone and the vehicle disappeared; the browser adds the layers after the style, so "before" is its best case.
- Movement: the captures ask for "reduce motion", so nothing pulses.
- The user's fonts: Android writes in Roboto, the sheet in Inter.

## Building it again

From the root of the repository, with the dependencies installed:

```bash
# the live page (index.html loads it)
ENTRY=live OUT=/tmp/tg8-live npx vite build --config docs/qa/tg8-rider/source/vite.config.mjs && cp /tmp/tg8-live/live.js docs/qa/tg8-rider/live.js

# the screens, and their pictures
OUT=/tmp/tg8-after npx vite build --config docs/qa/tg8-rider/source/vite.config.mjs
node docs/qa/tg8-rider/source/capture.mjs /tmp/tg8-after /tmp/shots ask,search,trip light,dark 2
```

`ask1`, `ask2` and `ask3` are the booking with that many stops, `pick1` is the pickup that "Solicitar" asks about (TG-355), `LETTERS=2` is the phone's font size at 200 % and `SIZE=390x844` another phone. The Mapbox logo and the "i" are where the app's `MapView` puts them. `OFFLINE_STYLE=<file>` answers with that style instead of Mapbox's: with an empty one, ten seconds later, the map says it could not load (`captures/pick-no-map.webp`). `TREE=<another checkout>` builds the screens of that checkout. `CHROMIUM=<path>` uses that browser. `QUERY='company={"per_ride_cap_trc":1000}&payer=1&show=Cobrar a'` books as someone who works for a company, with it chosen, and brings that part of the list into view (TG-486). `node source/make-route.mjs` works out the ride again from the tiles; it asks no routing service.

`live.js` is generated, and carries the public Mapbox token of `apps/client/eas.json`.
