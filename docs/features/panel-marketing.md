# Reading the conversion funnel and code performance

The growth menu in `apps/admin/src/components/layout/panelNav.ts` links
to `/funnel` and `/code-performance`. Both routes allow admin, super admin
and marketing in `packages/utils/src/adminPanelAccess.ts`. Operators have
neither route. The registered help audiences are admin and marketing.
Neither page needs a feature flag.

## Two time windows for the same ride

The funnel calls `panelMetricsService.getFunnel` on `panel_rides` with
an inclusive start and exclusive end. The 7, 30 and 90 day windows
include today in Cuba. The last full week runs Monday through Sunday.
Requests, positive fare estimates, dispatch rounds above zero and
completed requests use creation time. Both stage rates divide by all
requests created in the window. Acceptances and their outcomes use
the recorded acceptance time. The completion rate in the table divides
by recorded acceptances. It cannot reconstruct earlier assignments.

Check with a synthetic ride requested late Sunday, accepted Monday and
completed Monday. With the previous week ending Sunday, expect a created
completion there and an accepted completion the following week. The
absence of a denominator leaves the rate unavailable. A missing test
account marker also leaves the funnel unavailable. Other count failures
offer a retry. See `apps/admin/src/screens/__tests__/panelMetrics.screen.test.tsx`.

## Code totals

The code page has no funnel period. In `marketing-stats.service.ts`,
promotions group rides by promotion and referrals group invitations by
referrer. The two tabs load independently. If any page fails, the affected
tab clears its rows, hides the tab count and shows dashes on the cards.
Retry starts that query from the first page. The empty state appears only
after a successful read with no rows.

To verify this locally, run the admin screen test
`codePerformanceReads.screen.test.tsx`. Return 1,000 rides, then fail the
next page. Check for a retry action and no partial total. Switch to a
successful referral tab and verify that all 1,001 invitations count.

The source code tab uses
`acquisitionCodeService.getStats`. The first ride figure adds passengers
and drivers, and the split shows under it. The CSV has them in separate
columns. A driver who also rode as a passenger counts in both. The tab has
its own error and empty states. To check a conversion ratio locally, use
a synthetic row with 20 signups and 5 passenger first rides. The result
is 25% regardless of the funnel date selection.

These figures describe past activity. They do not establish whether a
discount will still apply at delivery. Follow the precaution in
`2026-12-18-TG-142-passenger-campaign-audiences.md`, part C. Leave
promotional codes out of campaigns. No changes to codes or discounts
are needed for either check.
