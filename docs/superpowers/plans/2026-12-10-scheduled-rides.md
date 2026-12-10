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
6. `cleanup_stale_active_rides` counts from `accepted_at` (30 min) and `driver_arrived_at` (20 min): a driver
   who accepts 20 minutes early and waits at the door would lose the ride minutes after its hour.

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
| `cleanup_stale_active_rides` | never counts time before `scheduled_at` |
| `notify_ride_status_change` (`77b86ba3`) | leaves the cancellation of an untaken scheduled ride to the new notice |

All patched in place from the live body, with md5 before and after. Left alone on purpose, because open PRs patch
them with their own md5 gates: `_write_ride_estimate_snapshot` and `_ride_service_change_error` (#1377),
`admin_ride_assist_context` and `cleanup_orphan_searching_rides` (#1430).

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

## Rehearsal

`supabase/tests/00739/`: RED without the migration. The 2026-11-22 case first: a ride in one hour, a driver who
connects, no offer. Then every path, the opening at the lead, a rider on another ride, the limits, the clocks, the
stale sweep, the notices once each, the second application, unknown bodies.

## Deploy order

00739 (after 00714 and 00716), then the merge (web), then the rider OTA. The apps work without the column: they
fall back to today's clock.

## Not decided here

Waiting charge and no-show before the agreed hour, the weather surcharge of a ride for another day, support
assigning before the search opens. See the report.
