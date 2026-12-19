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

## #1747 `codex/tg-337-vehicle-errors-plan-c20` (3a02c45cd583), base 6f4e9bf2

**OK.** Plan only, approval pending. Checked on master: Add's `updateFields` (`add-vehicle.tsx:118`) and Edit's inline `onChange` (`edit-vehicle.tsx:306`) only update values, errors are written only on submit (`:146`, `:156`); signup's `validate` writes errors at `vehicle-info.tsx:208-231`; `validateVehicleFields` is in `VehicleFields.tsx:44`; the four suites named exist. `P123456` is the rejected placeholder in `validation.ts`.

## #1748 `codex/tg-325-reduced-motion-c20` (02af734ed810), base 6f4e9bf2

**OK.** Investigation only, no runtime change, device checks marked open. Checked: `usePreventRemove(loading, …)` in `(auth)/verify-otp.tsx:44`; `DriverTripView` passes `initialIndex={1}` to `DraggableSheet`; lockfile has `@gorhom/bottom-sheet@5.2.8`, `react-native-reanimated@4.3.0`, `@react-navigation/core@7.16.1`, `@react-navigation/routers@7.5.3`, `expo-router@55.0.12`; `otpNavigation.tsx` and `verifyCode.screen.test.tsx` exist.

## #1749 `codex/tg-340-blog-body-reflow-c20` (dbaffa9f01c7), base 6f4e9bf2

**OK.** Adds `article.css` (img `max-width:100%; height:auto`, `pre { white-space: pre-wrap }`) and the `blog-article-body` class on the HTML body only; the text-blocks path is untouched (the test checks it). Global CSS imported from an App Router page is allowed. `<main>` already has `overflowWrap: 'anywhere'` (`page.tsx:102`). `blogPostBody.test.tsx`: 8/8 on the head, the new case fails with the CSS and `page.tsx` reverted. `tsc` clean in web.

## #1750 `codex/tg-343-stop-label-contrast-c20` (856ad4d66e00), base 6f4e9bf2

**OK.** In dark mode the stop label and a visited address use `ink.secondary` instead of `ink.subtle` (4.29:1); light mode unchanged. Only caller is the rider's `RideActiveView`. `stopsList.screen.test.tsx`: 5/5 on the head, the dark case fails with `StopsList.tsx` reverted (the light case passes on the base, as expected). `tsc` clean in client. JavaScript only: OTA.

## #1751 `codex/tg-15-actions-menu-focus-c20` (915c139b3f77), base 6f4e9bf2

**OK.** Arrow, Home and End now scroll only the fixed menu (the item's offset parent) to show the focused row, keeping `preventScroll` on `focus()`. The window scroll listener ignores scrolls whose target is inside the menu, so it does not close. No item is invoked. `actionsMenuVisibility.screen.test.tsx`: 2/2 on the head, the reveal case fails with `ActionsMenu.tsx` reverted (the "already visible" case is a control and passes on both). All admin screen suites pass (894/894). `tsc` clean in admin.

## #1752 `codex/tg-10-guest-schedule-web-c20` (bf815a7c0418), base 6f4e9bf2

**OK.** Test only, no product code. `bookRideRequested.screen.test.tsx`: 11/11 on the head. Mutations of `book/page.tsx` (there is no fix to revert): letting a guest stay on a scheduled ride (`scheduled: false` in `allowsGuestRide`) fails both new cases; removing the reset effect at `page.tsx:1112` fails the "clears the old guest fields" case. Both restored.

## #1753 `codex/tg-342-driver-about-contrast-c20` (186eb1f637e7), base 6f4e9bf2

**OK.** The About description card now uses `palette.bg.elev1` and `cubanDark.border` in dark mode instead of the fixed light `midnightEmber.screen.bg.surface`, so `color="secondary"` text sits on a navy card when the saved theme is dark. Light mode is unchanged in effect. `driverAboutContrast.screen.test.tsx`: 4/4 on the head, the two saved-dark cases fail with `about.tsx` reverted. `tsc` clean in driver. JavaScript only: OTA.
Nit, not blocking: in `docs/qa/bugs-rondas.md` the new `## Before round A · Driver About` heading follows the previous bullet list with no blank line.

## #1754 `codex/tg-18-delivery-share-parity-c20` (94365c15a001), base 6f4e9bf2

**OK.** Test only. `deliveryShareParity.screen.test.tsx`: 7/7 on the head. Mutations: dropping `{{otp}}` from `pt/web.json` `track.delivery_share_message` fails both Portuguese cases; removing both the `if (busy) return` guard and `disabled={busy}` from `DeliveryShareButton.tsx` fails the second-tap case (removing only one guard still passes, because the other one holds; that is correct). Restored.

## #1755 `codex/tg-344-current-step-c20` (3c75695eed88), base 6f4e9bf2

**OK.** `StatusStepper` labels get `accessibilityState={{ selected: isCurrent }}` and `aria-current="step"` on the current step only; nothing else changes. Used by driver onboarding (`vehicle-info.tsx`, `review.tsx`). `statusStepper.screen.test.tsx` (client): 3/3 on the head (es, en, pt), 3/3 fail with `StatusStepper.tsx` reverted. `tsc` clean in client and driver. JavaScript only: OTA.

## #1756 `codex/tg-13-schedule-clock-c20` (19bfe57951c7), base 6f4e9bf2

**OK.** Test only. `scheduleClock.screen.test.tsx`: 6/6 on the head. Mutation: `serverNowMs()` → `Date.now()` in `ScheduleRideRow.tsx` (lines 35, 36, 43) fails 4/6 (the two "30 minutes ahead, no warning" cases still pass, as they should). Restored.
Nit, not blocking: the comment "23:32 in Havana" at `scheduleClock.screen.test.tsx:7` is wrong. 2026-12-19T04:32Z is 00:32 in Cuba (UTC−4 until 2027-11-07, see `cubaTimeZone`). Only the phone at −60 minutes shows 23:32, so "across midnight" applies to the device clock, not the server time. The assertions do not depend on it.

## Summary

16 of 16 reviewed. No BLOCK. One condition before publishing #1745 (migrations 00739 and 00740 in prod). The six code fixes (#1743, #1749, #1750, #1751, #1753, #1755) are JavaScript and CSS only, with no change to `app.json`, native config or dependencies, so the app ones can ship by OTA.
