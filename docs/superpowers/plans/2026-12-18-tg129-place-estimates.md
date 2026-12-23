# TG-307 · Price estimates in province and city copy

TG-129 D11/D12. The public schedule describes hourly minimums and conditional
waiting charges. The static FAQ in San José de las Lajas promises no surprises
at the end. Santa Clara even promises the exact cost. The test named for
the hour only excludes a reference to the zone.

1. Exercise both content registries. Detect promises of a final amount in
   metadata and visible answers. Check that direct price questions mention
   an estimate in CUP, the hour and possible waiting charges.
2. Correct the Spanish editorial source only. Keep the location-specific
   details and availability notes. Avoid hard-coded rates or waiting times.
3. Verify the 16 province and 26 city page components with mocked server
   reads. Check metadata, translation guard, types and the local PR gate.

No changes to pricing logic, booking, the fare table or coverage decisions.
Check the integrated pages on a narrow phone before release.

## Verification

- Open /transporte/granma/bayamo and read the answer about paying for the
  ride. It previously promised the exact cost and said the rider would pay
  the amount shown. Compare the estimate with the extra waiting charge
  described by the fare section.
- The four new publicCopy checks failed on the original content. All 20
  checks in that suite and 245 related tests passed with the change.
- A local server-rendering probe used the existing cubaPages fixtures and a
  timeout. The FAQ remained visible on all 42 routes in both states. In
  offline Chromium, FAQ answers fit at 360 px with a 16 px root in light
  mode and at 320 px with a 32 px root in dark mode, 168 views in total.
  These checks cover the FAQ text, not the whole layout or physical devices.
