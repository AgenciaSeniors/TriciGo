# Reading service prices and the exchange rate

Admins and super admins can read the three settings pages. Marketing
and operators have no access to these routes. No feature flag applies.
The service type and pricing rule pages use `useIsSuperAdmin` to gate
editing. On the exchange rate page only a super admin sees the manual
rate, and `upsert_exchange_rate` refuses it from anybody else (00866).
Reading the current rate requires no changes.

## Catalog and rules

`/settings/service-types` calls `adminService.getServiceTypeConfigs`.
It edits one service at a time in a window that sends only the fields
the person changed: a stored name with a space at its end is not a
change. A price must be a whole number from 0: an empty field is
refused, never saved as 0. An answer without the saved row is an error:
RLS filters the update of somebody without permission to 0 rows.
Turning a service off asks first. It stops new requests only: the apps
do not quote it and `trg_rides_service_type_active` (00816) refuses the
insert. A ride already requested is accepted, assigned, repriced and
charged whatever `is_active` says.
Bicycle delivery follows motorcycle prices.

`/settings/pricing` reads the whole table once, with
`adminService.getPricingRules`. The list, the matrix and the editor use
that same answer. The service filter and the pages are applied in the
browser, so changing them reads nothing.
The list also displays zone, time window, applicable days and activation.
Derived rows show the motorcycle link instead of edit actions.
If a later read fails, the last rules read stay on screen under the
error. A rule that follows one changed since then says that it could not
be read, instead of its old price: the server wrote a new one.

The matrix does not follow the service filter. It shows the first active
rule with a matching base and per-kilometre rate for each of three
services and four start times (06:00, 12:00, 18:00 and 00:00). A rule
that is turned off leaves a dash. It does not check the weekday or the
end time, and a rule with another start time is not in it. Use the
detailed rows to check settings. The matrix cannot establish a trip's
final fare.

## Rate freshness

`/settings/exchange-rate` requests the current exchange rate and up to
30 historical rows through `adminService` and `exchangeRateService`.
The current row uses `is_current`. History is ordered by creation time,
newest first. The page waits for both responses before displaying either.
If one request fails, the page says so with a retry button and keeps the
last rates it read. "There is no rate" is only said when the table
answered without a row.

The rate is CUP per USD. The panel displays the fetch time in Cuba and
checks the age against 24 hours before rounding the displayed hours.
A reading exactly 24 hours old still passes. One minute later it is
stale even if the rounded label still says 24h. This is a display check.
Use a synthetic timestamp to test it without setting a manual rate.
