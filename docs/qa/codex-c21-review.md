# Review of Codex pull requests, round c21

Reviewer: Claude (cross-model review). Read-only: no branch changed, nothing merged.
For each PR: head checked against the listed SHA, base = `git merge-base origin/master origin/<branch>`
(`513b6b3a` for #1758 to #1764, `29fcd6c8` for #1765 to #1773). Tests run with
`node ../../node_modules/vitest/vitest.mjs run <files>` from the app folder; "fail on base" means the
non-test files were reverted to the base (or the guarded code was mutated, for test-only PRs) and the
new tests were run again. `tsc --noEmit` run in every touched app.

## #1758 `codex/tg-10-native-guest-reset-c21` (head 399cde72057f, unchanged)

**OK.** Test-only (new screen test + plan). 24/24 pass. Removing the auto-reset `useEffect` in
`apps/client/src/components/GuestRideForm.tsx:21` makes 21/24 fail (the 3 eligible controls pass, as
intended). Client `tsc` clean. No app or native change.

## #1759 `codex/tg-345-web-legal-whitespace-c21` (head 9af3a95d86ed, unchanged)

**OK.** `useLegalCmsContent` now picks the preferred non-blank translation, then the other, then the
built-in page; strings are not trimmed. 19/19 pass in `legalPagesSsr.test.tsx`; with the hook reverted
to the base 8 fail. Web `tsc` clean. Note (not blocking): title and body fall back independently, so an
English reader with a readable `title_en` and a blank `body_en` gets an English heading over the
Spanish body. Acceptable, but worth a follow-up if the mobile readers pair them.

## #1760 `codex/tg-15-error-banner-reflow-c21` (head 5e4262cc21a3, unchanged)

**OK.** Only `AdminErrorBanner` layout classes plus not rendering the empty control row. 2/2 pass;
with the component reverted to the base both fail. Full admin suite 1089/1089 pass. Admin `tsc` clean.
The tests assert class names (jsdom cannot measure), the pixel evidence is in the plan screenshots,
which show only synthetic text. Pre-existing, out of scope: dismiss `aria-label="Dismiss error"` is
hardcoded English.

## #1761 `codex/tg-18-web-share-tabs-c21` (head 5f1a3588524c, unchanged)

**OK.** Test-only. `trackShare.screen.test.tsx` 24/24 pass. Mutations that fail the new tests:
reading `event.newValue` instead of storage in `apps/web/src/hooks/useTripShare.ts:53` (1 fails),
removing the `storage` listener (2 fail), removing `if (revoking) return` and `disabled={revoking}` in
`TripShareStatus.tsx` (retry test fails). Web `tsc` clean.

## #1762 `codex/tg-346-panel-guides-c21` (head 13ab8b31b194, unchanged)

**OK.** Compared each changed sentence with master code: `apps/admin/src/app/notifications/page.tsx`
(`handleUserSearch` clears `targetUserId` and results but not title/body; generation counter drops
late results; audience change and `closeCompose` clear the recipient; send button disabled while
`targetType === 'user' && !targetUserId`) and `apps/admin/src/app/wallet/page.tsx` (`openDecision`
starts with an empty reason, `confirmDecision` snapshots once and locks with `deciding`, only reject
passes the reason, dialog says the user will see it). Spanish uses tú, no dashes as punctuation, es/en/pt
changed in step. `notificationRecipient` + `walletRejectReason` 38/38 pass; `scripts/check-docs.mjs`
passes.

## #1763 `codex/tg-349-toast-width-c21` (head b8eaddb3718e, unchanged)

**OK.** One style line (`maxWidth: '100%'`) in `packages/ui/src/BrandToast.tsx` plus comments; 340 × 60
kept when it fits. `brandToast.screen.test.tsx` 23/23 pass; with `BrandToast.tsx` reverted to the base
the 4 new cases fail. Client and `packages/ui` `tsc` clean. JS only, no `app.json` or native change:
ships by OTA.

## #1764 `codex/tg-347-not-found-links-c21` (head c4544dafa5f8, unchanged)

**OK.** Both `+not-found.tsx` wrap the link in `Link asChild` + `Pressable` with `minHeight: 44`; rider
light text moves to `primary[700]`. Client 5/5 and driver 3/3 pass; with the screens reverted to the
base client fails 4/5 (3 height + light contrast) and driver 3/3. Client and driver `tsc` clean. JS
only, no `app.json`, plugin or dependency change: ships by OTA. Nit: the rider screen reads the scheme
from `nativewind` while the rest of the app uses `useThemeStore`; they are kept in sync by
`themeSync.ts`, and the `dark:` background on the same screen also comes from NativeWind, so the
colors agree.

## #1765 `codex/tg-350-book-error-plan-c21` (head d97973a64da1, unchanged)

**OK.** Plan only, says "No booking code changes" and claims nothing done. Matches master:
`apps/web/src/app/book/error.tsx` has the single `display: flex` row with no wrap and `1.5rem` padding;
`bookError.test.tsx` does not exist yet; `review-areas` classifies the file as dispatch as stated.
`bookWithoutWebGl.screen.test.tsx` 11/11 pass. Screenshots are synthetic.

## #1766 `codex/tg-32-read-recovery-c21` (head ce929b0f14a7, unchanged)

**BLOCK.** Behaviour described matches master (`missed-rides/page.tsx` settles list and coupon with
`Promise.allSettled`, retry calls `load()` with no contact; `drivers/[id]/page.tsx` separate contract
read with token, unavailable state hides generation; operator has `detail.full`, marketing gets the
read-only view and its guide is correctly untouched). `driverContractRead` + `missedRideReads` 36/36
pass, `check-docs` passes. Problem:

- `docs/help/panel/admin/operacion/conductores.en.md:24`, `.../conductores.pt.md:24`,
  `docs/help/panel/operador/operacion/conductores.en.md:24`, `.../conductores.pt.md:24`: these guides
  state at line 18 "This guide uses the Spanish panel labels" / "Este guia usa os nomes que aparecem no
  painel em espanhol", and every other label in them is Spanish (**Marcar revisada**, **Quitar
  pausa**). The new line names the button **Try again** / **Tentar de novo**, which is the en/pt
  catalog value. A reader following the guide on the Spanish panel looks for a button that is not
  there. Fix: write **Reintentar** in those four lines (`drivers.contract_retry` in es). The
  `sin-conductor.*` guides are fine: they do not declare Spanish labels and use the catalog label of
  their own language (**Reload the coupon**, **Recarregar o cupom**).

