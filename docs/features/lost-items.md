# Lost items

The rider app and web show the dedicated form for a completed ride with
a driver, no existing report and `lost_and_found_enabled` on. With the
flag off or driver ID missing, the app opens a support ticket form with
the ride and subject preselected. This path creates a ticket only after
submission. The web hides the report link. Check the flag separately in
each environment.

The form requires a category and a nonblank description. Both clients
pass an empty photo list to `lostItemService.reportLostItem`. The service
reads the latest report by ride ID. An existing report replaces the
action on the ride details screen, even after a return. The rider sees
the status, any return location for a found item and any positive fee in
CUP. The card does not display driver comments or return notes.

The driver opens the report from the trip details card. The app offers
a response while `driver_found` is null. A positive answer enables return
arrangements. Saving those details enables marking the item returned.
Recording the fee here does not initiate a payment.

- Migration 00041 defines `lost_items` and permits only one active report
  per ride. Only `returned` and `closed` release that constraint.
- Migration 00653 derives the reporter and driver from the ride, checks
  the limit of five reports per rider and ride, restricts status changes
  and rejects negative fees. The completed-ride check is a UI condition.

Test with synthetic rides and a stubbed backend. Check the ticket fallback,
a missing category, whitespace-only text and a duplicate submission. Try
both driver answers on separate rides. After arranging a return, reopen
the rider's trip to check the location and fee. Verify the returned status
after handoff. Check notification delivery separately.
