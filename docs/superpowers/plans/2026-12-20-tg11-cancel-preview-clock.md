# TG-11 · Driver cancellation preview clock

## Scope

Change only the screen test for a grace period that runs out while the
sheet is visible. The combined run missed the first message and read the
15-minute pause instead. The same file passed alone three times. The
application, server rules, screen harness and suite timeouts stay unchanged.

## Plan

1. Reproduce a slow observer in a disposable copy. Pause for 600 ms of
   wall time after pressing the reason, before checking the first message.
   Keep this pause out of the committed suite.
2. Use the existing fake clock and screen helper. Keep the server hint at
   200 ms. Check one request and the grace message just before the 250 ms
   minimum, then the second request and the pause message at the boundary.
3. Repeat the delayed observation and the regular suite. In disposable
   copies, move the retry one millisecond in either direction and verify
   that both versions fail. Check nearby flows, types, lint and the PR gate.

## Local evidence on 757db753

To simulate a slow test observer in a scratch copy, import
`setTimeout as realWait` from `node:timers` and insert
`await new Promise(resolve => realWait(resolve, 600));` immediately after
the reason press in this case. The original assertion saw the pause and
timed out looking for the grace message. With the fake clock, the same
delay passed. This reproduces a way to miss the message under load. It
does not establish the exact scheduling of the original failure.

With no delay inserted, the sheet, trip cancellation and idle feedback
tests passed (24 cases across three files).
In separate copies, a 249 ms minimum made the first call count two and
a 251 ms minimum left the grace message visible at the second check.
Both failed as expected. The existing cleanup restores real time.
TypeScript, ESLint on the changed test and locale parity passed.
The screen uses synthetic responses. There was no live ride or device run.
