# Review of Codex pull requests, round c20

Reviewer: Claude (opposite model). Read only: no Codex branch was changed or merged.
Every head below matched the head listed in the request when fetched on 2026-12-19.
Base for each PR is `git merge-base origin/master origin/<branch>`. Tests were run with
`node ../../node_modules/vitest/vitest.mjs run <files>` from the app folder, and `tsc --noEmit`
in each touched app or package, in a separate worktree with `pnpm install --frozen-lockfile`.
"Fails on base" means the non-test files were reverted to the base and the new tests run again.

## #1740 `codex/tg-335-driver-stars-plan-c20` (724b7eb55de2)

**OK.** Docs only (one plan file). Checked against `a42a5461`: the radio labels in
`RiderRatingSheet.tsx:186` are the hardcoded English `${star} star(s)` on every language (10 of 15
names wrong for es and pt, as stated), the state is `accessibilityState.selected`, not `checked`,
`rider:ride.rate_stars_*` exists in es, en and pt with the plural forms, the `star()` helper in
`tripCompleteRating.screen.test.tsx:105` matches English only, and `driver:ride.rate_rider` exists in
all three locales. The plan says approval and device results are pending; nothing is claimed done.
No tests to run.

## #1741 `codex/tg-326-first-tap-plan-c20` (993f2669f4fd)

**OK.** Docs only. Checked against the base: the Earnings `ScrollView`
(`apps/driver/app/(tabs)/earnings.tsx:218`) and the Help `FlatList`
(`apps/client/app/profile/help.tsx:240`) have no `keyboardShouldPersistTaps`, while the shared
`Screen` scroll view already uses `handled` (`packages/ui/src/Screen.tsx:129`), so limiting the
change to those two lists is consistent. The RN 0.83.4 behaviour described for omitted / `handled`
/ `always` matches ScrollView. Both test files the plan names exist. Native checks are marked
pending. No tests to run.

## #1742 `codex/tg-328-support-reply-plan-c20` (928eaaefb984)

**OK.** Docs only. The behaviour table matches the base code: client `ticket-detail.tsx:77-78`
only calls `logger.warn`, driver `ticket-detail.tsx:75-76` only calls `console.warn`, both clear the
draft with `setMessageText('')` after the insert whatever was typed meanwhile, and web
`support/[ticketId]/page.tsx:86-92` clears first and restores the trimmed body on failure (which
overwrites a second draft). Review and implementation are stated as pending. No tests to run.

## #1743 `codex/tg-333-status-colors-c20` (4835b73cf57e)

**OK.** `packages/ui/src/StatusBadge.tsx` now uses the opaque `colors.<variant>.light/dark` pair
from `@tricigo/theme`, swapped in dark mode, with inline colors so the `Text` default class cannot
win; `neutral` keeps its old classes, as the plan scopes it out. No mobile caller passes a
background in `className`, so the inline `backgroundColor` overrides nothing in use. Admin uses its
own `StatusBadge` (domain/status), not this one. JS only, no native config or `app.json` change:
can ship by OTA. `statusBadgeContrast.screen.test.tsx`: 8/8 pass; on the base 6/8 fail (dark success
and dark warning already passed). `tsc --noEmit` clean in `packages/ui`, `apps/driver`,
`apps/client`.

## #1744 `codex/tg-329-error-navigation-c20` (803abd817b9a)

**OK.** Docs only. All eleven guard lines in the table were checked on `d18ddd4e` and each one
returns a bare `ErrorState` at the stated line, including the two special guards
(`client blocked-users:100` `error && !confirmed`, `driver vehicles:116` `error && !vehicles`).
The correction is stated as pending review. No tests to run.

## #1745 `codex/tg-338-scheduled-guides-c20` (6cf75fe79787)

