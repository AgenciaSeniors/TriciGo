# Account levels

## What counts

Migrations 00370 and 00371 define five levels and trigger a recalculation
when a ride becomes completed. Migration 00411 lets the trusted update
persist through the field protection trigger. The server recounts rides
as a customer and as a driver on the same account. The automatic update
sets `users.total_rides` to the sum and keeps the higher of the current
and calculated `users.level`. Spending, earnings and stars play no part.

| Level | Platform configuration | Fallback completed rides |
| --- | --- | ---: |
| Bronze | Starting level | 0 |
| Silver | `tier_plata_min_trips` | 5 |
| Gold | `tier_oro_min_trips` | 20 |
| Platinum | `tier_platino_min_trips` | 50 |
| Diamond | `tier_diamante_min_trips` | 100 |

These are configurable fallbacks. The apps display the account level
from the user store. Web profile reads it from the users table because
auth metadata can be stale. The driver profile trip statistic uses a
driver-only counter, so it can differ from the account count.

## Panel

All four roles can open a user detail under `/users`. The `detail.full`
capability gives admins, super admins and operators the statistics view
with the account level and combined trip count. Marketing sees
`UserDetailReadOnly` (00663). Its profile shows the same level, but
its completed ride count is for this customer as a passenger only.
A failed count read is unavailable. Treat it separately from zero.

Only a super admin can confirm a level change. For admins and operators
the selector is disabled. Marketing has no selector at all.
The page restores the previous selection after failure. Migration 00629
checks the role and audits both values in `admin_set_user_level`.
A later completed ride can promote an account again.

Admins and super admins can inspect thresholds on the platform
configuration page. Only super admins can save them. This is separate
from changing one account. No feature flag gates levels.

For local checks, vary both ride roles, cross a configured threshold and
keep a manually elevated level. Compare the account badge with the
driver-only trip count. Use a mock for failed saves and verify the
disabled controls for operators and regular admins. Check that marketing
has no level selector.
