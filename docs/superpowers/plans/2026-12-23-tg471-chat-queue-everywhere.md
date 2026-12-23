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
- Driver chat at 360 wide: no microphone, quick replies 44 high in a row that
  measures its content, header and write bar from side to side.

## Limits

- Without a sign of life the app cannot send: Android stops its timers in the
  background. It goes out on coming back.
- Two web tabs: the bubble in the tab that did not send it changes when the row
  arrives by realtime or by the poll. If it is rejected, the tab that sent it
  says so.

## Checked

Tests per point and surface, each failing without its change, and both flows in
Chromium with the real driver app and the real site (`docs/qa/tg471`).
