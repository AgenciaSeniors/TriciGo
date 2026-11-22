# Keeping a driver online when the phone stops the app (2026-11-20)

## Why

The system ends most driver shifts, not the driver: in the 14 days to 2026-11-20, 67 % to 92 % of
shift ends by phone maker (Xiaomi 89 %, Motorola 83 %, Samsung 73 %). The phone stops the app in
the background, its heartbeat stops, and `auto_offline_stale_drivers` takes the driver offline
10 minutes later. Case that started this: Carlos Alvarez (Samsung, Android 13, driver 1.8.0) on
2026-11-20. His app beat every 60 s from 12:16 to 12:40, stopped at once, and the system took him
offline at 12:55; 8 of his 9 shifts in two weeks ended that way, after 24 to 61 minutes.

## What Android allows (checked in the installed sources)

- A high-priority data-only FCM message wakes the app even after the system killed it: the
  background notification task runs through expo-task-manager's TaskService, which starts the JS
  headless (`HeadlessAppLoader`). It does not reach an app the user force-stopped.
- The location service cannot be restarted from there: expo-location 55.1.8 refuses any start with
  a foreground service while the app is not in front (`LocationModule.kt:257`), and Android 14
  restricts it too. So the woken app can send a heartbeat, and a location only if the driver gave
  the "Siempre" permission.

## Decision (owner, 2026-11-20)

A silent heartbeat, chosen over a visible warning, knowing the driver may stay online with a
location frozen where the app died. Limits to keep that and Google's deprioritization of silent
high-priority messages in check:

- One nudge per silent gap, from 5 minutes without a heartbeat (`driver_keepalive_after_minutes`).
  Measured over 7 days: of the gaps that reach 5 minutes, about 150 came back on their own and
  about 500 ended in a system drop.
- At most 3 nudges in a row answered without a location (`driver_keepalive_max_without_location`):
  after that the drop happens as today, about 30 minutes after the app died.
- At most 12 nudges a day per driver (`driver_keepalive_daily_cap`).
- `driver_keepalive_enabled` turns it off.

## Pieces

1. **Migration 00694** (00692 is the support alert title, PR pending):
   - `driver_keepalive_nudges`: one row per nudge (driver, the heartbeat it answers, streak,
     answered_at, with_location). Lock table: RLS, no policies, service_role only.
   - Cron `prune-driver-keepalive-nudges` (03:23 UTC) keeps 30 days of nudges (about 100 a day).
   - `nudge_stale_drivers()`, cron `nudge-stale-drivers` every minute: online drivers 5 minutes or
     more without a heartbeat and not yet nudged for this gap, within the limits above; one
     `send-push` call (`cron_http_post`, label `driver-keepalive`) with category `driver_keepalive`.
   - `driver_keepalive(p_driver_id, p_latitude, p_longitude)`: the app's answer. Owner or admin.
     Writes the position when it has one (`update_driver_position`), then the heartbeat
     (`driver_heartbeat`, which also brings back a driver the system dropped less than 60 minutes
     ago), and marks the nudge answered.
2. **send-push**: category `driver_keepalive`, internal calls only, data-only and high priority to
   the Android tokens, no visible notification and no inbox row.
3. **Driver app (OTA)**: the background notification task answers `driver_keepalive` when the
   device has a shift context (`tricigo_bg_location_ctx`), with a position if the background
   location permission is granted.
4. **Both apps (OTA)**: the foreground notification handlers never show a message with no title and
   no body (today only `ride_offer_launch` is hidden by name).
5. **Driver app (OTA)**: when the app opens from scratch and the system took the driver offline in
   the last 3 hours, a card says so and offers "Volver a conectarme".

6. **Driver app (OTA)**: the JS entry point (`apps/driver/index.ts`, package.json `main`) loads the
   session storage and the background tasks before `expo-router/entry`. Found on the emulator: the
   tasks were defined in modules imported by `app/_layout.tsx`, which expo-router only loads when it
   renders, so in a headless start none of them existed (`No task registered for key
   expo-task-manager`) and the Supabase client had no session storage. Without this piece the nudge
   reaches a killed app and nothing answers it. The same applied to the offer launch (#817) and to
   the location task after the process died. With it, a killed app sent a heartbeat at 05:11:21 UTC
   with no screen and the driver came back online on its own.

## Verification

- send-push handler tests (vitest, real handler with a fake Supabase).
- Driver helper tests (payload parsing, the reconnect card rule).
- Migration rehearsed in prod inside a rolled-back block: a QA driver made stale is nudged once,
  not twice for the same gap, the streak and the daily cap stop it, and `driver_keepalive` writes
  the heartbeat and marks the nudge. Done on 2026-11-21 with `supabase/tests/00694/prod-rehearsal.sql`:
  14 checks, 0 failures; afterwards prod had no table, function, job or setting of 00694.
- Local rehearsal for CI (`supabase/tests/00694/run.sh`, stubs for the heartbeat, the position and
  the HTTP call): fails without the migration, passes with it applied twice and from a CRLF copy,
  and fails when the streak limit, the one-nudge-per-gap rule or the retention job is removed.
- Emulator: a logged-in driver, the app killed, a nudge sent, and the heartbeat arriving from the
  headless task. Done on 2026-11-21 for the location task (heartbeat with no screen after the
  entry-point fix). Still open: a nudge waking a process that is already dead. It has to be checked
  on a real phone: on 2026-11-21 FCM delivered nothing to the emulator, not even a visible
  notification to the passenger app, although Expo and FCM accepted every message (receipt `ok`).
- The drop notice shows between 60 minutes and 3 hours after a drop: opening the app sooner sends a
  heartbeat and the server puts the driver back online by itself (00540), seen twice on the emulator.
