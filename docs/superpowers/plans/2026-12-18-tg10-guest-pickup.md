# TG-10 · Guest pickup during ride changes

Use the real driver screen at fa0d993e with the screen harness, fake RPC
responses and an intercepted dialer. Delay both guest reads for trip A,
move to trip B, then let A finish. The current rider and requester must
still be B's. Check the controls when the trip stops being a guest ride.
Use a disposable mutation to demonstrate the regression. This is read-only
screen coverage. The driver route calls ride, incident, delivery and wallet
services. Keep product behavior unchanged pending independent review.
No real trip, SMS, dialer or service call.

## Evidence

Without the request and live-key checks on a disposable copy, the
delayed first contact replaced the second. The new test failed and the
control passed. The unchanged screen passed all 50 cases in
driverTripDistances.screen.test.tsx. Both intercepted phone links still
refer to the second trip. After changing to a regular trip the guest
controls disappear. Type checking, targeted lint and locale parity passed.
This does not verify SMS delivery, device calling or a live booking.
