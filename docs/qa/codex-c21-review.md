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
