# TG-8: the Mapbox logo and credit on the maps of the two apps

Status: approved by Lucía on 2026-12-24. #2053 (driver's map and home, which carries #2052) is in `master`.
#2074 (rider's map) is not yet: the work starts on top of its branch, and the two home screens wait for the
plan review by Codex (see the plan).

## Why

Mapbox's terms ask for its logo and its text credit on every map drawn with its styles or data
(docs.mapbox.com/help/dive-deeper/attribution, read 2026-12-24). They can be moved, but they stay on
the map and legible. In the apps the credit may be the SDK's own "i" button. The page says nothing
about small maps or about a sheet that covers part of the map.

Eduardo approved this part on 2026-11-27 ("cumplir los términos"). The web (#2046) and the panel
(#2080) already comply. Every map of the two apps still hides both: `logoEnabled={false}`,
`attributionEnabled={false}`, and `attributionControl: false` in their Expo-web builds.

## Goals

- The logo and the "i" are on every map of the two apps, legible, in light and dark, with every screen
  in the state it opens in.
- Nobody can hide them again without a test failing.

## Not goals

- No sheet, panel or card changes its height, its stops or its scroll. The previous branch did that
  (`claude/tg8-map-attribution`, 72 files, blocked four times by Codex), and its last open findings
  came from there.
- Nothing in `apps/web` or `apps/admin`.
- No change to the style, colours, camera or gestures of the maps, except the driver's home (below).

## Approaches

1. **Bottom left, at the height of "Recentrar"** (picked by Lucía, 2026-12-24). It uses the height each
   map already knows. It is covered in the cases listed under "Accepted limits".
2. Top left, under the header. Always in view, but the high-demand notice, the "waiting for the driver"
   note and the destination pin of the booking are there and would have to move.
3. Bottom left with a strip that no sheet may cover: what the previous branch did. Ruled out: it takes
   room from the content on small phones.

## Design

**One rule, in one place** (`packages/utils/src/mapCredit.ts`). Given how much is drawn over the map's
bottom edge, it returns the props of the native map: logo and "i" on, both 8 pt above that, the logo
8 pt from the left edge and the "i" to its right. Never negative, never above the map's own height.

What the native library does, read in `@rnmapbox/maps` 10.3.0 and MapboxMaps iOS 11.18.2:

- Android keeps whole numbers only (`getInt`), so the rule rounds.
- iOS measures from the safe area. On a map that reaches the bottom of the phone, the rule takes off
  the home bar's inset, or the logo ends that much too high.

| Map | What covers its bottom | Known today |
|---|---|---|
| Rider, booking | the vehicle sheet, or the panel shown without a pickup | sheet yes; the panel has to report its height |
| Rider, looking for a driver | nothing | - |
| Rider, active ride | the proximity banner | yes (`bottomOverlay`) |
| Rider, ride detail | nothing | - |
| Rider, confirm a point | the "Confirmar" button | measured where it is drawn |
| Driver, home | the home sheet at the height it opens in (45 %) | wrong, see below |
| Driver, trip and its summary | the trip sheet, where it rests | yes (`sheetHeight`) |
| Driver, trip detail | nothing | - |

**Booking: the distance label.** It floats in the same row, centred. Here the "i" goes to the right
corner, which is free ("Recentrar" is never on this map), so the label fits in one line at 360 pt. Its
side margins keep it off both, and with large text or at 320 pt it wraps instead of covering them.

**Driver's home: one number for the button and the logo.** The map is as tall as the window, but the
sheet is measured on the screen above the tab bar, and it opens as tall as its content, up to 45 % of
that screen. Seen in the emulator on an 800 pt window, with "Recentrar" and the logo at 376: with
gestures the sheet's edge is at 371.5 and both are whole; with Android's three-button bar it is at
395.5, and it hides the logo and cuts the button in half. The screen reports its real height and the
number becomes the highest the sheet opens; the button, the logo and the camera's padding all use it.

**Expo-web builds of the apps** (`WebMapView`, `SavedLocationsMapWeb`, the driver's `WebMap`): the
`attributionControl: false` line goes away and mapbox-gl shows its own logo and credit.

**The guard.** A short test reads the sources of the two apps and fails on a native map without the
rule's props, on `logoEnabled` or `attributionEnabled` set to false, on `attributionControl: false`, and
on CSS that hides `.mapboxgl-ctrl-logo` or `.mapboxgl-ctrl-attrib`. It is plain text matching: a value
worked out at run time gets past it, and the screen tests cover that.

## Accepted limits

The logo is covered, together with the map around it, when:

- the driver raises the home sheet over the height it opens in;
- the rider types with the keyboard up in the booking;
- the one-time "hold the pin to move it" hint shows (seven seconds, once per installation);
- a proximity banner with very large text is as tall as the map (it can be dismissed).

Offline, the driver's home draws a 35 % veil over the map, so the logo is dimmer there. The captures
decide whether that is legible; if not, the veil stops above the row.

## How it is checked

- Tests first: the rule's numbers; one screen test per row of the table, reading the props the map
  gets; the booking label at 320 and 360 pt; the guard, seen failing on today's sources.
- Emulator, before the PR is ready: every row of the table in light and dark at 360 × 800, plus 320 × 568
  for the booking with three stops, the case Codex blocked before. A tap on the "i" opens its window.
- iPhone: the safe-area offset can only be seen there. If there is no iPhone at hand, the PR says so.
- The apps ship it by OTA: no native code changes.

## Size and order

About eight source files plus tests, one PR. It touches `(tabs)/index.tsx` of both apps (money and
dispatch areas), so the plan goes through `cross-plan-tricigo` and the PR through
`cross-review-tricigo`.

From `claude/tg8-map-attribution` only the idea of the guard and the measured sizes of the logo (85 × 21)
and the "i" (24) are reused. When this PR merges, that branch can be deleted.
