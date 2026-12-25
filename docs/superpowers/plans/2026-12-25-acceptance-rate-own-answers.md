# The acceptance rate leaves out the rides another driver took (00853)

Asked by Eduardo on 2026-12-25. Rehearsal: `supabase/tests/00853/run.sh`.

## Cause

`tg_ride_offer_refresh_acceptance` divides the accepted offers by every offer of the driver. Since 00524
an offer goes to all the drivers around at once and the first one to accept turns the others into
`superseded`, so the rate mostly measured how many drivers were near. In production on 2026-12-25: 1,849
offers, 907 of them superseded and 209 accepted; 315 of 1,648 profiles at 0 %.

## Rules

1. An offer counts when he accepted it, refused it or let its time run out. One that another driver took in
   time, one he has not answered yet and one the server took back do not.
2. Fewer than 5 counted offers: `acceptance_rate` is NULL. The app and the panel show a dash.
3. A refusal takes no offers away: dispatch is not touched.
4. Everybody is recalculated from his history, in the same migration, without making a heartbeat or an
   accepted ride wait.

## Decisions

- **The offer says it, not its status.** There is one row per ride and driver, and its status is only the
  last thing that happened to it. `ride_offers.not_taken_at` is set by a trigger when he refuses the offer,
  or when it is closed after its own deadline, whoever closes it. The first version of this plan went by the
  status and got four cases wrong, which the other branch of TG-494 (`claude/tg494-acceptance-rate`) found:

  | Case | By the status | Now |
  |---|---|---|
  | The server closes an offer with time left (a pause, a change of vehicle, a raised fare, support changing the service) | counted against him | does not count |
  | He refused it, it was offered again and another driver took it | did not count | the refusal counts |
  | He let it expire, it was offered again and another driver took it | did not count | counts |
  | His time ran out and another driver took the ride before the expiry job, which runs once a minute | did not count (128 in the history) | counts |

- **One function has the rule**, `_driver_acceptance_rate`: accepted, or marked. The trigger and the
  recalculation call it, and `get_driver_acceptance_trend` counts the same offers by day. A ride counts once
  however many times it was offered to him, and as accepted if his offer was accepted in the end.
- **No function that closes an offer changes.** There are 18. `_reopen_ride_offers` turns `superseded` into
  `expired` when the driver who took the ride is released, and that offer keeps no mark.
- **The history** has no mark, so the migration works it out once. The expiry job is the only one that writes
  `responded_at` with `expired`; a reopened offer keeps the time of the ride's transition to `accepted`, and
  the 46 there are do not count.
- **NULL for new profiles comes from the insert trigger**, not from the column's DEFAULT (100): an
  `ALTER TABLE` would lock `driver_profiles`.
- **Locks.** The new column takes `ride_offers` until the migration ends, and nobody can accept a ride
  meanwhile. So the slow part goes first: the profiles whose phone is not reporting, nearly all of them. With
  the table taken only the marks and the connected drivers are left. Measured with 1,651 profiles, 1,800
  offers and an audit trigger: 0.15 s in all, about 0.03 s of them with the table.
- **It never waits for a busy profile or for the table:** it tries again, for 2 s in the first part and half a
  second for the table and in the last one, and then it stops, whole. Waiting for the table with a short
  `lock_timeout` was not enough: a ride that had been waiting for one of the written profiles for most of a
  second was the one PostgreSQL canceled (`deadlock detected`, reproduced by two reviewers and in `extra.sh`).
- **The file has to run whole.** If a client goes on after an error, nothing half done stays that keeps a driver
  from answering an offer: the trigger cannot be created without the column, nor a body patched without the rule.
- **Readers of a NULL rate**, checked one by one: `find_best_drivers` orders it as 80 and never filters by
  it, `driver_churn_risk` reads it as 100, and the panel views pass it through.
- **The order of `find_best_drivers` does move**, because the rate is a tenth of it. It only decides who
  gets an offer when a round has a limit: the first round of a rider under 3 stars (5 drivers within
  3 km) or `dispatch_offer_limit` above 0. On 2026-12-25 there were no such riders and the limit was 0.
- **"Mi desempeño" computed its own acceptance** from accepted and canceled rides. The 30-day chart and
  the weekly notice now read the offers.
- **The other two numbers of 00412 stay:** `total_rides_offered` is a count and `match_score` never moves
  with an offer.

## Left as it is

- **Two offers at once.** He accepts one and the other runs out while he cannot take it any more: it counts as
  let expire, as before. It has not happened in the 814 of the history. If it does, the trigger can skip it when
  he took another ride before that deadline.
- **A ride support assigns to him** after he let the offer expire: the offer stays expired, and counts.

## Order

1. The panel (the merge) and the driver app. Without the migration they show the same numbers as today and
   no acceptance chart.
2. The migration, right after. An installed app that has not updated shows 0 % in Mi desempeño and
   Ganancias for a NULL rate, and an old panel 100 %, so it does not go first.
3. `SELECT count(*) FROM driver_profiles WHERE acceptance_rate IS DISTINCT FROM _driver_acceptance_rate(id)`
   has to say 0. A sign-up that was in flight can keep its 100: run the file again.
