# Ride history

The two rider surfaces call `rideService.getRideHistoryFiltered` with the
customer ID. The driver app uses `driverService.getTripHistoryFiltered` with
the driver profile ID. These are paginated reads of existing rides, with
20 rows per page. History has no dedicated flag. Scheduled rides are loaded
separately on rider surfaces. Web date filters use the boundaries of a Cuban
calendar day.

The rider delivery filter includes cargo rides and the legacy `mensajeria`
service. The `bicicleta_envio` filter selects that service directly. Unlike
other rider vehicle filters it keeps cargo rides, since bicycles only carry
deliveries (00780, TG-286). The driver service filter matches the vehicle
slug directly.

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

A Spanish history export has eleven fields. Read `Fecha` as a single quoted
CSV field when it contains a comma. Columns eight and nine are `Tarifa CUP`
and `Tarifa TriciCoin` (formerly `Tarifa TRC`, TG-120). Both belong to one
ride. Read the payment method from its own column. A missing TriciCoin
amount can appear as zero, so do not add the fare columns or infer the
payment method from them.

The driver screen ties the accepted rows to the driver and filters.
Changing either hides the export action until the current list has
matching rows. An error or empty result also hides it. A refresh of
the same selection can retain the previous rows. Wait for the refresh
or the next page before exporting to include newly loaded trips.
See `driverFilteredExport.screen.test.tsx` for filter changes, late
responses, account changes and retries.

With synthetic records, compare a first-page export with the same export after
loading a second page. Check a disputed paid ride, a cancellation, a tip and an
empty filter result. Open a detail from each list. Check that the selected ride,
status and role-specific amounts match. Never include real exports in a PR.

The detail of a ride (`apps/client/app/ride/[id].tsx` and
`apps/driver/app/trip/[id].tsx`) tells a failed read from a ride that does not
exist. "Ride not found" is only for an answer without that ride, or for an id
that is not one: `rideService.getRideWithDriver` returns null there, and throws
`AuthError` without a session, when the server shows no ride to anybody. A read
that failed shows `errors.ride_load_failed` with a retry until everything is
read, and it is asked again on returning to the screen and when the connection
comes back.
