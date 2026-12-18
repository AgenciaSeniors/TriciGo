# TG-13 · Saved location map selection order

Rider item 3, [TG-13](https://edua56621636.atlassian.net/browse/TG-13) reservation 12461. Baseline 5e2bf3d3, 18 December 2026.

## Scope

A rider using the Expo client on the web can pick a point in the map for a saved location. The map moves the marker immediately, then looks up the address. Its parent reopens the form on each callback. Check whether a delayed response can replace a more recent point or reopen a form after map selection ended.

The only runtime file in scope is apps/client/src/components/SavedLocationsMapWeb.tsx. Its map, theme and reverse lookup imports trigger no review area. The parent uses customerService and belongs to access. Leave that screen, the editor in #1615, address search, native map, shared UI, services and location storage untouched.

## Test and delivery plan

1. Mount the web map with synthetic points and a stand-in for the WebGL surface. Use the actual reverse lookup with HTTP fixtures. Hold the first response and click again. Deliver the two responses in both orders.
2. End selection while waiting and check that a delayed response cannot reach the form. Verify a fresh choice still works. Also unmount with a pending response.
3. Record the failures on the original component. If reproduced, file a related Error and keep only the latest pending click of the active selection. Preserve the single-click address, coordinates and fallback behavior.
4. Rerun the failing tests, adjacent saved-location coverage, client types, lint and translation checks. Check the shared QA log entries against other active branches before submitting a draft. A browser with a live map and native devices are outside these synthetic checks.

## TG-290 reproduction

[Error TG-290](https://edua56621636.atlassian.net/browse/TG-290) covers the Expo client in a browser. The separate Next.js site and the native picker use other components.

```sh
pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 savedLocationMapOrder
```

At 3283c35e a single tap passed. The other four tests failed. At 4bba4b40 all five passed. The screen harness mounts SavedLocationsMapWeb in jsdom, intercepts the web map click listener and controls the HTTP response for each point. The real reverse lookup composes the address. No location is saved.

| Action | Original callback | Expected and observed after the change |
| --- | --- | --- |
| Tap once and return Central | Central with its point | Same |
| Tap A then B, return A first | A reached the form before B was ready | No callback until B returns, then only B |
| Tap A then B, return B first | “Última e/ Uno y Dos” followed by “Primera e/ Uno y Dos” | Only “Última e/ Uno y Dos” with B’s coordinates |
| Leave selection, reopen it, then return A | A reached the new selection | No callback for A. A fresh tap succeeds |
| Remove the map before A returns | A still reached the callback | No callback |

The form in app/profile/saved-locations.tsx sets the selected address and opens on each callback. The map now checks whether the pending lookup still owns the displayed marker. A later tap replaces that marker, leaving selection clears it and unmounting clears the map. The component still uses the same address and coordinates for a valid point.

## Browser retest

In the Expo web client, open “Lugares guardados” and choose “Elegir en el mapa”. With a delayed first response, click two visibly different points. Confirm the form reopens once with the last point, then close it without saving. Repeat with the responses reversed. Leave selection while waiting and confirm that an old result does not reopen the form. WebGL rendering and interaction on an actual browser are pending.
