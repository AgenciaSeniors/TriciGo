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
3. Nobody gets more or fewer offers because of it.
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
- **Recalculation:** `FOR NO KEY UPDATE SKIP LOCKED`, first the drivers whose phone is not reporting, the
  connected ones last, and up to 40 tries for a busy profile. If one stays busy the migration stops and
  changes nothing.
- **Readers of a NULL rate**, checked one by one: `find_best_drivers` orders it as 80 and never filters by
  it, `driver_churn_risk` reads it as 100, and the panel views pass it through.
- **"Mi desempeño" computed its own acceptance** from accepted and canceled rides. The 30-day chart and
  the weekly notice now read the offers.
- **The other two numbers of 00412 stay:** `total_rides_offered` is a count and `match_score` never moves
  with an offer.

## Order

Migration, then the panel (the merge) and the driver app. An installed app shows 0 % in Mi desempeño and
Ganancias for a NULL rate until it gets the update, so the migration goes out with the app's update.
