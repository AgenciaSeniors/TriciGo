# Review of Codex pull requests c20 (from master)

Read-only review by Claude of 16 Codex branches. Checked against `origin/master` at `6034b4b`.
All heads matched the listed SHA when fetched. Base for each PR is `git merge-base origin/master origin/<branch>`.
Tests were run on the PR head, then again with the non-test files reverted to the base.

## #1740 `codex/tg-335-driver-stars-plan-c20` (724b7eb55de2), base a42a5461

**OK.** Plan only, nothing claimed as done. Checked against master: `RiderRatingSheet.tsx:186-187` hardcodes the English `${star} star(s)` label and sends `accessibilityState={{ selected }}` with no `checked`; `rider:ride.rate_stars_{one,many,other}` exist in es, en and pt; the `star()` helper in `tripCompleteRating.screen.test.tsx:105` requires English; `rider` is in the mobile i18n resources. Every claim checked holds.

## #1741 `codex/tg-326-first-tap-plan-c20` (993f2669f4fd), base a42a5461

**OK.** Plan only, native checks marked pending. Checked: the Earnings `ScrollView` (`earnings.tsx:218`) and the Help `FlatList` (`help.tsx:240`) have no `keyboardShouldPersistTaps`; `Screen` already uses `handled` at `Screen.tsx:129`; the two test files named in the commands exist.

## #1742 `codex/tg-328-support-reply-plan-c20` (928eaaefb984), base a42a5461

**OK.** Plan only, no verdict claimed. Checked the three handlers on master: passenger logs with `logger.warn` and clears after success (`ticket-detail.tsx:67-78`), driver uses `console.warn` (`:65-76`), web trims and restores the submission on rejection (`[ticketId]/page.tsx:84-91`). None shows a failure to the user, as the table says.

## #1743 `codex/tg-333-status-colors-c20` (4835b73cf57e), base d18ddd4e

**OK.** `StatusBadge` now paints the opaque `light`/`dark` tokens of each semantic palette with inline style (dark ink on a light pill in light mode, reversed in dark). No caller passes a `className` background that the inline style would now override (grep of all `<StatusBadge` uses). Neutral unchanged, as scoped. New test `statusBadgeContrast.screen.test.tsx`: 8/8 pass on the head, 6/8 fail with `StatusBadge.tsx` reverted to the base. Existing client tests that touch badges (`profile.screen`, `corporateStatus`) pass 20/20. `tsc --noEmit` clean in driver and client. JavaScript only: ships by OTA.

## #1744 `codex/tg-329-error-navigation-c20` (803abd817b9a), base a42a5461

**OK.** Plan only, approval marked pending. All 11 guard lines in the table match master exactly (each returns a bare `ErrorState` before `Screen`; blocked-users client `error && !confirmed`, vehicles `error && !vehicles`).

## #1745 `codex/tg-338-scheduled-guides-c20` (6cf75fe79787), base a42a5461

**OK, with one check before publishing.** Help text matches master: `ScheduleRideRow` on the native home and `ScheduleRideField` on `/book`, both behind `scheduled_rides_enabled`; the window is 30 minutes to 7 days (`scheduleRide.ts:11-12`, `common:schedule.too_soon/too_far`); "Hora de Cuba", "Programar viaje", the button starting with "Programar" (`common:schedule.request_service`, `schedule.confirm`), "Cancelar viaje", the cannot-cancel text (`schedule.cancel_unavailable`) and "Ver viaje" (`schedule.open_live`) all exist in es, en and pt. Spanish uses tú, no dashes. "Version 2.0.0 or later" is right: the row needs `@react-native-community/datetimepicker` (native) and master's `app.json` is still 1.8.1.
Check before the guides reach users: "the search starts 20 minutes before pickup" and the free cancel come from migrations 00739 and 00740 and from `cancel_scheduled_ride`. CLAUDE.md last recorded both migrations as not applied in prod. If they are still not applied, a scheduled ride is offered at once and the 20-minute sentence is false in all three languages. Not verified here (no Supabase access by brief).
