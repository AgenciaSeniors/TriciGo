# TG-142 · Romanian contract reminder

## Scope

[D14](https://edua56621636.atlassian.net/browse/TG-142?focusedCommentId=13317)
calls for a reminder when editing terms. The admin legal editor handles two
slugs in the same component. Only the terms form needs this notice.
Keep the reminder next to the save controls and associate it with the save
button so a keyboard or screen reader user encounters it before submitting.
Use the panel language, independent of the two document body languages.

## Delivery and acceptance

1. Render the actual content page against synthetic terms and privacy rows
   in Spanish, English and Portuguese. Before the change the button has no
   reminder. Exercise the terms editor and then switch to privacy.
2. Add one admin message per language and render it only for the terms slug.
   Check native button semantics, reading order and the description link.
   Canceling or switching documents must leave no reminder or data writes.
3. Keep the existing save behavior. Do not edit a legal document, trigger
   notifications or change the CMS service. Announcement destinations,
   permissions and campaign controls are separate work.

## Verification commands for the reviewer

```sh
(cd apps/admin && ../../node_modules/.bin/vitest run --maxWorkers=1 termsReminder.screen settingsCleanup.screen contentEditors.screen)
(cd apps/admin && ../../node_modules/.bin/tsc --noEmit --incremental false)
node scripts/check-i18n-parity.mjs
node scripts/review-areas.mjs --base origin/master
```

Before release, verify wrapping on a narrow screen and speech output in an
authorized test session. DOM tests establish the association only.
