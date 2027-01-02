# Weekly launch pulse and operating reports

The panel routes `/launch-pulse` and `/reports` are available to admin,
super_admin, operator and marketing. The admin article covers both admin
roles. Check `packages/utils/src/adminPanelAccess.ts` and the sidebar
groups in `apps/admin/src/components/layout/panelNav.ts`. Marketing lands
on the pulse. Migration 00621 introduced `admin_launch_pulse`. Migrations
00642 and 00668 extended that read to marketing and operations. The
feature has no rollout flag.

## Weekly figures

`launchPulseService.getPulse` requests 4, 8 or 12 Havana weeks, 8 by
default. The cards compare the latest complete Monday through Sunday
with the preceding week. The weekly CSV marks the current partial week.
For the share without a driver, add cancellations with no offer and
cancellations with offers that nobody accepted. Divide that sum by all
requests created that week. A canceled
request with a recorded acceptance or an assigned driver belongs in a
separate group. Hours with nobody online use measured hours as the
denominator. A missing measurement cannot establish zero availability.

The weekly code count uses signups, while consent uses the opt-in date.
Registered devices reflect current registration. Delivery is unverified.
The current online count comes from the dashboard read for all profiles
with a recent signal. It has a different population from weekly signups.

## Report periods and exports

`panelMetricsService.getReports` reads `panel_rides` by creation time
over 7, 30 or 90 Cuban calendar dates including today, 30 by default.
The interval ends immediately before the next local midnight. Above
5,000 rows the panel asks for fewer days and withholds charts and CSV.
Peak hours average requests across every selected date, including days
without a request at that hour. Revenue uses completed final fares in CUP.
Service and payment breakdowns use completed rides. Current snapshots
load independently and have their own retry controls when available.

With the 00777 marks, charts omit test customers. The CSV keeps all
rows and marks a test customer or driver. Filtering all marked rows can
therefore remove a genuine customer's ride with a test driver. Without
the marks, charts include test customers and the CSV mark is unknown.

## Recheck

Run the admin screen tests `reportsMetrics.screen`, `earningsMetrics.screen`
and `dashboardMetrics.screen` for the report limit, retries, stale period
responses, missing hourly observations and device populations. For a
manual calculation, use ten synthetic requests with two cancellations
without an offer and one unaccepted offer ending in cancellation. The
weekly percentage without a driver should be 30%. A cancellation after
assignment does not increase that percentage.
