# Editing existing CMS pages

The `/content` panel route is for admin and super admin. Neither
marketing nor operations has this editor. Marketing can use the
[blog and announcements](panel-posts.md) instead. No separate page
switch is involved.

The page lists existing `cms_content` rows ordered by slug. Edit copies
the Spanish and English titles and bodies into the form. Cancel leaves
the row unchanged. Save submits all four values for that slug, with no
draft or separate publication action. Compare both languages against
the approved text first. The form has no Portuguese field.

`cmsService.updateContent` takes the editor ID from the current session.
A missing user or zero updated rows is an error. After a successful
update it attempts to record `update_cms_content` in `admin_actions`.
The screen reloads the list. Reopen the item to check the saved values.

Migration 00275 synchronized the terms and privacy text. Both apps
and the web have readers for those slugs. Review the driver contract
dependency in 00405 before a legal change. The rider app uses translated
FAQ keys in its Help screen, so editing the FAQ row alone does not
change those questions.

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
