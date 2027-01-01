# One-off scheduled rides (TG-90)

The rider requests a pickup time. A booking does not guarantee a driver.
The rules below distinguish the integrated flow from the forecast change
under review. Deployment and feature flags must be checked separately.

## Booking

1. **Advance notice.** Offer slots from 30 minutes to seven days ahead using
   the server clock. This is a rolling window, independent of driver supply.
   The picker rounds the lower bound up to a whole minute. The app allows a
   minute for confirmation. The database allows two minutes of clock and
   confirmation slack at the boundaries (00739). Keep the advertised limits.
2. **Cuban time.** Both the mobile picker and the web field represent the
   pickup's local time in Cuba. Send an absolute instant. Use
   `scheduleFromField`, `scheduleFromPicker` and their inverse helpers in
   [scheduleRide.ts](../../packages/utils/src/scheduleRide.ts). They follow
   [cubaTimeZone](../../packages/utils/src/date.ts) and the server's
   `cuba_tz`. A direct lookup of `America/Havana` on older time zone data
   can be an hour behind during the 2026–27 summer time extension.
   For example, 00:15 on 1 January 2027 in Cuba is 04:15 UTC, even when
   the phone still shows 31 December.
3. **Eligibility and limits.** The passenger app's `ScheduleRideRow` and
   the website's `ScheduleRideField` on `/book` require
   `scheduled_rides_enabled`. A missing or unreadable switch hides the
   option. Recurring rides use a separate switch. The pending limit is
   five per rider (00655). A scheduled delivery keeps its package details
   on retry through `create_ride_with_delivery`. Moto Deportiva is excluded.
   Company payment follows its own eligibility and reservation rules.
4. **Finding and changing a request.** The website goes to `/rides` and
   the app to the rider's trips. Before confirmation, changing the time
   invalidates the old quotes and discount, including late coupon results.
   For a confirmed request, check its state before canceling and booking
   again. The list uses `rideService.getScheduledRides` with no device clock
   cutoff. If a response is lost, refresh before trying another request.
   A missing card alone cannot establish whether a booking succeeded.

## From request to pickup

For a 10:00 pickup at the default settings, support can intervene from
07:40 and automatic search is due at 09:40. A driver arriving at 09:55
starts the waiting clock at 10:00. A driver arriving at 10:08 starts it
at 10:08. All four times are on Cuba's clock.

5. **Automatic search.** While a scheduled ride is `searching` with
   `scheduled_notified = false`, it is pending. Connecting a driver or
   retrying an expired offer cannot open it. The minute job
   `activate_scheduled_rides` opens search at the configured lead
   (20 minutes by default after 00740) and records `search_started_at`.
   An existing active ride can delay opening. Use the recorded start
   for elapsed search time.
6. **Driver availability.** There is no advance reservation list for
   drivers in this flow. An accepted assignment occupies the driver's
   active slot. The offer displays the agreed time. Early arrival cannot
   advance the waiting charge or verified no-show clock (00740).
7. **Support.** The panel warns before an early offer or assignment.
   `scheduled_support_early_min` defaults to 120 minutes *before search
   opens*, in addition to the search lead. Zero disables that early
   exception. A manual assignment is live even if automatic search has
   not opened. An unassigned future request alone is not an overdue search.
8. **No driver.** Once pickup is due and the search has run for at
   least five minutes, the rider can receive a still-searching notice.
   The abandonment timeout normally runs to ten minutes after pickup.
   An abandoned search has a separate cancellation notice. This flow
   does not automatically raise the rider's offer.
9. **Notifications.** The server records one inbox item per ride and
   notice kind. Push retries must not duplicate it (00739). Keep ordinary
   assignment updates separate. The two scheduled notices above do not
   constitute a one-hour or fifteen-minute reminder service.
10. **Cancellation.** The pending card uses `cancel_scheduled_ride`, which
    checks the ride under lock. If a driver accepted first, follow the
    live ride and show the applicable consequences. A driver canceling
    before pickup can return the ride to dispatch under 00753 and the
    scheduled search gate. Never treat that as a new passenger request.

