# TG-13 · Rider screen recovery on an unreliable connection

The rider watcher has unit tests with service doubles. The active screen tests
normally seed the ride and driver in the store. Cover the gap between those two
layers using the actual home screen, ride initialization, polling, store, service
and Supabase client, with synthetic HTTP responses and a controlled clock.

1. Start signed in with an empty ride store. Fail the startup active-ride reads
   and verify the rider sees the status, driver and plate after the next eligible
   poll for an accepted, en-route or in-progress ride.
2. Fail the ride detail read after a successful lookup. The status should appear
   immediately and the driver card should recover without reopening the app.
3. Exercise a foreground event before the retry interval and an interruption
   during a trip. Keep the current ride on screen until the next successful read.
4. Check that no test makes a new booking. Run the tests on a disposable copy
   with recovery disabled, then on the unchanged code, alongside the existing
   watcher tests. Run client type checks, lint and the review gate.

The test mounts the same hook as the app layout. It does not simulate native
process death, device connectivity, or a production account. Android and iOS
walkthroughs remain open.

## Evidence on 97b084b7

Run `pnpm --filter @tricigo/client test rideRecovery.screen`. The six scenarios
cover three statuses after a failed lookup, foreground recovery, detail recovery
and an outage followed by a status change. All six failed in a temporary copy
with startup retries and detail retries disabled and a failed poll returning the
screen to idle. The application code in this branch is unchanged.

## TG-170 · Reproducing partial driver data loss

An HTTP failure on the ride detail itself is retried. A failure on a secondary
read inside `getRideWithDriver` can instead leave a partial card. The watcher
sees the same ride and driver IDs and skips the next driver detail read.

To reproduce in a disposable checkout, append the following to
`apps/client/src/screens/__tests__/rideRecovery.screen.test.tsx` and run
`pnpm --filter @tricigo/client test rideRecovery.screen`. Keep both assertions
as regular regression tests when addressing TG-170.

```tsx
it.each(['vehicles', 'rpc/get_ride_party_profiles'])('recovers after the first %s read fails', async path => {
  let reads = 0;
  backend.onPath('/rest/v1/' + path, req => {
    if (++reads === 1) return failedRead();
    const row = path === 'vehicles'
      ? { make: 'Moto', model: 'Prueba', plate_number: 'TEST001', color: 'Negro' }
      : { driver_name: 'Conductor Prueba', driver_avatar_url: null };
    return restRowsResponse(req, [row]);
  });
  await renderScreen(HomeWithWatcher);
  await flush();
  expect(title()).toBe(tr('ride.in_progress', { ns: 'rider' }));
  expect(screenText()).not.toContain('TEST001');
  for (let poll = 0; poll < 10; poll++) await advance(3000);
  expectTrip('in_progress');
});
```

On 2026-12-18 at 05:28 UTC, each variant recorded 11 active-ride lookups and
one read of the failed resource in 30 simulated seconds. The plate stayed
absent after the vehicle error. After the name error, the entire card stayed
absent. The trip still said “En viaje” in both cases. These are observations
from jsdom. A device round and its screenshot are pending.
