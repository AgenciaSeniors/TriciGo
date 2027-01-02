# Driver earnings

The driver Earnings tab opens on today. In `apps/driver/src/hooks/useEarningsData.ts`,
`getDateRange` uses the device calendar, Monday for the start of the week
and the first day for the month. All three ranges end at the end of today.
The screen refreshes on focus, on foreground and on manual refresh. An
unsuccessful critical load shows a toast. An old figure can remain visible.

## What the number includes

`driverService.getTripHistoryByDateRange` takes a driver profile ID. It
reads at most the latest 200 completed or disputed rides by completion
time. It picks the final commission from `ride_pricing_snapshots` (00001).
`periodEarningsStats` subtracts that commission from the fare and adds the
tip. A missing final fare falls back to the estimate. A missing commission
falls back to the rounded per-trip amount using the commission rate.
A recorded zero commission stays zero. Average fare excludes tips.

Only today shows the daily goal. The comparison uses net earnings in both
periods and is hidden when the previous value is zero or unavailable.
Wallet movements use a separate account query and pagination. The header
is a summary of the trips returned, even when the selected period contains
more than 200 trips. It cannot reconcile the wallet or establish a payout.

For a local check, compare a tipped trip with a commission-free trip and
a disputed trip. Change period, test an empty result and a failed refresh,
and check the limit with 201 synthetic rows.
