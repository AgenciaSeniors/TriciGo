# TG-18 point 9 · Web ride details and route ordering

1. Use the web screen harness with a synthetic rider and two ended rides.
   Hold the first ride row or location history, switch the route parameter
   and resolve the second ride first. Distinguish a late success, a missing
   row and a failed read. Check which origin and route remain visible.
2. Use the real TrackingMap against the existing Mapbox stub. Delay the
   planned route until the recorded trail arrives. Check successful and
   unavailable directions and the fallback when the trail is unusable.
3. Prove the controls against deliberate changes in a disposable copy.
   Keep the shared rider page and map unchanged. Record any failing
   scenario separately and identify the review areas before any fix.

## What to verify

The detail test uses real service reads over the screen harness's synthetic
HTTP backend. It holds the location events for A until B has its own
trail. The map must retain B's points when A answers. The map tests
control the route request and record the GeoJSON passed to a Mapbox
stub. If the recorded path arrives first, neither the later directions
nor their straight-line fallback can replace it. A single finite location
and an invalid second point require planned directions.

Run with `pnpm --filter @tricigo/web exec vitest run --maxWorkers=1 rideDetailTrail`.
In a disposable checkout of `fa0d993e` with the test changes, try each
mutation separately and restore the file before the next case.

| Deliberate change | Expected failure |
|---|---|
| Ignore the cancellation guard before setting the trail in `rides/[id]/page.tsx` | The delayed GPS result clears B's recorded route. |
| Ignore cancellation after the static route request in `track/TrackingMap.tsx` | Both a planned result and a missing result overwrite the GPS path. |
| Accept just one finite point as a complete trail | The map skips the planned route. |

## Navigation boundary

A separate local experiment changed the mocked id while keeping one
instance of the page alive and delaying the entire ride row. A late A
can replace B's origin or show A's error above B. When B is missing or
unavailable after A loaded, A's address also remains next to the error.
These five synthetic cases rely on React reusing the same page instance.

A minimal Next 15.5.29 App Router fixture in local Chromium logged the
cleanup of `/rides/a` before mounting `/rides/b` on router.push, and the
reverse on Back. This was a routing fixture without an authenticated
rider. Confirm the actual navigation lifecycle on the web before treating
the same-instance result as a user-facing bug. Any change to the shared
ride page needs the access, money and dispatch reviews.

## Remaining browser checks

With a QA account on desktop Chrome, Android Chrome and iPhone Safari,
open two completed rides with different routes. Navigate back and forward
on slow data. Compare the drawn line with the recorded points and confirm
the first route stays gone. Repeat without usable points. Real rendering,
authenticated navigation and phone behavior remain unverified.
