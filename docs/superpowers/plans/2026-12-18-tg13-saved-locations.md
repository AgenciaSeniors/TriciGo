# TG-13 item 3 — Managing saved places on the rider profile

Exercise the real saved places screen, address picker and customer service with
synthetic data in the screen harness. The existing TG-105 tests cover address
cleanup and the delete prompt. These checks follow the user through each write.

1. Enter through the empty Home and Work shortcuts. Require an address, choose a
   synthetic recent place and check the slot, label, coordinates and trimmed notes
   in the profile PATCH. Verify that the original row survives.
2. Edit a second row, cancel and reopen it, then verify that clearing the notes
   preserves its location. Check that a failed write retains the draft for retry.
3. Cancel deletion, confirm it, and check the remaining list, feedback and exact
   target. Reject a deletion separately and retry a failed list read.
4. Prove the tests catch regressions in a disposable copy. Run the unmodified
   rider suite, types, lint, i18n and area classification. Record any existing
   bug separately from passing coverage.

Only the plan and screen tests change. The screen and customer service are in
the access area. These offline checks cannot verify server policies, native map
interaction, persistence on a real account or the appearance on a device.
