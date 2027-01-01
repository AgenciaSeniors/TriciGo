# TG-33 · Saved places in the rider app's web build

## Scope

The Expo web map in Profile → Saved locations opens over Havana even
with a saved place in Matanzas. A single invalid row can then move the
camera outside Cuba. The parent rebuilds the locations array on render,
so fitting that array again can interrupt the rider while picking a point.

Change only the saved map and its web screen tests. Leave Home, the
separate website, demo settings, booking, permissions, server calls and
the saved address records alone.

## Steps

1. Reproduce the wrong opening and camera moves on the current branch.
   Check coordinates in Mapbox longitude/latitude order, the selected
   index in the original list and empty or invalid input.
2. Use the shared Cuba bounds for markers and framing. Prefer the chosen
   valid place, otherwise show all usable saved places. With none, use
   the recent position already known by the app or the shared national
   center and zoom. Accept a valid cached position as a map hint only.
3. Do not request a fix or a permission. Ignore a delayed cache read
   after map movement, point selection, new saved places or unmount.
   Keep the camera steady on equivalent list updates and theme changes.
4. Exercise map refreshes, picking and the existing reversal order tests.
   Run targeted screen and source checks, type checking and lint. Treat
   the map stand-in as synthetic evidence, not device coverage.

## Evidence

At 21da320ab the two existing map suites passed 21 tests. Nine new
opening and camera cases failed on that baseline. An intermediate build
also moved back to a saved point after leaving the picker unchanged. A
separate regression now checks that case and another holds the cache
read until after a tap while the reverse lookup is pending.

Final local checks used synthetic coordinates, storage, HTTP and Mapbox.

- Client Vitest passed 129 tests in 11 suites, including 11 new cases.
  Filters were webMaps, webRideMap, webMapOrnaments, savedLocationMapOrder,
  savedLocationsClean, savedLocationsKeyboard, savedLocationsManage,
  mapBrandColours, positionReaders, untranslatedText and userLocation.
- Utils Vitest passed 108 tests in mapAttributionGuard, mapAttributionRules
  and searchOutsideCuba.
- Client TypeScript (no emit, incremental off), targeted ESLint and
  scripts/check-i18n-parity.mjs passed.
- No permission prompt, GPS request, native module, deploy or server
  change. The bounds are the existing search rectangle for Cuba. Records
  outside it remain in the list. The hint can be old and is used only
  for the camera. No pickup, address or selection is inferred from it.

For a real browser check, start with no places and no stored position,
then with a known Matanzas position. Open an existing place in Matanzas,
move the pin, refresh the list and save. Check that the map stays on the
chosen spot while picking, and that the saved point is visible afterward.
Other fallback settings shared with Home and ride maps remain out of scope.
