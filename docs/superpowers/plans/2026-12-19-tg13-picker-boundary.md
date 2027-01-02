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

## Android calendar compatibility after #1855

On master 757db753 the Android date dialog accepts device-local dates at
noon. Its time dialog still uses the Cuban clock encoded as UTC, as does
the iOS spinner. The original expectations above failed for Android in
both offset cases. Check the date dialog against this new contract, then
choose January 7 and verify that the saved Cuban hour survives. Keep the
original checks for iOS and for the older harness on this PR's base.
Use the independent calendar simulator added with #1855 to distinguish
the harness versions, never the component output. A return to the old
Android behavior on master must make the updated test fail.

Run the boundary suite against the PR base and current master. Verify
the result in phone time zones both east and west of Cuba, with the
clock an hour ahead or behind. This is a screen-test-only change.

All seven tests passed on both revisions under Asia/Tokyo and
America/Los_Angeles. Replacing only the current component in a disposable
copy with the older one failed the two Android cases as expected.
