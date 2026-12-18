# TG-13 item 12 — Reading the rider notification inbox

## Plan

Start at `f9456756`. The existing [screen tests](../../../apps/client/src/screens/__tests__/notificationsInbox.screen.test.tsx) cover row icons. This pass checks list reads through the [inbox screen](../../../apps/client/app/notifications/index.tsx), its store and the [notification service](../../../packages/api/src/services/notification.service.ts).

1. Verify fictional rows against the selected rider, unread predicate, order and first page. Exercise both filter directions and empty results.
2. Check focus refresh, including recovery after an unavailable list and a changed unread set. Hold an older response while switching filters to test ordering.
3. Use isolated regressions and verify the original with focused tests, the full rider suite, types, lint, translations and the PR gate. For any reproducible defect, provide a correction plan and separate retest before changing application behavior.

The screen, auth store and service classify as access. Only test and documentation changes are in scope. No mark-read actions, push delivery, preferences, badges, ride navigation, live accounts or external requests.
