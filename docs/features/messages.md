# Ride chat

Each conversation belongs to one ride. The rider enters through
`TripActionBar` on the active ride, the driver through `TripActionToolbar`.
The web tracking page links to chat from acceptance through `in_progress`.
The customer's web ride detail also links to the thread when the driver
card is available. There is no separate chat feature flag.

## Sending and reading

- `chatService` uses `ride_messages` (00005). The authenticated sender must
  be the customer or assigned driver. The client guard (00653) accepts
  ordinary messages only in `accepted`, `driver_en_route`, `arrived_at_pickup`,
  `in_progress` and `arrived_at_destination`. It rejects blank bodies and
  bodies over 1,000 characters. All three text inputs cap text at 500.
- Reading and writing have different windows. Under 00295 the customer
  retains read access to their own ride messages. The driver can read in
  the five states above and while the ride is disputed. A dispute does
  not reopen sending. The rider and web composers hide when the known
  status disallows sending. The driver input can still be visible.
- Opening the thread calls `mark_ride_messages_read` (00516). A double
  check reflects `read_at`, not a reply. The private typing and presence
  channel (00626) indicates participation in that chat, not general
  availability in the app.

## Quick replies and connectivity

`getQuickRepliesForRole` filters presets by role and removes pickup
suggestions once the ride status is known to be past pickup. Tapping a
preset sends it directly. Both apps send their localized labels. The web
chat maps the selected key to Spanish text regardless of display language.

Each platform's `useChat` hook keeps transient failures in a local queue
(AsyncStorage on mobile, localStorage on web) and retries on reconnection.
A pending bubble does not imply server acceptance. A closed chat or invalid
message is a final error and will not be retried indefinitely.

For QA use a synthetic ride. Check each party's pickup suggestions before
and after starting it. Switch the browser to English and compare a preset
with a typed message. Take one client offline, reconnect while active and
check the pending, sent and read states. Repeat with the trip closed before
reconnection and confirm no new message reaches the other party.
