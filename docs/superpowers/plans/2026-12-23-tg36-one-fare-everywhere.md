# TG-36: the same fare, explained the same way everywhere

Replaces the plan-only drafts of #2015 (fare integrity, driver Help) and carries #1975, #2008 and
#1829. No price, commission, SQL function or fare setting changes.

## What was wrong (master `7eba061`)

| Where | What the person read |
|---|---|
| PDF receipt | A ride at ×1.7 for bad weather listed 41,650 + 29,155 = 70,805 and a total of 41,650: the subtotal already had the weather in it |
| PDF receipt | A ride with a 291 CUP waiting charge listed 24,500 and a total of 24,791, with no line for the wait |
| PDF receipt | Always Spanish, no Portuguese template, the service printed as `triciclo_basico` |
| E-mail receipt | "Tarifa base", "Distancia" and "Tiempo" from the generic rates of the service: they never added up to the total. The discount was always 0 |
| Rider app, booking | A mixed payment split the price before the discount: with 2,000 − 500 it said 1,000 + 1,000 and the ride costs 1,500 |
| Rider app, ride detail | A canceled ride showed "Tarifa estimada"; a mixed or company ride said "TriciCoin" |
| Web, booking | Stops and the minimum fare raised the price with no line saying so |
| All | A failed read of the airport minimum was kept for 20 s, so the retry also quoted without it |
| All | The time band and the cost of waiting were not said before booking |

## The numbers the server records

`complete_ride_and_pay` (00744 body) charges `E − discount + wait`, and `E` (the estimate snapshot,
`rides.estimated_fare_cup`) is the price the rider accepted: time band, zone minimum, weather, stops
and raise are already inside it. So a receipt never recomputes base + km + minutes; it splits what
was charged:

| Line | Recorded in |
|---|---|
| Trip fare | what is left |
| Stops surcharge | `E − raise − ride_pricing_snapshots.pre_waypoints_total`, only while the ride has stops |
| Offer increase | `rides.fare_raise_cup`, `fare_raise_pct` |
| Discount, shared-ride discount | `rides.discount_amount_cup`, `shared_ride_discount_cup` |
| Company rate | the final charge against `E`, when the final snapshot has a lower company commission |
| Waiting charge | `rides.wait_time_charge_cup`, `wait_time_minutes` |
| Tip | `rides.tip_amount` |

Reasons that are already inside a line and add nothing: the time band (`pricing_rule_id`), the
weather multiplier, the zone minimum (`zone_min_fare`, only when it is the fare).

## Design

1. `rideFareLines` and `quoteFareLines` in `packages/utils/src/farePresentation.ts`: the lines of a
   ride and of a quote. They add up to the total by construction; an old ride whose fare was worked
   out again at the end keeps the difference in the trip fare. `fareReasons` says why.
2. `rideService.getRideFareRecord` reads the snapshots once; `useRideFareRecord` gives it to the
   screens. Without it (no network) the ride row still gives lines that add up.
3. One group of words, `common:fare_detail` (es, en, pt). The PDF and the e-mail cannot load i18n:
   they use `FARE_WORDS`, and a test compares it with the three JSON files.
4. `supabase/functions/_shared/fare-breakdown.ts` is a copy of that section for the e-mail; a test
   compares the two texts, as with `address-text.ts`.
5. The e-mail button (`send-ride-receipt`) adds the recorded lines and the language of the app. The
   automatic e-mail gets its data from SQL, which has neither: it shows the charge, the tip and the
   total, and points to the app for the detail. Changing that SQL is in "Para decidir".

## Not said, on purpose

- "Minimum fare applied" on a receipt: the server does not record it (only the zone minimum).
- The time band of a scheduled ride on its receipt: `_write_ride_estimate_snapshot` records the band
  of the moment of booking, not of the ride (shown with a SQL rehearsal, in "Para decidir").
- The band of a ride booked in the first five minutes of a band: its quote may be from the one before.

## Tests

- `fareBreakdown.test.ts`: the rides below, with the amounts written by hand from the server's body.
- `oneFareEverywhere` in the rider app, the web, the driver app, the PDF and the e-mail: the same
  rides (early morning, airport both ways, stop, wait, promotion, shared, raise, weather, mixed,
  company, canceled) and the same expected lines, in the three languages.
- #2008 (both airport fares after switching cars) and #1829 (a zone never enters the band rules).
