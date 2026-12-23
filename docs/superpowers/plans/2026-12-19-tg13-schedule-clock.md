# TG-13 | A manually adjusted phone clock and a scheduled pickup

R9-04 records a phone with an offset of one hour. The API checks that
a skewed clock cannot filter out pending rides. The native selector
introduced in #1434 must also use server time for the first offered
pickup and the minimum lead time.

1. Use the real ScheduleRideRow with a fixed server reading near midnight
   in Cuba and a phone one hour behind or ahead. Check the value emitted
   by the switch and a pickup on either side of the minimum.
2. In a disposable copy, substitute device time for the server reading
   in the selector. Verify failures in both directions and restore the
   production source before running the suites.
3. Check the neighboring screen and clock tests, types, lint and locales.
   This test does not address arrival time, real clock synchronization
   or the device checks required to close R9-04.
