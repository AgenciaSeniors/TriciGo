# TG-12, item 8 — cancellation from the driver's active trip

The existing tests exercise the no-show predicate, the cancellation sheet and
the driver's ride actions separately. Check the path between them using
`DriverTripView`, the real cancellation sheet and the driver's API against
synthetic HTTP responses. No device, GPS trace, deployed RPC or actual offer
pause is involved.

1. Start with a driver at pickup, including a phone ahead of server time.
   Check the separate no-show action before and at five minutes. Also let
   the clock cross the boundary without moving the driver or updating the ride.
2. Confirm the preview uses the current ride and selected reason. A verified
   no-show and a counted no-show must send the consequence actually shown.
   For a standard cancellation, simulate a grace preview that expires before
   confirmation. The ride must stay open until a second confirmation.
3. Change the screen wiring in a disposable test copy to prove these checks
   catch a regression. Re-run the original screen, neighboring tests, types
   and lint. Record any failed expectation on the original separately.
4. On device, still check the waiting time, pickup distance, offer pause and
   actual outcome against the server in a designated QA ride.
