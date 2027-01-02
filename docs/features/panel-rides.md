# Ride lookup and assistance boundaries

The operations menu opens `/rides`. All four roles can open the list
and `/rides/[id]`. Marketing gets `RideDetailReadOnly` from
`panelReadService.getRideDetail`. It cannot use the conversation,
cancel a ride or open `/rides/[id]/assist`. The route exception is
explicit in `packages/utils/src/adminPanelAccess.ts`. No feature flag
controls the registered topic.

## Finding the record

The list uses `panelReadService.getRidesPage` and `getRidesTotal`.
In `packages/api/src/services/_search.ts`, a hash followed by eight
hexadecimal characters targets the ride code. A bare prefix can also
match other fields. Date filters use the Havana creation date. Search
can fall back to addresses and codes when the extended view is missing.
Excluding test accounts needs the test markers on the view being read.
The full list includes test records.

Admins and operators use `adminService.getRideDetail`. Operators see
delivery validation status through `ops_delivery_details` without the
delivery code. They cannot issue refunds. The shared `rideCharge`
helper in `packages/utils/src/farePresentation.ts` distinguishes a
cancellation fee, no charge, an estimate and a recorded charge.
The marketing summary can show a dash for an unavailable final fare,
including on a cancellation with a fee.

## A lookup can affect handover

The list and full detail use `canAssistRide` for search and five
assigned ride states. Operators have `rides.act`. An old list comment
describes read-only access, but the capability and assist page allow
actions subject to ownership. Opening the assist page calls
`rideAssistService.openAssist`. For the assigned owner, recording that
opening stops automatic handover under migration 00683. Use the detail
page alone for an inquiry.

Recheck search and state labels with synthetic records in
`panelLists.screen.test.tsx`, `rideCharge.screen.test.tsx` and
`rideRecordEvidence.screen.test.tsx`. Compare one cancellation with a
fee against one without. Verify the assist route with
`canOpenPanelPath` locally without opening the live page.
