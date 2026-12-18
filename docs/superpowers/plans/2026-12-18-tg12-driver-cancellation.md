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

## Screen checks

Run `pnpm --filter @tricigo/driver test tripCancellation.screen`. The test
clock is an hour ahead of the simulated server. With a new snapshot the
no-show action appears at 05:00. When opened directly at 05:00 it asks
for a preview before cancellation. The screen sends the reason, the
verdict and the duration of any pause. With a regular reason and an
expired grace verdict the sheet stays open and preserves the driver's
note. Only a second confirmation accepts the changed pause.

All five tests passed on the unchanged trip component. Five separate
edits to a disposable copy made the suite fail. Using the phone clock
broke two checks. Delaying the boundary by 1 ms broke three. Replacing
the no-show reason with `other` broke two. Dropping the preview verdict
broke three. Closing the sheet after `verdict_changed` broke one.

## TG-180 reproduction

In a disposable checkout, append these tests to
`apps/driver/src/screens/__tests__/tripCancellation.screen.test.tsx` and
run the same command. These two cases expect the action to appear without
a newer trip snapshot. The current app fails both.

```tsx
it.each([0, 6])('offers no-show after the wait and %i unchanged reads', async (reads) => {
  await atPickup(299);
  expect(queryAllButtons(noShow())).toHaveLength(0);
  await advance(1000);
  for (let tick = 0; tick < reads; tick++) {
    await advance(5000);
    await act(async () => {
      const store = useDriverRideStore.getState();
      expect(store.applyServerTrip({ ...store.activeTrip! }, store.tripTicket())).toBe('current');
    });
  }
  const timer = document.querySelector('[data-testid="wait-row-time"]');
  expect(timer?.textContent).toBe(reads === 0 ? '05:00' : '05:30');
  expect(queryAllButtons(noShow())).toHaveLength(1);
});
```

The timer advances but the action stays hidden. In a separate control,
applying version 3 instead of the unchanged version 2 at 05:30 made it
appear immediately. `WaitTimer` updates its own state each second.
`DriverTripView` evaluates `noShowButtonVisible` during its own render,
and `applyServerTrip` ignores a full row at the same version. These checks
simulate unchanged reads at the foreground poll interval. A GPS event or
another parent update can affect the delay on a phone. A fix should keep
using the server clock and respect the server's preview.
