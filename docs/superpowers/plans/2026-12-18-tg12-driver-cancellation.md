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

## TG-180 implementation plan

**Goal.** Expose the existing no-show sheet at the first opportunity
after five minutes by the corrected server clock, including when the
trip version never changes. The server still determines whether the
driver is close enough and the absence qualifies.

1. Move the two failures above into
   `apps/driver/src/screens/__tests__/tripCancellation.screen.test.tsx`.
   Check 299999 ms and 300000 ms, an arrival timestamp that arrives
   late, a suspended app resumed past the threshold, and unmounting or
   starting a trip immediately before the deadline.
2. In `apps/driver/src/components/DriverTripView.tsx`, isolate the
   existing no-show control in a small child. Read the status and
   arrival timestamp from the current trip. Reuse
   `noShowButtonVisible` and `NO_SHOW_WAIT_MINUTES` in
   `src/utils/cancelConsequence.ts`. Schedule a wake-up for the remaining
   wait only for a valid arrival in the pickup state. Recheck against
   `serverNowMs()` when it fires and on foreground return. If the clock
   correction moved the deadline later, reschedule the remaining wait.
   Reset on a changed ID, status or timestamp. Cancel the timer and
   remove the foreground listener on cleanup.
3. Recheck eligibility on press. Keep the busy guards and the existing
   reason, preview and confirmation flow. Verify ordinary cancellation
   remains available, a single button appears and a tap only opens the
   sheet. Preserve the offline guard from TG-113 if present.

Do not force trip store updates to advance the clock. The display timer
in `trip/WaitTimer.tsx` updates only itself and its free billing minutes
are unrelated to the no-show threshold. Avoid rendering the entire map
on every tick. On device check that the button does not displace a
different action under a finger as the countdown crosses five minutes.

## Verification commands for the reviewer

```sh
pnpm --filter @tricigo/driver exec vitest run tripCancellation.screen cancelConsequence --maxWorkers=2
git grep -nE 'noShowButtonVisible|NO_SHOW_WAIT_MINUTES|openNoShow' -- apps/driver/src/components/DriverTripView.tsx apps/driver/src/utils/cancelConsequence.ts
git grep -n 'serverNowMs' -- apps/driver/src/components/trip/WaitTimer.tsx
```

## Plan review

Work ID `tg180-driver-no-show-plan`. Independent access, dispatch and
money review is pending. No verdict recorded or runtime change made.

The reviewer commands passed locally on December 18. The plan review
could not start because the independent runner was unavailable.
