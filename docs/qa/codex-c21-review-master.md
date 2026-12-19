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
