# Driver records, unfinished applications and cancellations

The People menu includes `/drivers`, `/incomplete-drivers` and
`/driver-cancellations`. All four roles can open them and
`/drivers/[id]`. The three help audiences share these routes without
a feature flag. Check `packages/utils/src/adminPanelAccess.ts` for
the difference between full detail, driver review and money actions.

## Contract lookup

On the full profile, a failed contract read leaves the panel available
and shows a retry for the contract alone. The unavailable state hides
the generation action. Only a successful empty result establishes that
the record is absent. A response for a previous driver cannot replace the
current result. The read-only marketing view skips the lookup.
See `driverContractRead.screen.test.tsx` for simulated failures and retries.

## Interpreting counts

- `panelReadService.getDriversPage` and `getDriversTotal` query
  `panel_driver_profiles`. Registration uses profile creation, recent
  activity uses the last heartbeat and online status also requires a
  fresh signal. The trip filter counts completed rides. The pending
  approval indicator counts profiles under review.
- `driverOutreachService.getIncompleteSignups` in
  `launch-pulse.service.ts` reads unfinished signups in
  `pending_verification`. Top figures cover all loaded profiles.
  Tab counts incorporate search. A prior contact can appear in either
  document group.
- The cancellation page requests `driverCancellationService.summary`
  for 7, 30 or 90 days and calls `list` with the selected filters and
  a 200-row limit. Choosing a reason or driver narrows the list while
  leaving the period summary intact. A review and lifting an offer
  pause are distinct choices under migration 00726.

## Role checks

Marketing uses `DriverDetailReadOnly` with document metadata. It cannot
open the files, approve applications, log outreach or lift pauses.
Admins and operators use `adminService.getDriverDetail` and
`vehicleReviewService.getDriverVehicles`. Required documents depend
on the vehicle type. First approval and reinstatement after suspension
have different document checks. Operators cannot adjust balances.

For an offline check, use fixtures with one unfinished application,
one under review and one approved driver with no completed rides.
Compare the directory and incomplete list, then narrow the cancellation
table by reason. See `driverDirectory.screen.test.tsx`,
`incompleteDrivers.screen.test.tsx` and `driverCancellations.screen.test.tsx`.
Keep contact links, documents and status actions closed.
