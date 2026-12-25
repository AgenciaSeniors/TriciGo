# The acceptance rate counts what the driver did (TG-494)

Decision of Eduardo, 2026-12-25. Migration: `supabase/migrations/00857_acceptance_rate_counts_answers.sql`.
Rehearsal: `supabase/tests/00857/`.

## The problem

A ride is offered to every eligible driver at once (00524). When one takes it, `accept_ride_v2` leaves the others as
`superseded`, and `tg_ride_offer_refresh_acceptance` divides the accepted offers by all of them. 312 of the 398
drivers with offers read 0 %, and the average was 7.7 % (production, 2026-12-25).

## The rule

- An offer counts when the driver **accepted** it, **refused** it or **let its time run out**.
- One that another driver took, that the rider canceled, or that the server took back does not count.
- With **fewer than 5** counted offers there is no rate: `acceptance_rate` is NULL, and the app and the panel show a dash.
- Refusing has no other effect: the driver keeps receiving every ride.
- Everybody is computed again from their history.

## Why a new column

`status` and `expires_at` cannot tell the two kinds of `expired` apart:

| What happened | `status` | `responded_at` against `expires_at` |
|---|---|---|
| The driver let it run out (job `expire-ride-offers`) | `expired` | after |
| Another took it, and seconds later the ride looked for a driver again (`_reopen_ride_offers`, 00660/00753) | `expired` | **also after**: `expires_at` is rewritten to 121 s in the past |
| The server took it back (pause, vehicle, fare, service) | `expired` | empty |
| It ran out and is offered again (`dispatch_ride`) | `pending` | cleared |

`ride_offers.not_taken_at` keeps the moment. A BEFORE trigger writes it from the row as it was before the change:
refused, or closed with its deadline already past. None of the functions that close offers has to change (there are about
20, plus the expiry job), and a new one does not have to remember to say why. It is kept when the ride is offered to the same driver again: there is one row per ride
and driver, so a ride counts once, as accepted if they accepted it in the end.

## Two readings of the rule

1. **Time ran out, and before the expiry job (once a minute) another driver took the ride.** It counts as let expire:
   the card was already gone from the driver's phone. 126 offers of the history. Leaving them out would change the
   rate of 29 drivers, by 11.9 points at most.
2. **History that cannot be told apart.** 23 offers whose ride looked for a driver again have their times rewritten.
   They are left out, in the driver's favour. Counting them would change 4 drivers, by 3.3 points at most.

## What reads the rate

| Reader | Change |
|---|---|
| `find_best_drivers` (10 of 100 points of the order) | None. It already reads NULL as 80. |
| `driver_churn_risk` («Riesgo de abandono» in the panel) | None in the view. It reads NULL as 100, so the 20 points of a low rate go away for 326 drivers: «alto» goes from 376 to 45. |
| Driver app: Perfil, Mi desempeño, Ganancias | A dash with no rate. Mi desempeño says that the offers another driver took do not count, or that the rate appears from the fifth. |
| Panel: a driver's page | A dash. It read NULL as 100 %. |
| `driverService.getDriverStats`, `matchingService.getDriverScore` | `null` with no rate. They answered 0 and 100. |

## Dispatch

The number of drivers who get an offer does not change: the rate is not a filter, and `dispatch_offer_limit` is 0. The
order moves by the rate alone. For the approved drivers with offers, the average goes from 0.5 to 7.2 of the 10 points.
A driver with no offers goes from 10 to 8, the value `find_best_drivers` already gives to «no rate».

## Order of deployment

1. Merge: the panel reads a rate or a dash, and works the same with the current database.
2. Apply 00857. It locks `ride_offers` and `driver_profiles` with a `lock_timeout` of 500 ms; if it gives up, run it again.
3. OTA of the driver's app. Until then an installed app shows 0 % in Mi desempeño to a driver with no rate, and a dash in Perfil.

Undoing it: `audit_log` keeps the previous rate of every driver whose rate changes (about 1,630 rows, once).

## Out of scope

The chart «Aceptación · 30 días» of Mi desempeño measures something else: accepted rides against canceled ones
(`get_driver_performance_trend`, 00260).
