# Ride history

The two rider surfaces call `rideService.getRideHistoryFiltered` with the
customer ID. The driver app uses `driverService.getTripHistoryFiltered` with
the driver profile ID. These are paginated reads of existing rides, with
20 rows per page. History has no dedicated flag. Scheduled rides are loaded
separately on rider surfaces. Web date filters use the boundaries of a Cuban
calendar day.

The driver starts with completed trips. `tripHistoryQueryStatuses` includes
disputed trips in this filter. `isPaidTrip` also requires a completion timestamp
to show earnings. `tripNetEarnings` subtracts the snapshot commission from
the fare and adds the tip, with a rate fallback for legacy trips. Do not use
the trip CSV to reconcile driver earnings. Its two fare columns exclude tips.

All three callers pass the currently loaded rows and Spanish to
`generateHistoryCSV` in `packages/utils/src/historyExport.ts`. The apps open
the native share sheet. The web downloads a UTF-8 file with a byte order mark.
The rider surfaces pass display addresses. Treat these files as private.
The exporter uses whole units (00379) and `rideCharge` for canceled or uncharged
trips, including legacy cancellation fees.

With synthetic records, compare a first-page export with the same export after
loading a second page. Check a disputed paid ride, a cancellation, a tip and an
empty filter result. Open a detail from each list. Check that the selected ride,
status and role-specific amounts match. Never include real exports in a PR.
