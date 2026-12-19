# One-off scheduled rides

This note describes the baseline for TG-90. Proposed launch rules and the
redesign in #1434 are outside this baseline. No switch state was read.

## Entry and time

The native rider home has no control that sets the draft departure time.
The checkbox in `apps/client/app/(tabs)/index.tsx` belongs to the Expo web
branch. A validation in `useRide` for a scheduled draft does not make that
control reachable on a phone.

On the Next.js site, `/book` shows the control only when
`scheduled_rides_enabled` (00042) resolves true. It is independent of
`recurring_rides_enabled`. A local date and time are interpreted in the
browser time zone, then serialized to UTC. The scheduled list on the
website displays Cuban time. The server separates scheduled trips from
the active trip lock (00448) and limits pending requests (00655).
A future request does not establish that a driver has accepted.

## Finding a request

After a scheduled request the site routes to `/rides`. This page and the
native history tab use `rideService.getScheduledRides` for the rider's
future, scheduled rides still in `searching`. The time comparison uses
the database clock. The website catches a failed list read as an empty
list. An absent card is insufficient evidence to repeat a request.

Check a missing flag and a false flag, a different browser time zone, a
failed list read, and a ride that has moved from searching to accepted.
Use synthetic HTTP and inspect the displayed time before testing dispatch.
