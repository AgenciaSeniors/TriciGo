# Reading service prices and the exchange rate

Admins and super admins can read the three settings pages. Marketing
and operators have no access to these routes. No feature flag applies.
The service type and pricing rule pages use `useIsSuperAdmin` to gate
editing. The exchange rate page has a separate confirmation flow.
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
Bicycle delivery follows motorcycle prices. In `/settings/pricing`,
`getPricingRulesPage` and `getPricingRulesTotal` apply the service filter.
The table also displays zone, time window, applicable days and activation.
Derived rows show the motorcycle link instead of edit actions.

The matrix uses the unfiltered page. When a service is selected it
requests that page separately with `getPricingRules`. It shows the first
matching base and per-kilometre rate for each of three services and four
start times (06:00, 12:00, 18:00 and 00:00). It does not check the zone,
weekday, end time or activation flag. Two synthetic rules with the same
service and start but different zones can share one cell. A rule outside
this page or without a matching start may leave a dash. Use the detailed
rows to check settings. The matrix cannot establish a trip's final fare.

## Rate freshness

`/settings/exchange-rate` requests the current exchange rate and up to
30 historical rows through `adminService` and `exchangeRateService`.
The current row uses `is_current`. History is ordered by creation time,
newest first. The page waits for both responses before displaying either.
If one request fails, reload before interpreting an empty view.

The rate is CUP per USD. The panel displays the fetch time in Cuba and
checks the age against 24 hours before rounding the displayed hours.
A reading exactly 24 hours old still passes. One minute later it is
stale even if the rounded label still says 24h. This is a display check.
Use a synthetic timestamp to test it without setting a manual rate.
