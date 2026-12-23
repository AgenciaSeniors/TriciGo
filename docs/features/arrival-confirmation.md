# Arrival confirmation

The booking customer can answer a driver's arrival question in the active ride
or the web tracker. The driver sees the wait on the trip sheet. The registry
marks the ordinary prompt as on. Only the optional manual destination action
uses `destination_manual_arrival_enabled`. Migration
[00783](../../supabase/migrations/00783_destination_confirmation.sql) seeds
that switch off if it is absent. Check deployment and availability separately.

## Customer answer

Both the [app](../../apps/client/src/components/ArrivalRequestCard.tsx) and
[web](../../apps/web/src/app/track/%5Bid%5D/ArrivalRequestCard.tsx) use
[riderArrivalPrompt](../../packages/utils/src/arrivalRequest.ts).
With the 00783 fields, pickup requires `driver_en_route` and destination
requires `in_progress`. The server asks when the driver marks an arrival
between 100 and 500 m from the point. A yes is valid for 5 minutes.
This is not the question about a finished ride, which has its own card
(00697, `RideFinishConfirmCard`).
The customer who booked a guest ride needs to check with the traveler first.
Unavailable driver GPS has its own flow.

With the 00783 fields, `rideService.respondDriverArrival` sends the request ID.
A saved refusal leaves the affirmative action available. Changing the answer
also sends the refusal ID so that a later refusal cannot be undone by mistake.
A stale request or refusal triggers a refresh. A reply to an earlier request
or an older ride version must not replace the current ride.

When the request ID field is absent, the legacy positive answer remains
available. A negative answer cannot be saved in this mode. Both cards
explain how to contact the driver. A present field with a null value is
different: there is no identified request to answer.

## Driver wait

The [trip sheet](../../apps/driver/src/components/DriverTripView.tsx)
distinguishes a pending answer from a refusal. After an ordinary confirmation,
the driver checks the current step and marks arrival if still prompted.
The displayed distance does not establish eligibility.

[useDestinationArrival](../../apps/driver/src/hooks/useDestinationArrival.ts)
checks server eligibility for the current request. A countdown alone cannot
enable the manual action. Under 00783, a passenger trip needs an unanswered
destination request, no pending stop and at least 60 seconds of waiting.
The manual RPC checks the assigned driver, request and location again under
the ride lock. It records the exception and marks arrival. Trip completion
and payment remain separate. After a lost reply the hook rereads the trip.

## Verification

Run `node scripts/check-docs.mjs --base origin/master` from the root. With
dependencies installed, run these synthetic checks in the indicated workspaces.

```sh
(cd packages/utils && ../../node_modules/.bin/vitest run arrivalRequest)
(cd apps/client && ../../node_modules/.bin/vitest run rideActiveTrip.screen rideWatcher)
(cd apps/web && ../../node_modules/.bin/vitest run trackRide.screen)
(cd apps/driver && ../../node_modules/.bin/vitest run destinationConfirmation driverTripActions.screen driverTripDistances.screen)
```

The migration has its own rehearsal in `supabase/tests/00783/`.

For device QA, compare the wait, saved refusal, changed answer and legacy
failure on both sides of the same isolated test ride. Check manual action
visibility separately with the switch off and in an eligible test fixture.
