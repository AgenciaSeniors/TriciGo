# TG-194 — let the rate confirmation finish in the panel test

The panel job for #1560 reported 729 passing cases and still failed. A
timeout in the manual rate confirmation fired after jsdom had closed.
The page and its test are unchanged from master. The test already uses
a fake backend. This work changes only how that test observes the UI.

1. In the existing exchange rate scenario, fake timeouts just before
   confirming. Reproduce the pending timeout at the old end of the test.
2. Keep the original dialog, payload and no-early-write checks. Observe
   the success message until its three seconds expire using the shared
   screen helper. Require no pending timeouts and restore the clock even
   on failure. Do not disable Vitest's unhandled error reporting.
3. Check both sides of the deadline, run the full admin suite and record
   what happens if the user leaves early or saves twice. Runtime cleanup
   is a separate settings change requiring independent review.

## Local evidence on 2026-12-18

The old stopping point had one pending timer instead of zero. The test now
checks the message immediately, at 2999 ms and at 3000 ms. The related
screen files passed 14/14. The full panel suite passed 723/723 across 47
files. No real account, rate change or production request was involved.

### Runtime cases that remain open

Two separate probes against master 97b084b7 used the same mocked screen
and only faked setTimeout and clearTimeout just before confirmation.

- Keep the screen handle returned by open. Unmount it immediately after
  the simulated save and check vi.getTimerCount(). One timer remains
  instead of zero. Its delay is 3000 ms.
- Save 660 at 0 ms. Use advance(2000), type 670 and confirm again. Check
  the two mock writes. After advance(999) there are two pending timers
  and the second success message is visible. After advance(1) it is gone,
  although the second save was only a second ago. One timer remains.

A settings fix should cover both outcomes and give the latest success
message its full three seconds. This test change does not address either
runtime case. The single-save test lets the real callback run under the
simulated clock before the test ends.
