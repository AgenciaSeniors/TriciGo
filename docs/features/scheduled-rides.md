# One-off scheduled rides

## Choosing the pickup time

The rider home in the 2.0.0 app uses `ScheduleRideRow`. The website
uses `ScheduleRideField` on `/book`. Both require `scheduled_rides_enabled`.
Recurring trips have their own switch. The selected wall time is in
`America/Havana`, independent of the device time zone. The request sends
an absolute timestamp. Validate against the server clock, from 30 minutes
to 7 days ahead. After changing the time, review the updated request.

## Pending and live rides

The site sends a scheduled booking to `/rides`. The website and the rider
history tab load pending rides through `rideService.getScheduledRides`.
It selects the customer's scheduled rows in `searching` with
`scheduled_notified = false`, ordered by pickup. The query has no local
clock cutoff. A missing card alone does not prove that the request failed.

The server opens the search 20 minutes before pickup (00739 and 00740).
An early arrival cannot start the waiting or no-show clock before pickup.
The detail screens use their respective `ScheduledRideCard`. The free
cancellation action calls `cancel_scheduled_ride` when available. A driver
may accept before that call completes. On refusal, open the live ride.
If cancellation is unavailable, follow the support instructions.

## The price after booking

With `scheduled_weather_reprice_enabled` on, the job `review_scheduled_prices`
(00832) compares the price of a waiting ride with the forecast of its hour a
day before and three hours before. A better forecast lowers the price and
tells the rider. A worse one writes a question that the detail of the ride
shows (`ScheduledPriceNotice`), and the price goes up only with a yes. A ride
paid by a company or split is never asked. The quote says whether its price
can still move (`weather_may_change`), and the note under the hour changes
with it. Support reads the changes in the detail of the ride in the panel.

## Checks

Check disabled scheduling and a device abroad, including a different
calendar date. Verify both window boundaries. Refresh the list as search
opens and check the detail after an acceptance races a cancellation.
Use synthetic rides. No live switch or release state is assumed here.
