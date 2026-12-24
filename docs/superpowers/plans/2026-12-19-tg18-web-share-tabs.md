# TG-18 · Revoking a shared ride across web tabs, point 7

The rider app reads its per-ride share mark on focus. The web listens for
storage events while tracking a ride. Both combine the mark with a live link
and automatic sharing. The existing track tests cover a mark present before
mount, lagging server reads and an unsuccessful revoke.

1. Open the real web tracking page with a synthetic active ride. Change the
   stored mark after mount as another tab would. Verify that only the current
   ride is affected and that removing or clearing local marks never claims
   server confirmation.
2. Check that a queued event delivered after a newer change uses the current
   stored value. A local mark cannot revive a successfully revoked link.
3. Retry a rejected revoke. Hold the second response, try another tap and
   check the pending state, the number of writes and the final confirmation.
4. Exercise the new assertions in disposable negative controls, then run the
   unchanged application with fake network responses and the existing
   sharing suites. No product changes, external requests or real sharing.

## Reproduction

In two same-origin tabs, monitor an active ride with a link and no automatic
sharing contacts. In the second tab, mark a different ride, then this one.
The first tab should offer **Stop sharing** only for the latter. Remove
that mark or clear local storage. Both events should remove the control
without writing to the backend or showing a successful revoke. To model a
queued event in jsdom, add and remove the mark before dispatching the first
event. The latest stored value wins.

With a mark present, return no updated rows for the first revoke. Retry
with one matching row and delay the reply. The pending button stays disabled
and the mark remains until confirmation. On success, remove the mark and
dismiss the error. A late mark alone must not bring the control back.

## Negative controls

A disposable test transform trusted the queued event value instead of
reading storage and left the pending button enabled. Two checks failed.
Accepting the value of an unrelated ride's event also failed the ride
isolation check. The original code passed all three focused cases.

Run the three cases from apps/web.

```sh
pnpm exec vitest run --maxWorkers=1 trackShare.screen \
  -t 'share in another tab|latest mark across tabs|keeps the link on failure'
```

## Results

All 137 tests in eight web files passed, as did 15 rider controls in
`sharedTrip` and `useRideSharedMark`. In Chromium 156.0.8078.79 on Linux,
two offline tabs shared a synthetic origin. One rendered `useTripShare`
and `TripShareStatus` with fake ride and contact services. The other wrote
and removed marks, producing browser storage events. All six combinations
of Spanish, English and Portuguese at widths 360 and 1366 passed the
storage, retry and late mark sequence. Confirming that a real recipient
cannot open a revoked link and testing on Android and iPhone remain pending.
