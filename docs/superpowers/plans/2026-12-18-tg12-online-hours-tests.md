# TG-12 — isolate the online-hours checks

The tests for time spent online and the network recovery tests in PR 1539
both change the same imports and append cases at the end of the off-shift
suite. Their native mocks serve different purposes.

1. Check whether the patch for the other test applies without writing it.
   Use master 97b084b7 and the published PR 1539 snapshot 5ad721a3.
2. Give the online-hours tests their own file. Keep the off-shift suite
   identical to master. Run the same three threshold and break tests. Check
   the actual completed-hour count at 9 h 59 and a language change during
   an open session. Use simulated time and a local HTTP fixture.
3. Run the new tests against the original home screen and translations in
   a disposable copy. Check the patch again and run the focused tests,
   driver suite, types, lint and translations on the proposed branch.

No merges, changes to the other branch, runtime changes or real accounts.
A clean patch check alone cannot establish behavior after integration.
