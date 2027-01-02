# Platform earnings in the panel

The [earnings page](../../apps/admin/src/app/earnings/page.tsx) is available
to admins and super admins. Wait for the panel role before starting financial
reads. The page presents CUP amounts from three independent requests.

| Figure | Source | Meaning |
| --- | --- | --- |
| Current balance | `adminService.getPlatformEarnings` | Current balance of the platform revenue account |
| Today's commission | `getDashboardMetricsShared().commission_today` | Same completed-ride commission as Home (00737) |
| Commission since the displayed date | `getPlatformEarnings().earnings_this_week` | From midnight seven Havana dates ago through today, spanning eight calendar dates |
| Commission this month | `getPlatformEarnings().earnings_this_month` | From the start of the Havana calendar month |
| Top drivers | `adminService.getTopDrivers(10)` | Up to ten currently approved drivers by lifetime gross fares on completed rides |

Migration 00479 uses Havana day boundaries and final pricing snapshots from
completed rides for commissions. The displayed rate is a configuration value.
Multiplying it by the lifetime ranking cannot reconstruct those commissions.
Migration 00352 orders the ranking by summed final fares in CUP and then by
completed rides. The ranking has no date filter.

A failed ranking can coexist with valid commission cards. A missing daily
commission remains unavailable. Retry refreshes the view and late responses
from a previous role, day or refresh are ignored. See the
[screen checks](../../apps/admin/src/screens/__tests__/earningsMetrics.screen.test.tsx).
