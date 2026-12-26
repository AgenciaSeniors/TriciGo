# TG-8 cycle 3: one order of priorities for what covers a map

Cross-review `tg8-map-attribution-c3`, round 1 (BLOQUEADO): TG8-C3-01 to C3-08 (P1), C3-09 and C3-10 (P2).

## Why each review found more

The branch made the Mapbox logo and the attribution win always: where a window had no room for both, it shrank the sheet, and the rider lost the vehicle list, the promo field or «Listo». C3-01, 02, 03, 05 and 07 came from that. Instead of another special case, every sheet and panel follows one order:

1. **Every action and every field stays reachable.** A sheet never gets less than its fixed content (handle, paddings, notices, pinned footer, the list's fade), measured on screen, plus one usable row (56 pt). What does not fit scrolls.
2. **Then the logo and the attribution get their 44 pt strip**, by capping what covers the map.
3. **When the window cannot hold both, the cap is dropped**: the sheet is exactly as tall as on master, and the ornaments go to the best strip left (`placeMapOrnaments`).

Where rule 2 must hold (tested): 320x568, 360x640, 390x844 and 412x915, text at 1x and 1.3x, keyboard closed. Rules 1 and 3 hold on any window (tested also at 480 and 360, text 2x, keyboard open).

## Where the order lives

Rewritten on 2026-12-26, when the branch was brought up to date with the maps of AgenciaSeniors/TriciGo#2074 (rider), the driver's map, the web's `useWebMap` and the panel's tiles. Those maps are kept as they are and the attribution goes on top of them; the pieces of cycle 3 that belonged to the old maps (`sheetRoom`, `proximityBannerPlace`, `cornerInsetUnderSiteTop`, `SiteTop`) are gone.

| Screen | Function | What it does |
|---|---|---|
| Rider booking sheet | `bookingSheetLayout` (`apps/client/src/lib/mapPadding.ts`) | master's sheet, capped under the strip while the button and one vehicle (72 pt of list) fit; the notice goes into the list if that makes the room |
| Rider booking sheet, keyboard open | `keyboardSheetLayout` | leaves the strip under the address card, or without the card, which steps aside; else what it needs |
| Rider pickup panel | `pickupPanelMaxHeight` | its content scrolls; no limit when there is no room for the strip |
| Rider active ride | `RideMapView`: `bottomOverlay`, the sheet as measured | «Recentrar» goes beside SOS where it would reach it |
| Rider pin screen | `ConfirmLocationScreen`: the confirm bar as measured | — |
| Driver home sheet | `homeSheetStops` (`apps/driver/src/utils/homeSheetStops.ts`), `HomeMap` with `homeSheet.store` | every stop capped, no repeats; a cap under the resting stop gives master's ladder, and so does a sheet that has not opened yet (TG-463) |
| Driver trip and summary | `useTripSheetStore` + `measuredTripSheet`; master's sheet already stops 96 pt under the header | on Expo-web, `webTripSheetMax` with the measured header, handle and footer |
| Web `/track`, phone | `track.css` and `lib/trackPanelSnap.ts`, the same numbers | the panel stops 44 px under the header, and keeps 88 px (its handle and a row) first |
| Web, every map | `lib/map/map.css`: both corners over `--map-covered-bottom` | — |
| Web, a map longer than what shows of it (`/book` on a phone) | `lib/map/corners.ts` | the corners stay over the edge of the window and the button pinned to it; in a short strip "Centrar" goes beside the zoom and the "i" beside the logo |
| Driver home, offline | `OfflineVeil` | the veil goes round both |
| Panel | `PanelTiles` (Leaflet over Mapbox's tiles) | already showed both; the guard now reads it |

## Tests

Each reviewer scenario that still exists is a test that fails without its fix. Tables: `apps/client/src/lib/__tests__/logoStrip.test.ts` (booking, pickup, keyboard) and `apps/driver/src/utils/__tests__/mapStripSweep.test.ts` (home stops, trip sheet, web panel and summary). Positions on the real maps: `mapOrnaments`, `webMapOrnaments`, `bookingMapOrnaments` (rider), `homeMapOrnaments`, `mapOrnaments`, `webMapOrnaments` (driver), and `trackMapOrnaments` and `mapCorners` (web) `.screen.test.tsx`.

What this changes in the tests of #2074: with letters at 200 %, the booking sheet of a 640 pt phone goes from 320 to 264 pt and the one of an 800 pt phone from 400 to 276 pt, because rule 2 comes before master's height. The list under the pinned button scrolls and still shows a vehicle.

## Open questions for the product owner

- Three stops at 1.3x on a 568 pt phone with a bottom bar: the card and the sheet cannot both fit with the strip; the sheet keeps master's height and the logo is covered. Should the address card scroll or become compact with three stops?
- With the keyboard open, a short window falls back to the sheet's content first: the logo is covered while typing there. Is that acceptable?
