# TG-471: a chat message written without a connection goes out from any screen

Follows TG-461 (#2056): one entry per message and a key that keeps a retry from
repeating it.

## What was wrong

The open chat owned the queue. Seen on the emulator:

1. Back on the map with the connection up, the message waited until the chat
   was opened again. With the answer lost and the network unchanged, it waited
   even with the chat open.
2. Opening the chat again did not show it.
3. It was stored only after the first request failed, up to 30 s later. Closing
   the app in between lost it.

## What changes

- `createChatQueue` gets `send` (stores, then sends), `watch` (what the open
  chat of one ride and account hears), `isWatched` and `start` (keeps going).
- `start` sends at once and then after 5, 15, 30 and every 60 seconds while the
  account has something waiting. A connection notice or a new message starts the
  short delays again. Nothing waiting: no timer. It also runs when the phone
  says it is offline, because that answer can be old or wrong.
- `useChatOutbox` (providers of both apps) and `ChatOutbox` (web layout) call
  it, plus a send when the connection returns and when the app or tab comes back
  to the front.
- `useChat` only watches: bubbles for what waits, the saved row in their place,
  and the server's reason when it is rejected.
- Rejected with the chat closed: a notice that does not hide by itself and
  leads to the chat. It goes away when the account changes, because it quotes
  that account's message.
- Rider chat without a connection: one notice, the app's own above every screen.
  The red strip of the chat repeated it, stuck to the first bubble. A message
  sent offline still says that it waits.
- Driver chat at 360 wide: no microphone, quick replies 44 high in a row that
  measures its content, header and write bar from side to side.

## After the access review

- A message that was saved but could not be read back keeps its bubble until the
  row comes; it disappeared.
- Driver: after 12 minutes without data the server releases the ride, its chat
  answers "closed", and the next heartbeat gives the ride back (00686). The app
  sends that heartbeat before dropping the message (see the next section).
- While the account changes, the next one's messages wait for its own start,
  and a notice never quotes another account's message.
- A listing that failed is not an empty queue: the timer stays.
- Messages of two rides refused together are both counted in the notice.
- A message saved while an older copy of the thread was loading stays on screen.

## After the first cross-review

Three ways to lose or hold a message, one rule: it goes only when the server
saved it or the chat is known to be over. Not knowing is waiting.

- "Chat closed" no longer drops anything by itself. The queue asks the server
  what the ride is for this person: ended, going on, looking for a driver
  again, or not theirs. Only the first and the last drop the message; an
  unanswered question keeps it. ("Not theirs" needs more since the third round.)
- The driver's ride given back by a heartbeat needs nothing loaded on the phone:
  the driver is read from the server, so it works while the app is opening. A
  heartbeat that did not reach the server keeps the message, and so does a read
  of the driver that failed or came back empty (sent without a session, it does).
- The same for the rider and the web: a ride released or cancelled by its
  driver looks for another one, and the message goes out when the chat opens.
- An entry, or the old list, that could not be read keeps the timer.
- With the old list half moved, a message already sent or refused is not written
  again from it: its notice came back on every try.

## Before the second cross-review: four reviewers, one of them only to break it

- **A message that arrived was reported as not sent.** The server saved it, the
  answer was lost, and the ride ended before the retry: the guard answers "chat
  closed" before the key can say "already saved". Now the message is read back
  first. That works for the rider, who keeps reading the chat. A driver cannot
  read it once the ride ends (00295), so the driver's notice says "Puede que no
  se haya enviado". Saying it for sure needs a change in the server's guard.
- **Two messages could arrive in the opposite order** when only the first request
  failed. The ones behind it, of the same ride, now wait for it.
- **One call that never answered stopped the queue** until the app restarted. The
  storage and the session have 10 s, and a request 45 s.
- **A refusal the database will always repeat** (22, 23) was tried every minute
  without a word. It is now final, as a message that is too long.
- **Deleting the account left its messages on the device.** What an app keeps for
  later goes away in one place, `onAccountDeleted`, whatever screen asked: the
  chat of the three surfaces and the driver's trip points. It also works when the
  sign-out fails, or when the answer was lost and GoTrue says the account is gone.

## After Codex's third round (chat-queue-everywhere-v3)

- **B1, order after a failed read.** An entry that could not be read holds the
  whole ride: its key says the ride, not when it was written. With the list
  itself failing, everything waits. A message still inside the old list holds the
  ones written after it. The other rides go out.
  For five minutes: with storage that never works again, a message out of order is
  better than no chat. What this run wrote or read before needs no reading.
- **B2, "not theirs" is never counted.** Heartbeats say yes also when the ride
  did not come back, so no number of them is a proof. The server says it:
  `get_left_ride_state` (00858) answers `taken` or `over`, the only two that drop
  the message. While the ride looks for a driver, or the release can still be
  undone, it answers `waiting`. Without the migration, or without an answer, the
  message waits. If the server knows nothing of this person in that ride, it is
  given up after a day.
- **B3, trip points after a sign-out.** The session of a deleted account can end
  before the answer arrives, and that empties the profile. The buffer remembers
  the driver id of each account it has seen since the app opened.
- **R1, two tabs.** When an entry goes away without this tab doing it, the open
  chat asks the server whether the message was saved, and changes its bubble. The
  browser tells the other tabs (`storage`); a tab that was frozen finds out on its
  next try.

## Limits

- One request at a time, oldest first. A new one waits for the request that is
  on its way (30 s at most each).

- Without a sign of life the app cannot send: Android stops its timers in the
  background. It goes out on coming back.
- The web chat still has two notices without a connection, the site's red one and
  the chat's amber one. The site's notice is shared by every page.

## Also here, seen on the emulator

- **First tap with the keyboard open.** Six scroll views under or next to a field took
  it: the package category, the dispute photos, popular and partner places, the
  fleet request form and the options of the driver's signup. A guard
  (`firstTapGuard.test.ts`) reads the next one. Referrals (both apps) is missing:
  that screen is being changed in its own branch.
- **The driver's trip detail that does not load** says so, with a retry, on the
  cream page with the shared header. "Viaje no encontrado" is only for a trip the
  server does not have.
- **My trips, one notice for both failures.** The next page that did not load drew an
  orange cloud with a filled button; now it is the shared `ErrorState` of the first
  page, in both apps (it came in with #2032, merged here).

## Checked

Tests per point and surface, each failing without its change, and both flows in
Chromium with the real driver app and the real site (`docs/qa/tg471`).
