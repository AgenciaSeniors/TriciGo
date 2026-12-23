# TG-8 cycle 3: one order of priorities for what covers a map

Cross-review `tg8-map-attribution-c3`, round 1 (BLOQUEADO): TG8-C3-01 to C3-08 (P1), C3-09 and C3-10 (P2).

## Why each review found more

The branch made the Mapbox logo and the attribution win always: where a window had no room for both, it shrank the sheet, and the rider lost the vehicle list, the promo field or «Listo». C3-01, 02, 03, 05 and 07 came from that. Instead of another special case, every sheet and panel follows one order:

1. **Every action and every field stays reachable.** A sheet never gets less than its fixed content (handle, paddings, notices, pinned footer, the list's fade), measured on screen, plus one usable row (56 pt). What does not fit scrolls.
2. **Then the logo and the attribution get their 44 pt strip**, by capping what covers the map.
3. **When the window cannot hold both, the cap is dropped**: the sheet is exactly as tall as on master, and the ornaments go to the best strip left (`placeMapOrnaments`).

Where rule 2 must hold (tested): 320x568, 360x640, 390x844 and 412x915, text at 1x and 1.3x, keyboard closed. Rules 1 and 3 hold on any window (tested also at 480 and 360, text 2x, keyboard open).

## Where the order lives

| Screen | Function | Fixed content measured as |
|---|---|---|
| Rider booking sheet (keyboard closed and open) | `sheetRoom` + `masterBookingSheetMax` (`apps/client/src/lib/mapPadding.ts`) | sheet height minus its list, padding read apart (it changes with the keyboard) |
| Rider pickup panel | `sheetRoom`, master = no limit; the panel's content scrolls | panel minus its list |
| Rider active ride, proximity banner | `proximityBannerPlace` (`apps/client/src/lib/rideActiveMap.ts`): over the map only with the strip, «Recentrar» and the room under SOS; else in the flow, whole | banner, map top (onLayout) |
| Driver home sheet | `homeSheetStops` (`apps/driver/src/utils/homeSheetStops.ts`): every stop capped, no repeats; a cap under the resting stop gives master's ladder | master's resting stop |
| Driver trip panel and summary on Expo-web | `webTripSheetMax` (`apps/driver/src/utils/tripSheet.ts`), measured header | handle + pinned footer (onLayout on the web too) |
| `DraggableSheet` on the web | a scrollable sheet scrolls without a footer as well | — |
| Web `/track` desktop | the floating panels stand on the strip (`--track-map-overlay-bottom`) | — |
| Web `/book` | `cornerInsetUnderSiteTop` stops above the confirm bar | the bar's height |

## Tests

Each reviewer scenario is a test that fails on the code before the fix. Table tests: `apps/client/src/lib/__tests__/keyboardSheetStrip.test.ts` (booking), `rideActiveMapTable.test.ts` (active ride), `apps/driver/src/utils/__tests__/mapStripSweep.test.ts` (home stops, native trip sheet, web trip panel and summary).

## Open questions for the product owner

- Three stops at 1.3x on a 568 pt phone with a notch: the card and the sheet cannot both fit with the strip; the sheet keeps master's height and the logo is covered. Should the address card become scrollable or compact with three stops?
- With the keyboard open and the card kept, many short-window cells fall back to master (the sheet's content first): the logo is covered while typing there.
