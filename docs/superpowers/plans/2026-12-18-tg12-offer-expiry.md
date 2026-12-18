# TG-12 item 5 — driver offer expiry

Check the boundary between the clock helpers, AppState and the actual offer
card. The existing rejection tests press the decline button. Expiry must
call the separate expiry callback once without accepting or refusing a ride.

1. Use the real IncomingRideCard, a fake clock, simulated AppState events,
   synthetic ride data and the screen-test HTTP harness. Keep device time an
   hour ahead of the server. Observe visible seconds and callback arguments.
2. Advance wall time without interval ticks. Resume before, at and after the
   deadline. Cover a card first mounted in the background, a repeated active
   event, an extended offer for the same ride, cleanup and a pending accept.
3. Run negative controls in disposable test copies. Exercise a tap between
   ticks when the server deadline has already passed separately. Distinguish
   what the card requests from the server's actual decision.
4. Run relevant card, store and clock tests, then the driver suite, type
   checking and targeted lint. Record local evidence and remaining work.

No change to dispatch, ride state or telemetry. No live offers. Android
timer suspension, sound, lock screen, push delivery, opening the app and
the server verdict all require separate verification.

## TG-185 reproduction

Use a disposable copy of the driver app. Copy
`apps/driver/src/screens/__tests__/offerExpiry.screen.test.tsx` next to itself
as `expiryBoundaryK.screen.test.tsx` and append the two cases below. Run
`pnpm --filter @tricigo/driver exec vitest run expiryBoundaryK.screen --maxWorkers=1`.
The extra cases are deliberately separate from the nine regression checks.

```tsx
it('does not still advertise a second after the deadline', async () => {
  await show(1250);
  await advance(1500);
  expect(screenText()).not.toContain(countdown(1));
  expectSilentExpiry();
});

it('does not start an acceptance after the server deadline', async () => {
  await show(1250);
  await advance(1500);
  if (!onExpire.mock.calls.length) {
    await press(getButton(tr('home.accept', { ns: 'driver' })));
  }
  expect(onAccept).not.toHaveBeenCalled();
});
```

On 18 December at 08:50 UTC, with driver 1.8.1, Vitest and jsdom, the
following results came from the same simulated offer and corrected clock.

| Driver source | Controls | Text at 1500 ms | Calls to onAccept at 1500 ms | Failed probes |
|---|---|---|---|---|
| master 97b084b7 | 9 passed | Vence en 1s | 1 | 2 |
| [PR 1539](https://github.com/AgenciaSeniors/TriciGo/pull/1539) 5ad721a3, isolated archive | 9 passed | Vence en 1s | 0 | 1 |

At 1249 ms both versions still allow a valid tap. The card recalculates
once a second. A deadline 1250 ms from mount falls between the 1000 ms
and 2000 ms updates. Neither test asks the server to accept a ride.
Coordinate with TG-113 on its late-tap check. Retest the displayed time
and the action separately, including a real device recording. These tests
leave the handling of an already pending acceptance past expiry to TG-113.

## Regression checks

Six independent changes in disposable copies of the card each turned
the suite red. Using phone time broke eight cases, skipping the resume
tick broke four, sending a refusal on expiry broke five, calling accept
twice broke one, ignoring an extended deadline broke one and leaving the
interval running broke one. The unchanged card passed all nine cases.

The focused run included offerExpiry.screen, offerCardReject.screen,
offerCountdown, rideStoreOfferEvents and driverTripActions.screen. All
85 tests passed. Driver type checks, lint on the new file and i18n checks
also passed.

The full driver suite passed all 1460 tests in 161 files with three workers.
