# TG-36 · Passenger minimum after changing vehicles on the web

## Plan

Extend the existing airport booking fixture in `apps/web/src/screens/__tests__/bookZoneMinimum.screen.test.tsx`. The current scenario submits a cargo booking, so it cannot detect a passenger request carrying the wrong vehicle's minimum.

- Use two independent synthetic zone rows on the same route. Keep the existing Auto-to-cargo control.
- Select Auto then Confort, and repeat the opposite direction. Check both displayed amounts, zone attribution and the selected passenger service and fare in the single submitted request. No map, device, real journey, configuration write or payment.
- Demonstrate a red control with a deliberately incorrect passenger amount in a disposable copy. Repeat on an unchanged checkout with the same test, then exercise the related delivery and quote cases.
- Keep `apps/web/src/app/book/page.tsx`, the shared services and database untouched. Those paths involve money, access and dispatch. Do not infer anything about the live exchange rate, geofence, enforcement, actual settlement, or release readiness from synthetic prices.

## Evidence

Baseline `f563086c`. In a disposable copy of the web page, replace the passenger request's `freshEstimate.estimated_fare_cup` with the fixture's ordinary 2,710 CUP while leaving the displayed estimate and delivery request unchanged. The original cargo case passed. The new requests failed at the payload check in both directions. They expected 29,400 and 24,500 CUP. With the original page the following checks passed using synthetic services.

```sh
(cd apps/web && ../../node_modules/.bin/vitest run --maxWorkers=1 --no-cache bookZoneMinimum.screen bookDeliveryVehicles.screen bookDeliveryForm.screen)
(cd packages/api && ../../node_modules/.bin/vitest run --maxWorkers=1 --no-cache src/services/__tests__/ride.test.ts)
```

The web run passed 22 cases and the API run passed 278. Web types, targeted ESLint and locale parity passed. The fixture supplies zone rows, so real geography and compatibility with deployed clients still need independent confirmation.
