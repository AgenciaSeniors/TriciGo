# TG-36 airport vehicle switches in the rider app

The existing passenger screen test returns one synthetic Triciclo minimum. That verifies zone attribution but cannot detect reuse of the previous vehicle's price. The web check in #1873 already covers two passenger prices.

1. Use the existing local backend and booking screen in `bookRide.screen.test.tsx`. Supply separate Auto and Confort floors for a single trip. Use distinct pickup coordinates per scenario to avoid the route cache.
2. Switch in each direction. Check both confirmation prices and the zone note, then confirm once. Verify one ride request with the final service and integer CUP amount.
3. Prove the gap with a temporary wrong-price request in a disposable copy. The old case should still pass while each switch should fail. Repeat against unmodified product code and check the related booking suites.

No change to the app, shared services, SQL, flags or live pricing. This exercises the client up to the fake HTTP boundary. It cannot validate airport geometry, installed builds, server enforcement or settlement.

## Evidence on 757db753

The old suite passed all 36 cases. In a separate copy, change only the passenger request in `apps/client/src/hooks/useRide.ts` so that Auto sends 29,400 CUP and Confort sends 24,500 CUP. Keep the screen prices unchanged. With the filter `-t 'a zone minimum|airport price shown'`, the old case passed. Both new cases failed on the wrong amount in the request.

With the original hook, the three suites passed all 83 cases.

```sh
cd apps/client
../../node_modules/.bin/vitest run --no-cache --maxWorkers=2 bookRide.screen bookingSheetTg106.screen zoneMinimumExpoWeb.screen
```

The amounts are test fixtures. Use the current conversion rate for device checks and compare the displayed, submitted and settled amounts on the same ride.
