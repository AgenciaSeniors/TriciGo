# TG-12 · Driver lost-item detail reads

## Scope

Section 9, driver app only. Open the trip's lost-item detail using the same ride
ID supplied by trip history. The real screen calls lostItemService. Its file
maps to access and dispatch. Review those checklists along with the general
one before exercising a simulated GET. No product change or approval is
implied. Exclude admin photo handling (TG-201), customer reports and the
implementation of response, return or payment operations.

## Plan

1. Exercise the real screen and service against synthetic HTTP. Check the
   ride filter, newest-first ordering and one-row limit. Check a successful
   empty response, pending response and report, found, not found, arranged
   and terminal states. Assert which actions are present without pressing
   any of them. Check the amount and location only as displayed values.
2. In a disposable copy, break the read contract and state rendering and
   demonstrate that each new assertion catches the regression. Restore the
   baseline in a separate run. Probe a failed read separately so a false
   empty state is never codified as expected behavior.
3. Run the driver suite, type checks, lint, translation checks and PR gate.
   Document failures and hand off sensitive fixes for separate plan review.
   Verify network loss and recovery on Android and iOS in an authorized
   test environment later. A simulated screen is not a device round.
