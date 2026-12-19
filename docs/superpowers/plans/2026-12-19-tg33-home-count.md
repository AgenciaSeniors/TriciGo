# TG-33 · Count drivers near the passenger pickup

**Draft for review, point 4.** The Matanzas pilot needs a local count.
Neither the radius nor the treatment of small counts is decided. No
change here enables a province or modifies matching, fares or the app.

## Two independent failures on 5f505512

In `apps/client/app/(tabs)/index.tsx`, IdleView calls
`count_online_drivers({ p_within_minutes: 5 })` on mount and every
30 seconds. Migration 00180 counts online profiles with a heartbeat
strictly newer than the cutoff. It receives no pickup. The chip appears
for any positive response. Each completion can overwrite a newer result.

To reproduce, use the signed-in home setup from
`apps/client/src/screens/__tests__/bookRide.screen.test.tsx` in a disposable
copy. Register the count path after the default fake RPC handler. Assert
the request body above. For each row below, read the visible Spanish chip
after rendering the home screen and draining pending updates. Use 1 km
and 640 km as synthetic distances, 30 and 60 seconds as heartbeat ages.
Use 5 km **only as a test parameter**. Compare returning the count of
fresh online profiles with returning that same count filtered by distance.

| Input | Current contract | Distance-filtered fixture | Desired |
| --- | --- | --- | --- |
| Near only | 1 | 1 | 1 |
| Remote only | 1 | hidden | hidden |
| Both | 2 | 1 | 1 |
| Offline plus online at exactly 300 seconds | hidden | hidden | hidden |
| Empty | hidden | hidden | hidden |
| Success 2, HTTP 400, success 1 | 2 → hidden → 1 | same | same |
| First read held, next returns 0, first returns 2 | 2 | 2 | hidden |
| First read held, next returns 1, first fails with HTTP 400 | hidden | hidden | 1 |

For the final rows hold the first HTTP response in a promise, invoke the
captured 30-second callback, assert its result, then settle the promise
and assert again. Four of eight checks failed on the current contract.
Two still failed with distance filtering. This exercised the real screen
with synthetic HTTP, without executing PostGIS or using a device.

## Proposed sequence

1. Agree on the pickup source, radius and eligibility. Count distinct
   fresh drivers once even when they have multiple vehicles. Decide
   explicitly how a busy driver, a cargo-only vehicle, test accounts,
   sparse areas and missing location affect display. The home count is
   informational and must never guarantee an offer. Do not infer a
   radius from dispatch range or use the length of a map response.
   Migration 00645 caps those pins at 50 and varies their locations.
2. After plan review, add an authenticated, aggregate-only RPC under a
   new name. Preserve the existing signature for installed clients.
   Validate coordinates, bind the distance limit on the server, use the
   indexed geography predicate and server clock, and return no individual
   rows. Review repeated-query privacy, minimum cohort and rate limits
   before exposing the result. Explicit grants, a fixed search path and
   test-account isolation need dedicated SQL tests. Inspect the query
   plan on representative synthetic data before enabling polling.
3. In IdleView key reads by current pickup and session. Clear the old
   chip immediately on a change or invalid pickup. Apply success **and**
   failure only from the latest read for the same key while mounted.
   Invalidate pending reads on blur, sign-out and unmount. Refresh once
   on return. Hide on missing RPC, permission denial, failure or zero.
   A national fallback would reintroduce the first failure. Confirm
   that failure telemetry can distinguish a failed read from a real zero
   without logging coordinates.
4. Run the matrix against the implementation. Add location switches
   during a read, late success after logout, both sides of the radius
   and a driver across a provincial boundary but within range. Verify
   the actual badge on Android and iOS in all three locales. Test old
   clients with the new server and a new client without the RPC.
   Roll back by disabling the new display, retaining both contracts.

Independent plan review precedes implementation. Check access, schema,
dispatch and the money-sensitive home route again on the real diff.
Coordinate with pending home changes before modifying IdleView.
