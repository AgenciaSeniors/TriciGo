# TG-13 | Native pickup dates across the Havana New Year

The clock cases in #1756 cover the switch and the minimum lead warning.
The system date picker receives separate bounds. Around midnight, a
phone an hour behind can allow yesterday while a fast phone can offer
a pickup on January 8. On iOS the time wheel can emit multiple changes
before the rider confirms the final one.

1. Mount ScheduleRideRow with the screen harness. Freeze the server in
   the last half hour of December 31 in Havana. Cuba retained UTC−4 into
   January 2027. Use 03:45:30 UTC to cross midnight with a 30-minute lead.
   Inspect the dates passed
   to the picker on both platforms with the phone ahead and behind.
2. Check the selected Cuban hour, including dismissal on Android and
   turning the iOS wheel before confirming or leaving the field.
3. In a disposable test copy, substitute device time for date limits and
   commit each iOS spin prematurely. Confirm the tests reject both changes.
   Run the production sources unchanged with the surrounding schedule suites.

## Verification commands for the reviewer

Run from apps/client with the workspace dependencies installed.

    pnpm exec vitest run --maxWorkers=1 schedulePickerBoundary scheduleClock scheduleRide

The picker and platform are simulated. On physical devices verify wheel
behavior, date limits and the final local pickup text with the phone outside
Cuba. No booking or SMS is needed for these checks.

## Local results

The server reading is 23:45:30 in Cuba. The picker should offer January 1
at 00:16 through January 7 at 23:45 on both platforms. The clock offset
and premature wheel mutations failed six cases. Ignoring the Android
selection failed the remaining case in a separate run. The original
component passed all seven, including with TZ=Asia/Tokyo.
