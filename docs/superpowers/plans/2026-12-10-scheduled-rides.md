# Scheduled rides that work (TG-90, TG-86, 00739)

Eduardo's decision (2026-12-10): fix scheduled rides and keep `scheduled_rides_enabled` on.

## What is wrong today

1. `dispatch_ride`, `dispatch_searching_rides_for_driver` and `retry_dispatch_expired_rides` ignore the
   scheduled time. A driver who goes online or ends a trip makes every pending scheduled ride ring, and from
   then on it is re-dispatched every minute (2026-11-22: offers 70 minutes early, both rides lost).
2. `/book` and the web build of the rider app read the date field in the browser's time zone.
3. The rider app has no screen to schedule. It also could not live with one: `getActiveRide` returns a
   pending scheduled ride, so the app would sit on "Buscando conductor" until its time, hiding any other ride.
4. The price is the one of the hour the ride is asked, not the hour of the ride.
5. Nobody is told that the hour came without a driver. The automatic cancellation sends the generic
   "Tu viaje fue cancelado", without the reason.

**Checked in production, read only, on 2026-12-10:** 15 of the functions below have the md5 this plan expects, and
`admin_ride_assist_context` still has the body from before 00738, which is not applied; 00714 and 00716 are applied; there are 2 scheduled rides in history, both canceled (2026-11-22), and none pending.
`cleanup_stale_active_rides` (00282) is only in git: production has neither the function nor its job, so an accepted
ride is not swept by time there. `release_rides_from_dead_drivers` releases it when the driver goes silent.

## Server: migration 00739

**One rule, one door.** A scheduled ride is born with `scheduled_notified = false` (forced by
`tg_rides_normalize_scheduling`). Only `activate_scheduled_rides` (cron, every minute) opens its search, when
`scheduled_at <= now() + scheduled_search_lead_min`. Opening sets `scheduled_notified = true` and the new column
`rides.search_started_at = now()`.

