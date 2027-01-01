# TG-446 · Business shipment details

This is the local input step of [S10](../specs/2026-12-23-tg5-plan-review.md#slices).
S7 shipped in #2151. The recipient page and SMS in #2146 cover part of
the wider journey. Neither makes the shop's history available.

## Scope and order

1. Exercise the form with synthetic stores, places and recipients. Start with
   a failing screen test for a switch from A to B and back, including late places.
2. Build a standalone component with the migrated web fields, groups and buttons
   in Spanish, English and Portuguese. Take the selected business and a snapshot
   of places tagged by the caller. A missing or mismatched list cannot be used.
   Reset all local state when the operator, business or selected place disappears.
3. Normalize the draft with the shared delivery helpers. Match the stricter
   booking rules in migration 00848 for Cuban mobiles, text and measurements.
   Pass a valid draft to the next local step. Never persist it or send a request.
4. Run screen tests, type checks, translation checks and responsive browser
   checks. Verify that changing a business clears errors and personal details.
   Removal must never silently substitute another pickup.

This slice has no route, services, network or side effects. It leaves the pilot
off and does not change the separate work on /book or the corporate profile.

## Integration still pending independent review

Follow [the business plan](2026-12-21-tg5-business-deliveries.md) and
[recipient safeguards](2026-12-26-tg446-business-recipient.md). Keep the
following separate from the presentation change.

- S9 requires current membership checks, reassignment after staff removal,
  pre-pickup cancellation, revocation and bounded search after closing the tab.
  Verify former staff cannot read or act on the shipment through any existing path.
- S10 needs an authorized parent that owns a fresh context per switch, clears
  route, price, draft and history, and discards stale replies even after A → B → A.
  Resolve a destination point, show a server quote for the selected shop and
  pickup, require confirmation and recover a lost response with the same key.
  Test double taps, timeouts, reconnect and recovery before settlement.
- S12 depends on S9. Prove status, date, branch and employee filters, repeat
  with a new quote, and spreadsheet-safe CSV using the same authorized results.
- Verify the limited recipient link, revocation and code separation with
  synthetic deliveries on mobile and desktop. Test role removal mid-flow.
  Keep rollout separate from these tests.