## #1767 `codex/tg-336-blocked-touch-plan-c21` (head 50e69b3ec17a, unchanged)

**OK.** Plan only, claims nothing done. Checked against master: both Pressables in
`apps/client/app/profile/blocked-users.tsx` (inline Retry at line 122, Unblock at line 159) have only
`ml-2` and `hitSlop={8}`, no padding or min height; `bodySmall` is `text-sm` = 1.25rem line at
`inlineRem = 14` → 17.5 dp, `ml-2` → 7 dp, as written; pt `retry` is "Tentar novamente". Controls
`blockedListRefresh` + `blockedUsers` 12/12 pass.

## #1768 `codex/tg-330-rating-viewport-c21` (head d4465ca67bd0, unchanged)

**OK.** Plan only, says no product code changes. Matches master: in `RideCompleteView.tsx` the skip
action appears only after a star is chosen (`hasDriver && !!selectedRating && !hasSubmitted`, line
545), which is what grows the `ride-complete-actions` footer; the first tag is preselected on a rating
(lines 258 to 267); flag `categorized_ratings_enabled`; tab bar is `60 + insets.bottom` in
`(tabs)/_layout.tsx`. #1645 and #1474 are still open, as the plan assumes.

## #1769 `codex/tg-18-recipient-unavailable-c21` (head 9007249cf865, unchanged)

**OK.** Test-only. `trackShareLateAnswer.screen.test.tsx` 10/10 pass. Mutations in
`apps/web/src/app/track/share/[token]/page.tsx`: render the ride when `error` is set (line 260
`if (error || !ride)` → `if (!ride)`) fails the late-answer test; swapping the two error messages fails
all 3 new tests. Web `tsc` clean. Not covered and worth a ticket (pre-existing, not introduced): after
a refresh finds no ride, `ride` stays set, so the 3 s `get_shared_trip_state` poll keeps running behind
the error screen; and a transient failure of a later full read replaces a visible ride with "Error al
cargar el viaje".

