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
