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
| `dispatch_ride` (`36b69c9e`) | the gate; the 45 s near-first stage counts from the search start |
| `dispatch_searching_rides_for_driver` (`5bb66ef3`), `retry_dispatch_expired_rides` (`1782a212`) | skip closed rides |
| `activate_scheduled_rides` (`4ccac590`) | the lead from `platform_config`, clamped to 0..120; stamps `search_started_at` |
| `notify_offline_drivers_for_searching_rides` (`169dbc8b`, after 00714 and 00716) | "Conéctate" from the search start |
| `notify_support_waiting_rides`, `admin_support_waiting_rides_v2`, `_support_alert_text`, `_support_help_email` | wait measured from the search start |
| `_missed_rider_summary`, `grant_missed_ride_apologies` | same |
| `_fare_raise_error` | allowed while the search is open, counted from its start |
| `admin_offer_ride_to_driver`, `admin_assign_ride_to_driver` | allowed from the search start (today: from the hour) |
| `admin_ride_assist_context` (the body 00738 leaves, `07ab8b82`) | `wait_s` from the search start, as in the support list |
| `notify_ride_status_change` (`77b86ba3`) | no generic push when `is_scheduled`, no driver and `cancellation_reason = 'searching_abandoned'`, the exact case the new notice covers. Every other cancellation keeps its push: support's, with its default reason or a written one, and any with a driver |

All patched in place from the live body, with md5 before and after. Left alone on purpose, because open PRs patch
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

**Notices to the rider.** `notify_scheduled_ride_riders()`, its own cron job every minute, one push per ride and
kind (`scheduled_ride_notices`, a lock table), by `cron_http_post` with the label `scheduled-ride-notice`:
`late` at the hour with the search open and no driver, `canceled` when `searching_abandoned` closed it. Each ride
in its own block; the run fails when none could be queued.

`cron_http_post` only queues the request, so queued is not sent. The row keeps `request_id`, `attempts` and
`settled_at`, and the next runs reconcile it with `net._http_response`:

| What came back | What happens |
|---|---|
| HTTP 2xx | settled. `send-push` writes the notice in the rider's inbox before it answers 200 (if that insert fails it is only logged, as for every push) |
| any other status, a timeout, or no response 60 s after queuing | sent again, up to 3 attempts and 15 minutes after the first |
| the same, but the notice is already in the inbox (`notifications`, by `ride_id` and `event`) | settled: the work was done and only the answer was lost |
| `late` still pending and the ride already has a driver or is closed | settled without another attempt |

A 200 whose body says `sent: 0, failed: 1` (Expo refused the push) is settled on purpose. The notice is in the inbox,
a retry would write it there twice, and no other push of the app is retried after Expo refuses it. HTTP failures are
also reported by `check_cron_http_failures`, through the label.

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

**The early search is not published without one of these two, and Eduardo chooses:**

1. **Protection (recommended), with a lead of 20 minutes.** For a scheduled ride, both count from the later of the
   arrival and the agreed hour, and stay empty without an arrival. Rides asked for now do not change.
   - Server: the three callers of `_wait_charge_for` (`calculate_wait_charge`, `_active_ride_charge_preview`,
     `admin_advance_active_ride`), which stays a pure function.
   - Server, the verified no-show of `_driver_cancellation_assess` (00726, merged and not applied on 2026-12-10): if
     00726 is applied by then, 00739 patches it; if not, 00726 is edited in this PR.
   - Driver app: `WaitTimer` and `noShowButtonVisible` take the later of the two times. An installed app keeps
     showing the button early until it updates; the charge is right from the first day, because the server computes it.
2. **No early search:** `scheduled_search_lead_min` ships as 0. The search opens at the hour, so no driver can accept
   or arrive before it. No code changes; the rider waits after the hour.

It changes what people pay, so option 1 is not coded before his yes. Until then the migration carries 0.

## Rehearsal

`supabase/tests/00739/`: RED without the migration. The 2026-11-22 case first: a ride in one hour, a driver who
connects, no offer. Then every path, the opening at the lead, a rider on another ride, the limits, the clocks (the
support list and the support page give the same wait), the second application, unknown bodies.

- Notices: once each; a SQL error while queuing; a 502 that arrives later, sent again and then settled; a timeout
  whose notice is already in the inbox, not sent again; a 200 with `sent: 0`, not sent again; no fourth attempt.
- Cancellations: automatic (the new notice, not the generic one), by support with the default reason and with a
  written one (the generic push, once), and by the rider (as today).
- With option 1: arrival 20 minutes early and pickup at the hour, no charge; pickup 10 minutes after the hour, 5
  billable minutes; arrival after the hour and a ride asked for now, as today; a no-show 5 minutes after an early
  arrival is not verified, and 5 minutes after the hour it is.
- With lead 0: no offer one minute before the hour, and the opening at the hour.

## Risks

| Risk | Answer |
|---|---|
| The opening fails and the ride never searches | The job runs every minute and retries until 15 minutes after the hour. The migration aborts if the job is missing or inactive. A ride that never opened is canceled 10 minutes after its hour, and the rider is told |
| The rider is on another ride when the search should open | `rides_one_active_per_customer` refuses the opening; it is retried every minute, and the notice says why if it never opened |
| A path offers the ride early anyway | The gate is inside `dispatch_ride`, not in its callers |
| A client opens its own search | `scheduled_notified` and `search_started_at` are forced on INSERT, and `rides_client_write_guard` (00634) rejects an UPDATE of either |
| A production body is not the one patched | md5 before and after each patch; the migration is one transaction |
| Two pushes for one cancellation, or none | The generic push is left out for exactly the case the new notice covers, and the notice is retried when its request fails |

## Deploy order

1. 00738 (#1430), if it is not applied yet. 00739 stops without changing anything if 00714, 00716 or 00738 is missing.
2. 00739, with the lead that Eduardo's choice gives.
3. The merge, which publishes the web, and later the apps. They work without the new column: they fall back to
   today's clock.

## Not decided here

Which of the two release options, the weather surcharge of a ride for another day, and whether support may assign a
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

Work id `tg90-scheduled-rides-plan`. Round 1, on 0636cb08: blocked by three findings, with one reservation.

- **B1, the early search could be published without protecting the agreed hour.** It is now a release condition with
  two options, and the migration carries a lead of 0 until Eduardo chooses.
- **B2, a queued push was taken for a sent one.** The notice now keeps its request and is reconciled and retried.
  Retrying after Expo refuses the push was considered and left out, with the reason above.
- **B3, the plan left the generic cancellation push out of more cases than the new notice covers.** The condition is
  now written exactly, and the rehearsal covers support's cancellations.
- **R1, the support page kept another clock.** It is patched too, on the body 00738 leaves.