## #1770 `codex/tg-351-recipient-language-c21` (head 506ab2b507c0, unchanged)

**OK.** Plan only, claims no fix. Diagnosis matches master: `fetchRide` stores
`setError(t('track.invalid_link'))` / `setError(t('track.error_loading'))` with the `t` captured when the
request started (page.tsx lines 138 and 141), while the home link is translated at render, so a late
first reply puts the old language back. Proposed fix (store the kind, translate at render) is the right
one.

## #1771 `codex/tg-352-confirm-dialog-layout-c21` (head 34f5090412f2, unchanged)

**BLOCK.** Styles only in `apps/web/src/components/ConfirmDialog.tsx`, handlers, role, order and focus
untouched. `confirmDialogLayout.test.tsx` + existing dialog suites 16/16 pass; with the component
reverted to the base the 2 new tests fail. Web `tsc` clean. Problem, outside the stated scope
("enlarged text"):

- `apps/web/src/components/ConfirmDialog.tsx:80` `flex: '1 1 8rem'`: at a 320 px window with the
  normal 16 px root, content width is 320 − 2·min(1rem, 4vmin) − 2·min(1.5rem, 6vmin) = 256 px, and
  two 128 px bases plus the 12 px gap need 268 px, so the row now wraps and Confirm drops under
  Cancel at normal text size. Checked in Chromium with the same styles: 320 px → two rows, 360 px →
  one row. On the base both buttons sit side by side at 320 px. The plan's 320 × 568 / 16 px row
  reports "0/6 failures" and does not mention this layout change.
- Fix: use `flex: '1 1 6rem'` (2·96 + 12 = 204 px fits 256 px at normal size; at a 32 px root each base
  is 192 px, so the row still wraps when text is doubled, which is the fix), update
  `apps/web/src/__tests__/confirmDialogLayout.test.tsx:27` to `'6rem'`, and add the 320 px normal-size
  capture to the plan.

## #1772 `codex/tg-335-settings-switch-hints-c21` (head 89566ee429bc, unchanged)

**OK.** Plan only, implementation pending. The cited lines in `apps/client/app/profile/settings.tsx`
(342 to 348, 396 to 398, 408 to 414, 436 to 444) show subtitles next to `Switch` controls with a label
and no `accessibilityHint`; `packages/ui/src/Switch.tsx:57` forwards a hint. #1716 merged to master
during this review (07:01 UTC); it only adds `accessibilityHint={subtitle}` to the row Pressable in
`ProfileRow.tsx`, so the switch rows still lack hints and the plan stays valid on current master.
`settings.screen.test.tsx` 28/28 pass.

## #1773 `codex/tg-327-saved-sheet-plan-c21` (head 80d032b672b2, unchanged)

**OK.** Plan only, says "No verdict or code changes". Matches master: `saved-locations.tsx:306` mounts
`BottomSheet` directly with no outer `ScrollView`; `packages/ui/src/BottomSheet.tsx:67` sets
`behavior` only on iOS and line 86 caps at `maxHeight: '88%'`; the only vertical `ScrollView` is the
results list in `AddressSearchInput.tsx:1116`. None of these files changed on master after the base
(#1713 did not touch them). The 5 control suites 39/39 pass, the count the plan gives.

## Summary

| PR | Verdict |
| --- | --- |
| #1758 | OK |
| #1759 | OK |
| #1760 | OK |
| #1761 | OK |
| #1762 | OK |
| #1763 | OK (OTA) |
| #1764 | OK (OTA) |
| #1765 | OK |
| #1766 | BLOCK: en/pt `conductores` guides name **Try again** / **Tentar de novo** where the guide promises Spanish labels |
| #1767 | OK |
| #1768 | OK |
| #1769 | OK |
| #1770 | OK |
| #1771 | BLOCK: `flex-basis: 8rem` wraps the buttons at 320 px with normal text |
| #1772 | OK |
| #1773 | OK |

All 16 heads matched the listed SHAs at the start and again after master moved during the review.
No app PR changes `app.json`, config plugins or native dependencies.
