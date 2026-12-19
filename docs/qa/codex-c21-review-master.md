# Review of Codex pull requests c21 (from master)

Reviewer: Claude, read only. Master at `6034b4b`. Every head matched the one listed in the request. Base for each PR is `git merge-base origin/master origin/<branch>` (`513b6b3a` for #1758 to #1764, `29fcd6c8` for #1765 to #1773). "Fails on base" means: non-test files reverted to the base, new tests run, then restored.

## #1758 `codex/tg-10-native-guest-reset-c21` (399cde72057f): OK

Test only, no app change. Checked the cases against `NativeGuestRideForm` (`GuestRideForm.tsx:21`, the automatic reset). 24/24 pass. Nothing to revert on base, so I deleted the reset effect instead: 21 of 24 fail and the 3 controls pass, as the plan says. `tsc` client clean.

## #1759 `codex/tg-345-web-legal-whitespace-c21` (9af3a95d86ed): OK

`useLegalCmsContent` now falls back to the other language when the preferred CMS field is blank or only whitespace, the same rule as `apps/client/src/components/profile/LegalDocument.tsx:51-54`. Terms and privacy only use the hook through `cmsBody ? CmsLegalPage : built-in`, so a blank pair still reaches the built-in text. Title and body can come from different languages when only one Spanish field is blank, which is also what the mobile reader does. `legalPagesSsr.test.tsx` 19/19 pass; the 8 new cases fail on base. `tsc` web clean. Web only, no OTA question.

## #1760 `codex/tg-15-error-banner-reflow-c21` (5e4262cc21a3): OK

Layout only in `AdminErrorBanner.tsx` (wrap, `min-w-0`, `overflow-wrap:anywhere`, no empty control row when there are no buttons). Click handlers unchanged. The test asserts class names (jsdom cannot measure), so it guards the change but not the real width; the plan's browser check covers that. 2/2 pass; both fail on base. `tsc` admin clean.

## #1761 `codex/tg-18-web-share-tabs-c21` (5f1a3588524c): OK

Test only. `useTripShare.ts:52-55` rereads storage on every event and filters by key, which is what the new cases check. 24/24 pass. Mutation (trust `event.newValue` and ignore the key): the two new cross-tab cases fail. `tsc` web clean.

## #1762 `codex/tg-346-panel-guides-c21` (13ab8b31b194): BLOCK

The notification recipient text matches master (`notifications/page.tsx:116-158`, `:345-350`: typing, clearing or changing audience clears `targetUserId`; generation drops late results). The wallet text about the dialog matches `wallet/page.tsx:66-103`. One claim is false:

- `docs/help/panel/admin/saldo/billeteras.es.md:16` "La persona lo verá." (and `.en.md:16` "The requester will see the reason.", `.pt.md:16` "A pessoa verá o motivo."). On master the reason is only written to `wallet_recharge_requests.rejection_reason` (`packages/api/src/services/admin.service.ts:2258-2266`). No app, web page, notification, trigger or Edge Function reads it: `walletService.getRechargeRequests` has no caller in `apps/`, and no trigger exists on that table. An admin who believes the reason reaches the person will not contact them.
- Fix: replace the sentence with "El motivo queda guardado en la solicitud; la persona no recibe ningún aviso del rechazo." (en: "The reason is stored on the request; the person gets no notice of the rejection." pt: "O motivo fica salvo no pedido; a pessoa não recebe aviso da rejeição.") Or drop it.

`node scripts/check-docs.mjs` passes on the branch.

## #1763 `codex/tg-349-toast-width-c21` (b8eaddb3718e): OK

One style line in `packages/ui/src/BrandToast.tsx` (`maxWidth: '100%'` on the 340 px box) plus comments. Colors, press target and text cut unchanged. `brandToast.screen.test.tsx` 23/23 pass; the 4 new cases fail on base. `tsc` client and ui clean. JS only, no native config or `app.json` change: ships by OTA.

## #1764 `codex/tg-347-not-found-links-c21` (c4544dafa5f8): OK

Both `+not-found.tsx` wrap the link in `Link asChild` + `Pressable` with an object style (`minHeight: 44`), not a style function, so the iOS layout issue in CLAUDE.md does not apply. The rider text gets an inline color (primary-700 light, primary-500 dark), which wins over the NativeWind class. Destination `/(tabs)` kept. Client 5/5 and driver 3/3 pass; on base 4/5 and 3/3 fail (the dark contrast case passes on base, as expected). `pressableShape` and `untranslatedText` in both apps pass. `tsc` client and driver clean. No native config or `app.json` change: ships by OTA.

## #1765 `codex/tg-350-book-error-plan-c21` (d97973a64da1): OK

Plan only, marked pending cross-plan review. Checked against master `apps/web/src/app/book/error.tsx`: one non-wrapping flex row with two padded buttons, imports only React and the web i18n, and `review-areas` lists it as dispatch, all as the plan says. It claims nothing done.

## #1766 `codex/tg-32-read-recovery-c21` (ce929b0f14a7): BLOCK

The behavior described matches master (`drivers/[id]/page.tsx:246-264`, `:1025-1036`; `missed-rides/page.tsx:61-80`, `:314-326`, `Promise.allSettled`). One label is wrong in four files:

- `docs/help/panel/admin/operacion/conductores.en.md:24` and `docs/help/panel/operador/operacion/conductores.en.md:24` say **Try again**; the `.pt.md:24` files say **Tentar de novo**. Line 18 of the same files says the guide uses the Spanish panel labels, and the panel only loads Spanish (`initAdminI18n`, `lng: 'es'`). The button reads **Reintentar** (`drivers.contract_retry`). A reader searching for "Try again" or "Tentar de novo" finds nothing.
- Fix: use **Reintentar** in the en and pt contract lines, as the rest of those guides do. (The `sin-conductor` guides already use translated labels throughout and have no Spanish-labels line, so they are consistent with themselves.)

`node scripts/check-docs.mjs` passes on the branch.

## #1767 `codex/tg-336-blocked-touch-plan-c21` (50e69b3ec17a): OK

Plan only, pending review. Checked `apps/client/app/profile/blocked-users.tsx:117-171` on master: both Pressables are `ml-2`, `hitSlop={8}`, a single `bodySmall` label, no height or padding, as described; labels match es/en/pt. Out of scope but worth adding to the plan: both labels use `colors.primary[500]` on a white card, 3.3:1 for small text.

## #1768 `codex/tg-330-rating-viewport-c21` (d4465ca67bd0): OK

Plan only, pending review, no code. Checked on master: `ride-complete-actions` testID (`RideCompleteView.tsx:1036`), the `categorized_ratings_enabled` flag, the first tag preselected per band (`:258-267`), the 60 px tab bar (`(tabs)/_layout.tsx:35`), and that #1645 and #1474 are open and unmerged.

## #1769 `codex/tg-18-recipient-unavailable-c21` (9007249cf865): OK

Test only. The three new cases match `track/share/[token]/page.tsx:122-145` (empty read, `invalid_link`; thrown read, `error_loading`) and the error state at `:259-269`. `trackShareLateAnswer.screen.test.tsx` 10/10 pass; no product file to revert. `tsc` web clean.

## #1770 `codex/tg-351-recipient-language-c21` (506ab2b507c0): OK

Plan only, pending review. The diagnosis is right on master: `fetchRide` stores an already translated string with `setError(t(...))` (`page.tsx:138`, `:141`), so a reply that arrives after the language change keeps the old language, while the home link is translated at render. The proposed fix (store the kind, translate at render) is the right one.

## #1771 `codex/tg-352-confirm-dialog-layout-c21` (34f5090412f2): OK

Style only in `ConfirmDialog.tsx`: the panel scrolls (`maxHeight: 100%`, `overflowY: auto`), the action row wraps, padding shrinks with the viewport. DOM order, initial focus on Cancel, handlers and colors unchanged. `confirmDialogLayout.test.tsx` 2/2 (fail on base), `textContrast.test.ts` 49/49, existing `confirmDialog.screen.test.tsx` 5/5. `tsc` web clean. The new test only reads inline style values; the real clipping is covered by the plan's browser matrix.

## #1772 `codex/tg-335-settings-switch-hints-c21` (89566ee429bc): OK

Plan only, pending review. Checked on master: in `apps/client/app/profile/settings.tsx` the four Switches at 342-348, 396-398, 408-414 and 436-444 have subtitles but no `accessibilityHint`; `packages/ui/src/Switch.tsx:31,57` forwards one; #1716 is open and unmerged. Line numbers and keys match.

## #1773 `codex/tg-327-saved-sheet-plan-c21` (80d032b672b2): OK

Plan only, pending access review. Checked on master: the editor mounts `BottomSheet` directly (`saved-locations.tsx:306`), `BottomSheet.tsx:67` avoids the keyboard only on iOS and `:86` caps the sheet at 88%; the referenced TG-311 plan exists. It claims nothing done.

## Summary

BLOCK: #1762 (help says the requester sees the rejection reason; nothing shows it), #1766 (en and pt contract lines use translated labels in guides that say they use the Spanish ones). All other PRs OK. None of the fix PRs (#1759, #1760, #1763, #1764, #1771) touches native config or `app.json`; the two app ones (#1763, #1764) can ship by OTA. All 16 reviewed.
