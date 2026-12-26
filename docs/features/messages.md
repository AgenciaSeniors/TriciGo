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

A message is stored on the device (AsyncStorage on mobile, localStorage on
web) before its first request. `createChatQueue` sends it from any screen:
`useChatOutbox` runs in each app's providers and `ChatOutbox` in the web's
layout. It tries when the app opens with a session, when the connection
returns, when the app comes back to the front, and by itself after 5, 15, 30
and then every 60 seconds while something waits. The open chat only watches
the queue: it shows what waits for that ride and account as pending bubbles.
A pending bubble does not imply server acceptance.

A message leaves the device only when the server saved it or can never take
it: an invalid message, or a chat that is over. "Chat closed" alone does not
say the second one, so `chatService.getChatState` asks what the ride is for
this person (`_ride_context_for_caller`, the function the guard itself uses).
Over is a ride that ended or that is no longer theirs. While the ride looks for
a driver again, or the server does not answer, the message waits. The driver
app first sends a heartbeat for a ride that is not his now, because that gives
back a ride released by silence (00686); a heartbeat that failed says nothing.
A stored message that could not be read also waits and is tried again.

What was dropped is said by the open chat; with the chat closed, a notice says
it and leads to the chat.

For QA use a synthetic ride. Check each party's pickup suggestions before
and after starting it. Switch the browser to English and compare a preset
with a typed message. Take one client offline, send a message, leave
the chat and reconnect: it goes out without opening the chat again. Check the
pending, sent and read states. Repeat with the trip closed before
reconnection and confirm no new message reaches the other party.
