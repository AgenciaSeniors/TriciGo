# Editing existing CMS pages

The `/content` panel route is for admin and super admin. Neither
marketing nor operations has this editor. Marketing can use the
[blog and announcements](panel-posts.md) instead. No separate page
switch is involved.

The page filters the `cms_content` rows to `terms` and `privacy` after
loading them in slug order. The heading still mentions FAQ. Even if
the service returns the old `faq` row, it has no editor. Migration 00790
removes that row. The apps use translated Help keys and the web support
page uses `apps/web/src/lib/support-faq.ts`.

Edit copies the Spanish and English titles and bodies into the form. Cancel leaves
the row unchanged. Save submits all four values for that slug, with no
draft or separate publication action. Compare both languages against
the approved text first. The form has no Portuguese field.

`cmsService.updateContent` takes the editor ID from the current session.
A missing user or zero updated rows is an error. After a successful
update it attempts to record `update_cms_content` in `admin_actions`.
The screen reloads the list. Reopen the item to check the saved values.

## Questions of the driver's Help

`/content/driver-faqs` edits `support_faqs` (00800), for admin and super
admin. A question has a fixed key, its text in Spanish, English and
Portuguese, up to eight other ways to ask it (Spanish, for the assistant),
an order and a published mark. Publishing needs the three languages.

`supportFaqService.save` sends the revision that the editor opened. If
somebody saved in between, `admin_save_support_faq` changes nothing and
answers `faq_changed`; the page shows both texts and the editor chooses. Every
save leaves a `save_support_faq` row in `admin_actions`. The driver app reads
the published rows, and the [assistant](driver-assistant.md) quotes them as its
official text, so a correction works from the next question.

## Before changing terms

Migration 00275 synchronized the terms and privacy text. Migration 00788
(TG-128) later rewrote several sentences and the date of both, in Spanish
and English. The Romanian annex still carries the text of 2026-05-30
(`TERMS_RO_BASED_ON`). Both apps
and the web read those slugs. Only the terms editor associates the
contract reminder with the save button. The reminder is advisory.
Saving neither updates the Romanian text nor requests renewed acceptance.
Arrange legal review and a new acceptance flow for material changes
before publishing them.

The driver contract (00405) uses the Spanish terms read from
`cms_content` and a separate Romanian annex. Coordinate changes to
`TERMS_RO_BODY` and `TERMS_RO_BASED_ON` in
`supabase/functions/_shared/driver-contract.ts` with the release of
`generate-driver-contract`. Verify both rendered documents against
the approved text in a test environment.

For an offline check, run the following command from the repository root.

```sh
(cd apps/admin && ../../node_modules/.bin/vitest run --maxWorkers=1 settingsCleanup.screen termsReminder.screen)
```

Include a legacy FAQ row in the synthetic list. Only legal pages should
have edit controls. Check that cancelling terms removes the reminder
and opening privacy does not bring it back in any supported locale.