## Price and payment

11. **TriciCoin.** Scheduling a personal ride adds no separate wallet
    hold. The normal completion path settles the trip. An ordinary
    non-split TriciCoin ride with insufficient funds at completion
    uses the available balance and cash for the rest (00636).
    A company reservation is different. If the company stops paying
    before assignment, 00855 cancels the request and frees the funds
    without converting it to a personal charge.
12. **Estimate.** On master the time band is the one at pickup.
    The forecast and single recalculation below are the December 26
    product decisions in [TG-90](https://edua56621636.atlassian.net/browse/TG-90?focusedCommentId=15263).
    Their implementation is [#2178](https://github.com/AgenciaSeniors/TriciGo/pull/2178),
    followed by pickup-area weather in [#2179](https://github.com/AgenciaSeniors/TriciGo/pull/2179).

| Forecast at pickup | Estimate shown before confirmation |
| --- | --- |
| Below 30% rain probability | No forecast rain surcharge |
| At least 30% and below 50% | No surcharge, show the possible rainy price when available |
| At least 50% | Include the applicable rain surcharge |
| Missing or stale, including days six and seven without coverage | Allow booking without a forecast surcharge and explain the missing forecast |

Recalculate once when search opens or support intervenes early. Keep
the booked estimate on recalculation failure. Notify the rider for a
change of at least 10% in either direction at the default threshold.
For a qualifying increase, continue searching immediately and let the
rider cancel without penalty until pickup starts. The server verifies
the right. A decrease alone does not grant this exception.

## Delivery and acceptance evidence

| Work | Delivery | Check |
| --- | --- | --- |
| Dispatch, support and notices | [#1434](https://github.com/AgenciaSeniors/TriciGo/pull/1434), migrations 00739 and 00740 | [Search, notices and cancellation](../../supabase/tests/00739/tests.sql), [waiting](../../supabase/tests/00740/tests.sql) |
| Passenger app and calendar | [TG-86](https://edua56621636.atlassian.net/browse/TG-86), [#1840](https://github.com/AgenciaSeniors/TriciGo/pull/1840), [#1855](https://github.com/AgenciaSeniors/TriciGo/pull/1855), [#2131](https://github.com/AgenciaSeniors/TriciGo/pull/2131) | [Picker](../../packages/utils/src/__tests__/scheduleRide.test.ts), [watcher](../../apps/client/src/hooks/__tests__/rideWatcherScheduled.test.ts) |
| Website and help | [TG-132](https://edua56621636.atlassian.net/browse/TG-132), [TG-338](https://edua56621636.atlassian.net/browse/TG-338) | [Booking](../../apps/web/src/screens/__tests__/scheduleRide.screen.test.tsx), [pending and live](../../packages/api/src/services/__tests__/scheduledRides.test.ts) |
| Driver and support | [#1434](https://github.com/AgenciaSeniors/TriciGo/pull/1434) | [Offer](../../apps/driver/src/screens/__tests__/offerCardScheduled.screen.test.tsx), [support](../../apps/admin/src/screens/__tests__/supportActions.screen.test.tsx) |
| Forecast, reprice and cancellation exception | #2178, migrations 00867 and 00868, then #2179 with 00870 | Check an expired forecast, both probability boundaries, a price rise and fall at the threshold, and a second attempt to recalculate |

Run the booking clock check from the repository root with dependencies installed.

```bash
(cd packages/utils && node ../../node_modules/vitest/vitest.mjs run scheduleRide.test.ts date.test.ts)
(cd packages/api && node ../../node_modules/vitest/vitest.mjs run scheduledRides.test.ts)
```

On a device, repeat the midnight example with the phone abroad. Refresh
the pending list as search opens and race an acceptance with cancellation
using test rides. Separately verify the [device clock rollback case](../superpowers/plans/2026-12-28-tg90-quote-cache-clock.md)
before relying on cached weather. The service fix is tracked in [TG-503](https://edua56621636.atlassian.net/browse/TG-503).
