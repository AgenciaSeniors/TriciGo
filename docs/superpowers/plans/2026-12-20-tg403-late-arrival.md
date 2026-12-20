# TG-403 — delayed manual destination arrival

Exercise the audited arrival in the driver late-result suite. The older far-pin
button uses a different RPC. Render the existing arrival hook with a simulated
eligible request, hold the manual response, then replace the ride or driver.
Verify that neither success nor rejection affects the next wait, status or
messages. Hold the reconciliation read separately and include a live-owner
control. No charge, ride finish or second write is expected.

Use a disposable copy to check that removing the owner guard after the write
breaks the test. Run the suite against unchanged production code. This covers
the hook after confirmation, not the sheet layout, call action, distance
choice, server, rollout switch or device behavior. No production code changes.

## Verification commands for the reviewer

From apps/driver run:

```sh
../../node_modules/.bin/vitest run --maxWorkers=1 lateTripResults driverTripDistances
../../node_modules/.bin/tsc --noEmit --incremental false
```
