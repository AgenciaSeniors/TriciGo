# Sharing a tracking link

This feature is the tracking link. The empty-seat option at booking is a
different feature. There is no per-screen switch for sending the link.

The rider's active trip and safety screens and the web tracking page use
`rideService` and a ride's share token. The token can already exist on acceptance
(00145). If absent, `generateShareToken` conditionally persists one. An existing
token by itself does not mean the user sent the link. See `isTripShared` in
`packages/utils/src/shareRide.ts` for the local shared mark and automatic contact
count. Guest trips have a separate display rule. On Android, opening the chooser
can set the local mark even if the person later cancels.

The public web route `/track/share/[token]` calls `get_shared_ride_by_token`
(00176) and polls `get_shared_trip_state` (00268) while active. It shows the
available state, which can lag when connectivity is poor. The app's separate
`/ride/share/[token]` handler resolves the ride and opens its detail view.

Stopping sharing clears the ride's token and expiry for the requesting customer.
`revokeShareToken` checks the affected row before reporting success. The link is
common to its recipients. Revoking it does not change trusted-contact settings
or recall information already seen.

With a test trip, check both the system share and web copy paths, then revoke
and reopen the old link in a fresh browser. Verify a failed revoke produces
an error. Keep real links and location data out of test evidence.
