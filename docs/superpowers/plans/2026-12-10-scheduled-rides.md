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

**Checked in production, read only, on 2026-12-10:** the 15 functions below have the md5 this plan names; 00714 and
00716 are applied; there are 2 scheduled rides in history, both canceled (2026-11-22), and none pending.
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
| `dispatch_ride` (`36b69c9e`) | the gate; the 45 s near-first stage counts from the search start |
| `dispatch_searching_rides_for_driver` (`5bb66ef3`), `retry_dispatch_expired_rides` (`1782a212`) | skip closed rides |
| `activate_scheduled_rides` (`4ccac590`) | the lead from `platform_config`, clamped to 0..120; stamps `search_started_at` |
| `notify_offline_drivers_for_searching_rides` (`169dbc8b`, after 00714 and 00716) | "Conéctate" from the search start |
| `notify_support_waiting_rides`, `admin_support_waiting_rides_v2`, `_support_alert_text`, `_support_help_email` | wait measured from the search start |
| `_missed_rider_summary`, `grant_missed_ride_apologies` | same |
| `_fare_raise_error` | allowed while the search is open, counted from its start |
| `admin_offer_ride_to_driver`, `admin_assign_ride_to_driver` | allowed from the search start (today: from the hour) |
| `notify_ride_status_change` (`77b86ba3`) | leaves the cancellation of an untaken scheduled ride to the new notice |

All patched in place from the live body, with md5 before and after. Left alone on purpose, because open PRs patch
them with their own md5 gates: `_write_ride_estimate_snapshot` and `_ride_service_change_error` (#1377),
`admin_ride_assist_context` and `cleanup_orphan_searching_rides` (#1430), and `reject_ride_offer` (#1306, already
applied). That one starts the next round at once only after the ride's hour; before it, a rejection waits for
`retry_dispatch_expired_rides`, at most a minute. `cleanup_orphan_searching_rides` keeps today's rule: an untaken
scheduled ride is canceled `searching_abandon_seconds` (600) after its hour.

Support can still not release or advance an accepted ride before its hour (`scheduled_not_due`), as today. It can
cancel it.

**Advance.** `rides_schedule_window` (BEFORE INSERT, client roles that are not admin): `scheduled_at` between 30
minutes and 7 days ahead, with 2 minutes of slack for the time between choosing and confirming. MESSAGE in
Spanish, DETAIL `schedule_too_soon` / `schedule_too_far`. No installed app sends `scheduled_at` since
2026-05-30 (#297 removed the last picker), so the 15-minute check of those builds never runs; a web tab opened
before the deploy gets the server's sentence.

**Notices to the rider.** `notify_scheduled_ride_riders()`, its own cron job every minute, one push per ride and
kind (`scheduled_ride_notices`, a lock table), by `cron_http_post` with the label `scheduled-ride-notice`:
`late` at the hour with the search open and no driver, `canceled` when `searching_abandoned` closed it. Each ride
in its own block; the run fails when none could be sent.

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

## Proposal, not decided: waiting and no-show count from the agreed hour

Opening the search 20 minutes early lets a driver arrive before the hour. Today the waiting charge and the driver's
no-show button count from the arrival, so a rider who comes out on time could pay for the driver being early (5
free minutes, then 79 to 314 CUP per minute, at most 20), and a ride could be canceled as a no-show before its hour.

For a scheduled ride, both would count from `GREATEST(driver_arrived_at, scheduled_at)`, and stay empty without an
arrival. Rides asked for now do not change.

- Server: the three callers of `_wait_charge_for` (`calculate_wait_charge`, `_active_ride_charge_preview`,
  `admin_advance_active_ride`), which stays a pure function; and `_driver_cancellation_assess` (00726, merged and not
  applied), which verifies a no-show by the arrival.
- Driver app: `WaitTimer` and `noShowButtonVisible` take the later of the two times.

It changes what people pay, so it is not coded until Eduardo says yes. Without it, the rest of this plan still works,
and the PR says that early arrival is charged.

## Rehearsal

`supabase/tests/00739/`: RED without the migration. The 2026-11-22 case first: a ride in one hour, a driver who
connects, no offer. Then every path, the opening at the lead, a rider on another ride, the limits, the clocks, the
notices once each, the second application, unknown bodies.

## Risks

| Risk | Answer |
|---|---|
| The opening fails and the ride never searches | The job runs every minute and retries until 15 minutes after the hour. The migration aborts if the job is missing or inactive. A ride that never opened is canceled 10 minutes after its hour, and the rider is told |
| The rider is on another ride when the search should open | `rides_one_active_per_customer` refuses the opening; it is retried every minute, and the notice says why if it never opened |
| A path offers the ride early anyway | The gate is inside `dispatch_ride`, not in its callers |
| A client opens its own search | `scheduled_notified` and `search_started_at` are forced on INSERT, and `rides_client_write_guard` (00634) rejects an UPDATE of either |
| A production body is not the one patched | md5 before and after each patch; the migration is one transaction |
| Two pushes for one cancellation | `notify_ride_status_change` leaves that one case to the new notice. If the notice fails, its row is undone and the next minute retries, for up to an hour |

## Deploy order

00739 (after 00714 and 00716), then the merge (web), then the rider OTA. The apps work without the column: they
fall back to today's clock.

## Not decided here

The proposal above, the weather surcharge of a ride for another day, and whether support may assign a driver before
the search opens.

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
