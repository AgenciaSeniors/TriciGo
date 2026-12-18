# TG-13 item 6 — Trusted contact preferences and recovery

Exercise the rider's trusted contacts screen with the existing screen harness,
the real client and synthetic HTTP responses. This change is limited to tests
and notes. No notification, live account or external request is needed.

1. Show five contacts, cancel deletion and then confirm it. Check the selected
   row, the number of writes and the return of the add action. Reject a delete
   separately and verify the contact remains visible.
2. Toggle automatic sharing in both directions. Check the target, payload,
   other rows and visible state after a failed write.
3. Simulate a failed list read followed by manual retry. Compare that with
   returning to the screen after a successful background refresh. Record any
   difference as a separate finding, outside the green regression suite.
4. Run against deliberately broken behavior in a disposable copy, then against
   the original client. Run related screen tests, type checks, lint and the PR gate.

The production screen uses a service in the access area. Any fix to that screen
requires separate review. These tests cannot establish server permissions,
message delivery or behavior on a physical device.
