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