**OK, one note.** Docs only (three help guides, the feature note, a plan). Compared with master:
`ScheduleRideRow` on the rider home and `ScheduleRideField` on `/book`, both behind
`scheduled_rides_enabled`; picker and field on Cuba's clock (`SCHEDULE_PICKER_TIME_ZONE`,
`scheduleFromField`); window 30 minutes to 7 days (`schedule.too_soon` / `too_far`); search opens
20 minutes before (00740 sets `scheduled_search_lead_min` to 20); `getScheduledRides` filters
`searching` + `scheduled_notified = false` with no client clock. Every bold label exists in
es/en/pt: `schedule.toggle`, `schedule.cuba_time`, `schedule.confirm` / `request_service`
("Programar…", "Schedule…", "Agendar…"), `schedule.cancel`, `schedule.open_live` ("Ver viaje"),
`schedule.cancel_unavailable`, `rides_history.title` ("Mis viajes"), `scheduled_rides`. Spanish
uses tú, no dashes as punctuation. Note, not blocking: "a partir de la versión 2.0.0" (and "the
2.0.0 app" in `docs/features/scheduled-rides.md:5`) is a release plan, not master: master's client
is `1.8.1` and the commit that added `ScheduleRideRow` (#1434) says it ships by OTA to 1.8.1. If an
OTA reaches 1.8.1 before 2.0.0 the guide undersells it; harmless for the user, but confirm the
release decision before publishing.

## #1747 `codex/tg-337-vehicle-errors-plan-c20` (3a02c45cd583)

**OK.** Docs only. Checked on `6f4e9bf2`: Add's `updateFields` (`add-vehicle.tsx:118`) and Edit's
inline `onChange` (`edit-vehicle.tsx:306`) change values only, errors are written only in submit
(`setErrors` at 133/146 and 156), signup's `validate` is at `vehicle-info.tsx:208` and `Input` gets
`error={errors.year}` with `onChangeText={setYear}`; `validateVehicleFields` is in
`VehicleFields.tsx:44`; all four test suites named exist. The plan does not claim a fix. No tests
to run.

## #1748 `codex/tg-325-reduced-motion-c20` (02af734ed810)

**OK.** Docs only. The versions quoted match `pnpm-lock.yaml` at `d18ddd4e`
(`@react-navigation/core` 7.16.1, `routers` 7.5.3, `expo-router` 55.0.12, `@gorhom/bottom-sheet`
5.2.8, `react-native-reanimated` 4.3.0), `verify-otp.tsx:44` has `usePreventRemove(loading, …)`,
and `DriverTripView.tsx:1039` passes `initialIndex={1}` to `DraggableSheet`. States explicitly that
no runtime change is made and device reproduction is pending. No tests to run.

## #1749 `codex/tg-340-blog-body-reflow-c20` (dbaffa9f01c7)

**OK.** Adds `className="blog-article-body"` only to the HTML-body branch of
`blog/[slug]/page.tsx` and a route CSS file (`img { max-width: 100%; height: auto }`,
`pre { white-space: pre-wrap }`); the text-block branch is unchanged, and importing a CSS file from
a route already has precedent (`track/share/[token]/page.tsx:14`). Web only, no app config.
`blogPostBody.test.tsx`: 8/8 pass; on the base the new case fails (1 failed, 7 passed).
`tsc --noEmit` clean in `apps/web`. Screenshots in the plan folder show only synthetic content.

## #1750 `codex/tg-343-stop-label-contrast-c20` (856ad4d66e00)

**OK.** `packages/ui/src/StopsList.tsx` swaps `ink.subtle` for `ink.secondary` on the stop label and
the completed address in dark mode only; light keeps `ink.subtle`, pending addresses keep
`ink.primary`, so completed and pending rows stay distinct. Only caller is
`apps/client/src/components/RideActiveView.tsx:1800`. JS only, no native config or `app.json`
change: can ship by OTA. `stopsList.screen.test.tsx`: 5/5 pass; on the base the dark case fails
(1 failed, 4 passed). `tsc --noEmit` clean in `packages/ui` and `apps/client`.

## #1751 `codex/tg-15-actions-menu-focus-c20` (915c139b3f77)

**OK.** `focusMenuItem` keeps `preventScroll: true` and scrolls only the menu (items are direct
children of the `position: fixed`, `overflow-y-auto` menu, so `parentElement` is the scroll box and
the item's offset parent); the window scroll listener ignores scrolls inside the menu, so it does
not close itself. Up and down math checked against the padding (`py-1`). Admin is web only.
`actionsMenuVisibility.screen.test.tsx`: 2/2 pass; on the base the scroll case fails (1 failed,
1 passed). With `panelApproveDestructive.screen.test.tsx` (other ActionsMenu suite): 27/27 pass.
`tsc --noEmit` clean in `apps/admin`.

## #1752 `codex/tg-10-guest-schedule-web-c20` (bf815a7c0418)

**OK.** Test only, for behaviour already on master (`book/page.tsx:1105-1116`: guest form hidden
when `scheduled`, contact cleared when the form hides, contact sent only while the form shows).
`bookRideRequested.screen.test.tsx`: 11/11 pass. There is no fix to revert, so sensitivity was
checked by mutation: removing the clearing effect at `page.tsx:1112` fails the second new case;
passing `scheduled: false` to `allowsGuestRide` fails both new cases. Name and phone are synthetic
(555 number). No `tsc` needed (test file only; the suite compiles under vitest).

## #1753 `codex/tg-342-driver-about-contrast-c20` (186eb1f637e7)

**OK.** `apps/driver/app/profile/about.tsx` paints the description card with `palette.bg.elev1`
and, in dark, `cubanDark.border`; in light both values equal the old ones (`#FFFFFF`, `#E2E8F0`),
so light is unchanged. JS only, no native config or `app.json` change: can ship by OTA.
`driverAboutContrast.screen.test.tsx`: 4/4 pass; on the base both saved-dark cases fail (2 failed,
2 passed). Existing About and header suites (`driverAbout`, `darkHeaders`, `profilePromises`):
26/26 pass. `tsc --noEmit` clean in `apps/driver`.

## #1754 `codex/tg-18-delivery-share-parity-c20` (94365c15a001)

**OK.** Test only. Compares `DeliveryShareButton`'s outgoing text (`web:track.delivery_share_message`)
with the rider app's `rider:delivery.otp_share_message` (the key `RideActiveView.tsx:1071` uses),
with `fallbackLng: []` so a missing locale cannot pass. `deliveryShareParity.screen.test.tsx`: 7/7
pass. No fix to revert; by mutation, dropping `{{otp}}` from the pt web message fails both pt cases,
and removing both the `busy` guard and `disabled={busy}` fails the second-tap case (removing only
the guard does not, because the disabled button already blocks the tap, which is fine).

## #1755 `codex/tg-344-current-step-c20` (3c75695eed88)

**OK.** `packages/ui/src/StatusStepper.tsx` adds `accessibilityState={{ selected: isCurrent }}` and
`aria-current="step"` to the label only; no visual change, no new control. Checked callers: the
driver onboarding `STEPS` keys (`personal`, `vehicle`, `documents`, `review`) match the
`currentStep` each screen passes, so exactly one label is marked on every real screen; an unknown
key marks none. JS only, no native config or `app.json` change: can ship by OTA.
`statusStepper.screen.test.tsx`: 3/3 pass; on the base all 3 fail. `tsc --noEmit` clean in
`packages/ui`, `apps/client`, `apps/driver`.

## #1756 `codex/tg-13-schedule-clock-c20` (19bfe57951c7)

**OK.** Test only, for `ScheduleRideRow` on master, which already reads `serverNowMs()` for the
default pickup and the minimum lead. `scheduleClock.screen.test.tsx`: 6/6 pass. No fix to revert;
by mutation, replacing `serverNowMs()` with `Date.now()` in `ScheduleRideRow.tsx` fails 4 of 6 (the
two that still pass are the boundary cases whose skew direction does not cross 30 minutes, which is
expected). Expected pickup `05:35Z` checked by hand: 04:32Z plus one hour, rounded up to 5 minutes.

## Not reviewed

None: all 16 PRs were reviewed. No BLOCK.