- `_ride_search_open(rides)`: not scheduled, or already opened. `dispatch_ride` itself returns
  `{deferred: 'scheduled_not_due'}` when it is false, so every caller is covered, the ones of today (insert,
  delivery details, driver online, driver freed, retry, release for silence, support's release, fare raise) and
  any later one. The two loops also filter, so they neither lock the ride nor count it as processed.
- A flag and not `scheduled_at <= now() + lead` in each place: the opening can be refused by
  `rides_one_active_per_customer` while the rider is on another ride, and a time rule would then offer a second
  ride behind that index. It is also what the apps can read without knowing the setting.
- `_ride_search_started_at(rides)`: `search_started_at` for a scheduled ride, `created_at` for the others, NULL
  while the search is closed. Rides opened before 00739 keep the clock they had
  (`GREATEST(created_at, scheduled_at)`), without a backfill.

| Function | Change |
|---|---|
| `dispatch_ride` (`6ac19b4d`, the body 00753 leaves) | the gate, which replaces 00753's fixed ten-minute window; the 45 s near-first stage counts from the search start |
| `dispatch_searching_rides_for_driver` (`5bb66ef3`), `retry_dispatch_expired_rides` (`1782a212`) | skip closed rides |
| `activate_scheduled_rides` (`4ccac590`) | the lead from `platform_config`, clamped to 0..120; stamps `search_started_at` |
| `notify_offline_drivers_for_searching_rides` (`169dbc8b`, after 00714 and 00716) | "Conéctate" from the search start |
| `notify_support_waiting_rides`, `admin_support_waiting_rides_v2`, `_support_alert_text`, `_support_help_email` | wait measured from the search start |
| `_missed_rider_summary`, `grant_missed_ride_apologies` | same |
| `_fare_raise_error` | allowed while the search is open, counted from its start |
| `admin_offer_ride_to_driver` (`1ad34cda`), `admin_assign_ride_to_driver` (`f5e0a0a6`), both as 00753 leaves them | allowed from `scheduled_support_early_min` (120) minutes before the search opens (today: from the hour); the refusal says from when (`support_from`); the assignment's push says the hour of a ride for later |
| `admin_ride_assist_context` (the body 00738 leaves, `07ab8b82`) | `wait_s` from the search start, as in the support list; also `scheduled_at`, `search_open` and `support_from` for the panel |
| `notify_ride_status_change` (`77b86ba3`) | no generic push when `is_scheduled`, no driver and `cancellation_reason = 'searching_abandoned'`, the exact case the new notice covers. Every other cancellation keeps its push: support's, with its default reason or a written one, and any with a driver |

All patched in place from the live body, with md5 before and after. 00753 (TG-65, merged to master on 2026-12-14) patched three of these bodies first: 00739 goes on top of what 00753 leaves, and its rehearsal loads those bodies from `supabase/tests/00739/after-00753.sql`. 00753's ten-minute window in `dispatch_ride` had to go: with the 20-minute lead of 00740 it deferred the first round of every early search. 00753's `cancel_ride` keeps its own ten minutes: a driver who cancels a scheduled ride more than ten minutes ahead closes its search again (`scheduled_notified = false`, `activate_scheduled_rides` reopens it at the lead); between the lead and ten minutes the search stays open and the retry of every minute offers it again. Left alone on purpose, because open PRs patch
them with their own md5 gates: `_write_ride_estimate_snapshot` and `_ride_service_change_error` (#1377),
`cleanup_orphan_searching_rides` (#1430), and `reject_ride_offer` (#1306, already applied). That one starts the next round at once only after the ride's hour; before it, a rejection waits for
`retry_dispatch_expired_rides`, at most a minute. `cleanup_orphan_searching_rides` keeps today's rule: an untaken
scheduled ride is canceled `searching_abandon_seconds` (600) after its hour.

Support can still not release or advance an accepted ride before its hour (`scheduled_not_due`), as today. It can
cancel it.

**Advance.** `rides_schedule_window` (BEFORE INSERT, client roles that are not admin): `scheduled_at` between 30
minutes and 7 days ahead, with 2 minutes of slack for the time between choosing and confirming. MESSAGE in
Spanish, DETAIL `schedule_too_soon` / `schedule_too_far`. No installed app sends `scheduled_at` since
2026-05-30 (#297 removed the last picker), so the 15-minute check of those builds never runs; a web tab opened
before the deploy gets the server's sentence.

**Notices to the rider.** `notify_scheduled_ride_riders()`, its own cron job every minute, one notice per ride and kind:
`late` at the hour without a driver, once the search has been open for 5 minutes (it may open at the hour itself), and
`canceled` when `searching_abandoned` closed it.

1. **The notice is written by the database.** The row of `scheduled_ride_notices` (a lock table, primary key ride and
   kind) and the rider's inbox row (`notifications`) go in one transaction, so there is exactly one, whatever happens
   to the push. Each ride has its own block.
2. **The push goes with it** by `cron_http_post`, with the label `scheduled-ride-notice` and `push_only: true`.
   `send-push` honours that flag only from the server and then does not touch the inbox, so a push can be sent again
   without a second notice, also when the first request ends after the retry.
3. **`cron_http_post` only queues**, so the next runs read the answer in `net._http_response`:

| What came back | What happens |
|---|---|
| HTTP 2xx, and a phone accepted it or there was no phone | settled |
| HTTP 2xx with `sent: 0` and `failed` above 0 | sent again |
| any other status, or no answer after a minute | sent again |
| 3 attempts, 15 minutes, or `late` for a ride that is no longer searching | settled without another attempt |

A run in which nothing worked fails, so `check_cron_sql_failures` reports it. A run that wrote a notice never fails,
because failing would undo the notice. HTTP failures also reach `check_cron_http_failures`, through the label.

**Price.** The floor is the service's lowest minimum and the ceiling its most expensive band (00631), so the
price of any band passes both. The snapshot's total is the ride's `estimated_fare_cup`: the number shown.

## Apps

- `@tricigo/utils` `scheduleRide.ts`: limits, `scheduleError`, the default and the formatting in Cuba's time.
  One test reads the limits from the migration.
- `rideService.getLocalFareEstimate({ scheduled_at })` picks the band of that instant. `createRide` turns the two
  new DETAILs into `AppError`.
- `getActiveRide` leaves closed scheduled rides out; `getScheduledRides` returns exactly those. The searching
  screens count from `search_started_at`.
- Web `/book`: `ScheduleRideField` (Cuba's time, said next to the field); a change of hour re-prices every vehicle.
- Rider app: `ScheduleRideRow` on the booking sheet, with the date picker already in the build (OTA). Confirming a
  scheduled ride goes to "Viajes", not to the searching screen. Its web build uses the same rules.
- Driver: the offer and trip cards already say the hour in Cuba's time; they get a test.
- "Viajes recurrentes" is already hidden behind its flag (TG-93).

## Release condition: nobody pays, or is a no-show, before the agreed hour

Opening the search before the hour lets a driver arrive before it. Today the waiting charge and the driver's no-show
button count from the arrival, so a rider who comes out on time could pay for the driver being early (5 free minutes,
then 79 to 314 CUP per minute, at most 20), and a ride could be canceled as a no-show before its hour.

**So the early search does not ship with 00739.** `scheduled_search_lead_min` is 0: the search opens at the hour, no
driver can accept or arrive before it, and payments do not change. The rider waits after the hour, and an untaken ride
is canceled 10 minutes later, as today.

**The early search is its own migration, 00740 (Eduardo said yes on 2026-12-11, and kept the limits of 30 minutes and 7
days).** It raises the lead to 20, only if it is still 0, and in the same transaction makes both count from the later of
the arrival and the agreed hour (`_ride_wait_starts_at`). Without an arrival they stay empty, and rides asked for now do
not change.

- Server: the three callers of `_wait_charge_for` (`calculate_wait_charge`, `_active_ride_charge_preview`,
  `admin_advance_active_ride`), which stays a pure function, and the verified no-show of `_driver_cancellation_assess`.
  That one comes from 00726, so 00740 needs it applied and stops without it; it also moves the moment that verdict
  changes (`changes_at`), which the cancel sheet asks again at. 00726 itself is not edited.
- Driver app: `WaitTimer` and `noShowButtonVisible` take `waitStartsAt` (`@tricigo/utils`), the same rule. Before the
  hour the timer stays at 00:00 and says from when it counts, on the server's clock. An installed app keeps showing the
  button early until it updates; the charge is right from the first day, because the server computes it.

## Rehearsal

`supabase/tests/00739/`: RED without the migration. The 2026-11-22 case first: a ride in one hour, a driver who
connects, no offer. Then every path, the opening at the lead, a rider on another ride, the limits, the clocks (the
support list and the support page give the same wait), the second application, unknown bodies.

- Notices: once each; the push cannot be queued and the notice stays; the inbox refuses the row and nothing is
  recorded; a 502, sent again and then settled; no answer, sent again, and the first request ending later; a 200 that no
  phone accepted; a 200 without phones; never a fourth push. Always one inbox row.
- Cancellations: automatic (the new notice, not the generic one), by support with the default reason and with a
  written one (the generic push, once), and by the rider (as today).
- The lead ships as 0: no offer one minute before the hour, and the opening at the hour. The other cases run with 20.
- `supabase/tests/00740/`: arrival 20 minutes early and pickup at the hour, no charge; pickup 10 minutes after the hour, 5
  billable minutes; arrival after the hour and a ride asked for now, as today; a no-show 5 minutes after an early
  arrival is not verified, and 5 minutes after the hour it is.

## Risks

| Risk | Answer |
|---|---|
| The opening fails and the ride never searches | The job runs every minute and retries until 15 minutes after the hour. The migration aborts if the job is missing or inactive. A ride that never opened is canceled 10 minutes after its hour, and the rider is told |
| The rider is on another ride when the search should open | `rides_one_active_per_customer` refuses the opening; it is retried every minute, and the notice says why if it never opened |
| A path offers the ride early anyway | The gate is inside `dispatch_ride`, not in its callers |
| A client opens its own search | `scheduled_notified` and `search_started_at` are forced on INSERT, and `rides_client_write_guard` (00634) rejects an UPDATE of either |
| A production body is not the one patched | md5 before and after each patch; the migration is one transaction |
| Two pushes for one cancellation, or none | The generic push is left out for exactly the case the new notice covers, and the notice does not depend on the push |

## Deploy order

1. 00738 (#1430), if it is not applied yet. 00739 stops without changing anything if 00714, 00716 or 00738 is missing.
2. `send-push`, with `push_only`. An older one would write each notice in the inbox a second time.
3. 00739.
4. The merge, which publishes the web, and later the apps. They work without the new column: they fall back to
   today's clock.

## Not decided here

The early search (00740), the weather surcharge of a ride for another day, and whether support may assign a
driver before the search opens.

## Verification commands for the reviewer

```bash
# the two loops and dispatch_ride do not look at the scheduled time today
grep -n "scheduled" supabase/migrations/00648_*.sql supabase/migrations/00685_*.sql
# who calls dispatch_ride
grep -rln "dispatch_ride(" supabase/migrations | sort | tail -12
# the flag, forced on INSERT, and the index rule it feeds
grep -n "scheduled_notified" supabase/migrations/*.sql | tail -12
# what a client may UPDATE on rides
grep -n "c_client_columns" -A6 supabase/migrations/00634_*.sql
# the browser's zone in the web date field
grep -n "scheduleDate" apps/web/src/app/book/page.tsx
# the waiting charge counts from the arrival
grep -n "_wait_charge_for(" supabase/migrations/00660_stuck_ride_support.sql
# the Cuba time helpers this plan relies on, in the apps and in SQL
grep -n "export function" packages/utils/src/date.ts
grep -rn "FUNCTION public.cuba_tz" supabase/migrations
# runs without dependencies
node --test scripts/review-areas.test.mjs
```

## Plan review

Work id `tg90-scheduled-rides-plan`.

**Round 1, on 0636cb08: blocked** by three findings, with one reservation.

- B1, the early search could be published without protecting the agreed hour.
- B2, a queued push was taken for a sent one.
- B3, the plan left the generic cancellation push out of more cases than the new notice covers. Fixed, and confirmed in
  round 2.
- R1, the support page kept another clock. It is patched too, on the body 00738 leaves.

**Round 2, on 8ef927fb: not confirmed.** Two points were left, and both are fixed above without a third round. The code
review judges them.

- B1: the release condition was right, but the plan edited 00726, which is already on master. The protection is now a
  migration of its own, 00740, and 00739 ships with a lead of 0.
- B2: `send-push` answers 200 also when its inbox insert fails, and a slow first request plus a retry wrote the notice
  twice. The database now writes the notice itself, and `send-push` only sends the push.

## Code review

Work id `pr1434-tg90`.

**Round 1, on ba0ae1ae: blocked** by two findings, with one reservation. The three are fixed.

- B1, the detail could cancel a ride a driver had already accepted after asking "It is free". Canceling from there goes
  through `cancel_scheduled_ride` (00739), which checks it under the ride's lock and cancels nothing once a driver has
  the ride. The detail reads the ride again while it is open, and from the opening of the search it only leads to the
  live ride.
- B2, in the app's web build, the answer about a coupon could land after the hour changed and bring back the discount of
  the previous one. An answer for another code, hour or price is dropped.
- R1, the notices had no retention. `prune_scheduled_ride_notices` deletes them 30 days after they settle.


## Support before the search opens (decided by Eduardo, 2026-12-18)

Eduardo decided that support may offer or assign a scheduled ride before its search opens. What a ride
taken hours ahead does today, read in the bodies 00753 and 00739 leave and in the apps:

- **The driver is blocked.** An accepted ride is the driver's one active ride: `rides_one_active_per_driver`
  refuses a second one, `find_best_drivers` skips a driver with an active ride, and the offer, the
  assignment and `accept_ride_v2` answer `busy`. The driver app shows it as the trip in progress from the
  start, with the banner of the hour (`home.scheduled_at`, the hour only, not the day).
- **The rider sees a driver assigned.** The active-ride read lists a scheduled ride once it is not
  `searching` (`status.neq.searching`), and `isLiveActiveRide` too. "Cancelar gratis" of the scheduled card
  is refused (`ride_changed`) and the live ride's cancel follows 00726/00373: outside the 120 s window it can
  cost the rider stars.
- **The wait and the no-show count from the agreed hour** (00740, `_ride_wait_starts_at`), so arriving
  early costs the rider nothing.
- **What can take it away:** `release_rides_from_dead_drivers` releases an accepted ride after 12 minutes
  without the driver's heartbeat; the ride goes back to searching with its search still closed
  (`scheduled_notified` stays false) and `activate_scheduled_rides` opens it at the lead. A driver who
  cancels gets 00753's redispatch with the same result. Support cannot release or advance it before its hour
  (00660 answers `scheduled_not_due`); it can cancel it.
- **Nothing opens the search of a ride that already has a driver:** `activate_scheduled_rides` only takes
  rides still `searching`, so `search_started_at` stays empty.

Not blocking the driver until the search opens would need a state other than `accepted` (or a second slot)
across the unique index, `find_best_drivers`, `accept_ride_v2`, both busy checks, the dead-driver release and
the driver app's single active trip. That is not a small change, so the version shipped is the bounded one:

- `platform_config.scheduled_support_early_min` (120, clamped to 0..1440, editable in Settings → Platform
  config) is how long before the search opens support may offer or assign. With the lead of 20 that is
  2 h 20 min before the hour. 0 brings back "from the moment the search opens". The bound is what keeps the
  driver's blocked time short.
- `_ride_support_from(rides)` gives that moment; both RPCs refuse earlier with `scheduled_not_due` and
  `support_from`. The offer leaves the search closed (the ride stays `searching`, not notified).
- The assignment's push to the driver starts with "Para las H:MM a. m./p. m. (hora de Cuba)." for a ride
  whose hour is ahead.
- The panel (`/rides/[id]/assist`) shows "Viaje programado para el ..." above the drivers, and both "Enviar
  oferta" and "Asignar directo" open a confirmation that says the ride is for later, that the driver is busy
  with it until then, and that 12 minutes without signal give it back to the search.
- Rehearsal: `supabase/tests/00739/tests.sql` C3 (offer at 130 min yes, at 150 min no, with `support_from`),
  C3b (0 restores the old rule), C4b (assignment an hour ahead stays accepted with the search closed, the
  push says the hour, the opening leaves it alone), C4c (a ride for now keeps its push) and C4d (the
  context's new fields). C3, C4b and C4d fail on 00739 without this change.

Left for later: support releasing an early-assigned ride before its hour, and a rider cancel of such a ride
without the stars penalty.
