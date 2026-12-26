# TG-8 · Offline map packs of the rider and driver apps

Decision D22 (Eduardo, 2026-12-20): the map follows the phone's theme, both apps
share the dark style (the driver leaves `navigation-night`), and only the active
theme is downloaded until space and data are measured on a phone.

This plan covers the packs. The maps themselves (`RideMapView`) belong to other
branches of TG-8; what they need from here is in "Contract with the maps".

## What was wrong

Both `useDynamicOfflineMap.ts` were near copies with the decision mixed into the
effect. Reproduced on the unmodified code (10 of the 16 cases of the drafts #1930
and #1985 fail) or read in the installed library:

| # | Failure | App |
|---|---|---|
| 1 | Dark theme, light pack: no map without signal | rider |
| 2 | A theme change does nothing until the person moves 5 km | rider |
| 3 | A region lookup that answers late starts a download offline, after unmount or for the old theme | both |
| 4 | The old pack is deleted before the new one exists; if the download then fails there is no map at all | both |
| 5 | A failed creation is not retried while the person stays still | driver |
| 6 | `createPack` resolves when the download **starts**. No listener was passed, so a pack that failed at 10 % counted as good forever | both |
| 7 | A pack left half done by a killed app is never finished | both |
| 8 | The limit counted tiles (5,500). Mapbox counts tile packs (750 different ones per phone), so good packs were evicted after about 7 cells of Havana and downloaded again | both |
| 9 | A failure leaves no trace in a release build | driver |

## What the library promises (`@rnmapbox/maps` 10.3.0, Mapbox SDK 11.18.2)

Read in `src/modules/offline/*.ts`, `RNMBXOfflineModule.kt` and
`RNMBXOfflineModule.swift`. `offlineManagerFacts.test.ts` fails if an update of the
library changes any of these.

- Android opens its tile store with the token of that moment, outside any `try`, and
  setting the token takes a turn of the UI thread. The old hooks asked the SDK only
  after a server call, so the token was always there. The runner asks at startup, so it
  waits for `setAccessToken` to answer first.
- `createPack` resolves when the load starts. A failure arrives later as an error
  event with a free text message, or as nothing.
- Without signal there is no error either (read in the binary of Mapbox's store after the test
  in the emulator, 2026-12-23). A tile pack that fails is counted and the load goes on; at the
  end it says `complete`, short of some, with no text. So the runner asks the phone: a failure
  without a reason is the signal if the phone lost it during the download, or if it notices
  within 90 s. NetInfo looks once a minute, so the runner has it look right away.
- A phone without room does end the load (read in the same binary: under 12 MB free, plus the
  file). The type of the error says so, but the library passes on only its text, which is the
  one of a canceled load: "Load was canceled". Nothing in the apps cancels a load except
  deleting its pack in the middle of it. So the runner reads those words as a full phone,
  unless it deleted that pack in the last minute, and then only once.
- Events are dropped until `createPack` has resolved. If everything was already on
  the phone, Android reports the end without progress and sends **no** event.
- `state: 'complete'` only means `completed === required`, so an empty region
  (0 of 0) says complete too.
- The event of the last tile pack already says complete, on both systems, and the end
  says it again. The JS manager stops listening at each one, so the error of a style
  that is still on its way (iOS loads it apart from the tiles) is lost unless it is
  asked to listen again.
- Neither system tells JavaScript that a style arrived, only that it failed. On Android the
  style is part of the region's load, and its last event is the same as the one of the last
  tile pack. On iOS its load ends in silence. `getPackStatus` compares the counts of tiles.
- iOS writes the name of a pack, which is its cell, and the SDK's own text to the
  console, in a release build too.
- `resume()` loads the same region again: only what is missing is downloaded.
- Android answers `deletePack` the same way when it could not delete.
- `getPacks()` blocks Android's UI thread while it reads: once per session, not per tick.

What Mapbox documents: the SDK downloads whole tile packs (one per index tile and
group of zooms: 6–10, 11–14, 15–16), the limit is 750 different tile packs over
all regions, and a region that shares a tile pack with another does not pay for it
again. Sources:
[Android concepts](https://docs.mapbox.com/android/maps/guides/offline/concepts/),
[iOS concepts](https://docs.mapbox.com/ios/maps/guides/offline/concepts/),
[managing offline data](https://docs.mapbox.com/android/maps/guides/offline/manage-offline-data/).

## Design

- **`packages/utils/src/offlineRegion.ts`, pure.** `decideOfflineMapAction(situation)`
  returns the next step: read the packs, look the area up, download, finish a half
  pack, check, give up, delete, mark as used, or wait (and why). Also here: pack names,
  what counts against the limit, the retry waits, and `drawableMapTheme`.
- **`packages/utils/src/offlineMapSync.ts`, the runner.** One loop, one step at a time.
  After every await it reads the theme, the connection, the position and the clock
  again and decides from zero, and the step starts in the same tick as the decision.
  So nothing can start offline, after unmount, or with an old answer. It takes the
  SDK, the storage and the app's readings as arguments: no React, no React Native.
  Everything it asks outside has 60 s to answer, so a call that never comes back is a
  failure like any other and not the end of the packs until the app restarts.
- **Each app keeps** where the position and the theme come from, its poll interval and
  the native `require`.

Rules:

1. A pack is `cell + style + revision`, and the name says it
   (`cell_192_-687_dark-v11_r1`). Two themes are two packs, so the new one never
   needs the old one deleted. Packs of earlier builds (`cell_192_-687`) are adopted
   as revision 1 of the style in their own metadata.
2. Deleting comes last: only when the pack the map needs here is complete, and only
   (a) another revision of the same style in this cell, (b) this cell's pack in a style
   no map draws any more (`navigation-night`), (c) other cells, least recently used
   first, over the budget. And (a) and (b) only when the style of the new one is proven
   (rule 4). Over the budget without that proof, only half packs and packs in the style of
   the new one go: Mapbox keeps each style once for all of them, so those can be drawn only
   if the new one can.
3. The other theme's pack stays. Its tiles are the same ones (light-v11 and dark-v11
   ask for the same tilesets), so deleting it frees almost nothing and automatic dark
   mode would download it again every evening.
4. Complete means the SDK's own store says so, with at least one resource, and no
   error since. Those counts are of the tiles. The style is proven when a map that asked for
   it with the phone cut off from any network got it, in a session where its pack was
   there. It counts for that style in every cell, and is remembered with the revision.
   Being offline for the app is not enough: that is our server not answering, and Mapbox can
   answer all the same. Until there is proof the pack is used, both packs stay, and the SDK
   goes over the new one again in later sessions: at once, then after 1, 2, 4… hours, up to
   once a day. A map that does not get its style in 15 s without signal takes the other
   theme, and that pack is finished with the next signal.
5. A failure waits 25 s, then twice as much each time; an attempt that got something
   further starts the wait over. The person does not have to move. Up to 30 min when it
   was the signal or a question that costs nothing. Up to 6 h, starting at 30 min with a
   full phone, when it was anything else: each of those tries can fetch what the phone
   then loses. That wait is remembered, so opening the app again is not one more try.
   What failed for the signal is tried as soon as the signal is back, whatever its wait was.
   Never twice in 25 s, and three times in a row at most with nothing gained: on a line that
   falls every minute, all day, each try can fetch what the phone then loses.
6. A pack that two tries could not get any further is started over once per session. If
   that did not help, doing it again only costs more data. Not one that is short of tile packs
   that could not be fetched (`incomplete`): starting over does not bring them, and the
   others would be paid for again.
7. A download is timed only while the app is open and there is signal. Hours in a
   pocket, without signal, or an hour the person moved on the clock are not a failure.
8. The budget is 220 tile packs. The limit is 750 and the SDK does not say whether a
   style made of three tilesets counts as one or as three: 220 plus the pack being
   downloaded fits both ways. Havana and its surroundings are 81.
9. `OFFLINE_MAP_REVISION` goes up when a style changes under the same URL. Every phone
   then renews its packs as it visits each cell, and the old one stays until then.
10. The lookup asks for the centre of the cell, not for where the person is.
    A new area is looked up and downloaded when the person has been in it for 15 minutes
    (Eduardo, 2026-12-23), not when they come into it. The minutes are kept on the phone.
    The time the app was closed or asleep counts only when the GPS gives a new position in
    the same cell: until then the last one can be from another place. Less than an hour in
    another cell does not start the count over, so the edge of two cells is not a trap, and
    the way back of a trip does not add up with the way there. A pack already started is
    finished without waiting.
11. Release logs say theme, reason, percent, MB, attempt and next wait. Never the cell,
   the coordinates or the SDK's message (it can carry the URL with the token). Those
   only appear in development builds. What the library writes on its own is held back too.

## Contract with the maps

```tsx
const { mapTheme, onStyleLoaded } = useDrawableMapTheme(wantedTheme);
// styleURL={mapStyleFor(mapTheme)}, every colour from MAP_THEME[mapTheme],
// and onStyleLoaded() inside onDidFinishLoadingStyle
```

With signal it returns `wantedTheme`. Without signal it returns the theme of a
complete pack when the wanted one is not on the phone, and it keeps what the map
already shows. `onStyleLoaded` is also what proves a style. A test in each app fails when
its map follows the theme without calling both.

The driver's packs do not depend on this call. Their style is the one of the `MapView` on
screen (`apps/driver/src/lib/mapOnScreen.ts`), so they are right with the map of before
(`navigation-night`) and with the new one, whichever reaches `master` first.

## Tests

- `offlineRegion.test.ts`: every decision, the limit against a count tile by tile, waits.
- `offlineMapSync.test.ts`: the runner on the library's **real** JS manager over a fake
  of the native store (`tools/vitest/fake-mapbox-offline.ts`), with lost events, half
  regions, a killed app, a full disk and deletes that do nothing.
- `offlineMapRaces.test.ts`: theme, network, cell, unmount and SDK answers in every order,
  and random days where the clock is also moved an hour.
- One file per app: the 8 cases of #1930 and the 8 of #1985, plus what only the hook knows.
- `docs/QA_OFFLINE_MAP.md`: the phone check for both apps, and how to measure space with
  one and with two styles.

## Left for Eduardo

Starting at zoom 11 instead of 10, and both themes, once they are measured. The numbers are
in `docs/QA_OFFLINE_MAP.md`. Decided on 2026-12-23: any network until the first map is
measured, and 15 minutes in a new area.
