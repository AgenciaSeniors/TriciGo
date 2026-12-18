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
