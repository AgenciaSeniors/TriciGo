# TG-12 · Remaining driver history scenarios after #1606

The [previous handoff](./2026-12-18-tg12-driver-trip-pages.md#what-changed-from-the-proposal-and-why)
left three cases untested. Start on 87c81bfd, using the existing synthetic
history harness. The underlying route and services involve access, dispatch
and money. Leave them unchanged.

1. Fail the second page and retry. Record the requested offsets and the
   visible boundary cards to verify that recovery starts at the first
   page, then continues at the second.
2. Hold a page, activate Load more twice in the same turn and release it.
   Require a single new read, a single copy of each row and correct
   continuation.
3. Remove the driver profile during a second-page read. Exercise both a
   late success and a late failure. Confirm that old rows and errors stay
   absent and that restoring the profile starts from the beginning.
4. Check that each case detects a broken behavior in a disposable copy,
   then run the focused and full driver suites against the unchanged
   runtime. Keep the device retest separate.

## Findings

All twenty cases in the history file passed on the unchanged route. Four
new cases cover the three gaps. Only synthetic GET requests were observed.

| Scenario | Observable result |
| --- | --- |
| Page two fails with HTTP 503 | The retry action reads offset 0. The next page starts at 20, displays trip 21 and ends pagination. |
| Two taps before the button disables | Only one request for offset 20. Trips 21 and 40 appear once. The next request starts at 40 and returns trip 41. |
| Profile removed during a successful append | The earlier list disappears. No late card or export control appears. Restoring the profile reads offset 0. |
| Profile removed during a failed append | The late error stays off screen. Restoring the profile reads offset 0. |

To repeat, run `../../node_modules/.bin/vitest run driverTripPages.screen --maxWorkers=1`
from `apps/driver`. In a disposable copy, change one behavior at a time.
Ignoring errors for appended pages breaks the first case. Removing the
in-flight guard sends two requests for offset 20. Advancing two page
indices after an append requests 60 instead of 40. Skipping the generation
change on profile removal breaks both delayed response cases. Run those
last two separately from the ignored-error mutation, which would mask
the failure variant.

This validates the screen and request ordering with simulated responses.
It does not exercise a real account change, native list scrolling, an
export, a payment or a live trip. On a test device, repeat with at least
41 synthetic trips and verify that a slow second page cannot skip, repeat
or restore old trips. The device checks on TG-208 and TG-209 remain open.
