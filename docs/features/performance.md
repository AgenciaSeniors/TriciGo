# Driver performance and penalties

The Profile screen links to `/profile/performance`. The summary comes from
`driverService.getDriverStats` for a driver profile ID, refreshed on focus
and foreground. Acceptance uses the profile rate. Completion and cancellation
use completed trips (including disputed trips) and cancellations attributed
to the driver. The latter exclude exempt reasons such as a passenger
no-show (00486). Average response uses up to 50 accepted offers with a
response time and skips timings that cannot be measured reliably.

## Separate data sets

- `useDriverPerformanceTrend` requests 30 daily rows from
  `get_driver_performance_trend` (00260, 00701, 00729). The screen divides
  accepted by accepted plus canceled for one chart, and canceled by
  completed plus canceled for the other. An empty denominator plots zero.
  These daily ratios can differ from the summary. The hook loads by driver
  and window, independently of the summary refresh. A failed trend request
  leaves charts unavailable.
- The Earnings tab shows `PerformanceMetricsSection` only with period data
  and a stats result. The cancellation card opens `/profile/penalties`.
  `getCancellationPenalties` filters `cancellation_penalties` by **user**
  ID. The page sums the latest 50 rows, newest first, independently of the
  earnings range. A rate or warning alone does not establish a charge.

Check a late rider cancellation and an exempt driver cancellation separately
from a counted one. Test missing stats, a missing chart and an empty penalty
list. Changing earnings period must not be interpreted as filtering penalties.
