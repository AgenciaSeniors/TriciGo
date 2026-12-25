# The acceptance rate leaves out the rides another driver took (00853)

Asked by Eduardo on 2026-12-25. Rehearsal: `supabase/tests/00853/run.sh`.

## Cause

`tg_ride_offer_refresh_acceptance` divides the accepted offers by every offer of the driver. Since 00524
an offer goes to all the drivers around at once and the first one to accept turns the others into
`superseded`, so the rate mostly measured how many drivers were near. In production on 2026-12-25: 1,840
offers, 904 of them superseded and 208 accepted; 314 of 1,647 profiles at 0 %.

## Rules

1. `accepted`, `rejected` and `expired` count. `superseded`, `pending` and taken back (`withdrawn_at`,
   00781) do not.
2. Fewer than 5 counted offers: `acceptance_rate` is NULL. The app and the panel show a dash.
3. A refusal takes no offers away: dispatch is not touched.
4. Everybody is recalculated from his history, in the same migration, without making a heartbeat or an
   accepted ride wait.

## Decisions

- **One function has the rule**, `_driver_acceptance_rate`. The trigger and the recalculation call it, and
  `get_driver_acceptance_trend` counts the same offers by day.
- **A reopened offer is not his.** `_reopen_ride_offers` turns `superseded` into `expired` when the driver
  who took the ride is released. It now marks them `withdrawn_at`, which dispatch already clears when it
  offers the ride again. The 46 that exist are recognised by their `responded_at`, equal to the time of
  the ride's transition to `accepted`.
- **NULL for new profiles comes from the insert trigger**, not from the column's DEFAULT (100): an
  `ALTER TABLE` would lock `driver_profiles`.
- **Recalculation:** `FOR NO KEY UPDATE SKIP LOCKED`, first the drivers whose phone is not reporting and,
  once those are done, the connected ones. A busy profile is tried again for 2 s, or half a second when
  connected drivers are being held. If it stays busy the migration stops.
- **Readers of a NULL rate**, checked one by one: `find_best_drivers` orders it as 80 and never filters by
  it, `driver_churn_risk` reads it as 100, and the panel views pass it through.
- **The order of `find_best_drivers` does move**, because the rate is a tenth of it. It only decides who
  gets an offer when a round has a limit: the first round of a rider under 3 stars (5 drivers within
  3 km) or `dispatch_offer_limit` above 0. On 2026-12-25 there were no such riders and the limit was 0.
- **Offers the server closes while they are live still count**, as before: support's change of vehicle
  (twice in the whole history), a raised fare when the offer is not sent again, and the driver's own pause
  or change of vehicle.
- **"Mi desempeño" computed its own acceptance** from accepted and canceled rides. The 30-day chart and
  the weekly notice now read the offers.
- **The other two numbers of 00412 stay:** `total_rides_offered` is a count and `match_score` never moves
  with an offer.

## Order

1. The panel (the merge) and the driver app. Without the migration they show the same numbers as today and
   no acceptance chart.
2. The migration, right after. An installed app that has not updated shows 0 % in Mi desempeño and
   Ganancias for a NULL rate, and an old panel 100 %, so it does not go first.
3. `SELECT count(*) FROM driver_profiles WHERE acceptance_rate IS DISTINCT FROM _driver_acceptance_rate(id)`
   has to say 0. An offer that changes in the instant the migration ends can write the old formula. If it
   does not say 0, run the file again.
