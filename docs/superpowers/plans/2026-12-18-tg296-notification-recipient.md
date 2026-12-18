# TG-296 · Require an explicit recipient after editing a notification search

Plan approved by the owner and implemented on this branch (see Status). A QA
probe for TG-15 on fbbf4021 reproduced a stale selection in the individual
push form. No message was submitted. The potential impact is a message to
an unintended recipient. The evidence does not show a real delivery.

## Reproduction and evidence

Run the notification page with synthetic data in jsdom for operator,
admin and super admin. Choose the individual audience where required.
Enter a title and body. Search for Alfa and select the row. The selected
indicator should be visible and the button enabled. Begin each case with
a fresh draft. Stop before pressing Send.

| Next step | Current result in each role | Required result |
| --- | --- | --- |
| Type Beta without selecting its row | Selected, enabled | Unselected, disabled |
| Clear the search | Selected, enabled | Unselected, disabled |
| Type Beta and explicitly choose its row | Selected, enabled | Selected, enabled |
| Cancel and reopen, then restore only title and body | Unselected, disabled | Unselected, disabled |

Six expectations failed and six controls passed. The fake backend recorded
zero send calls and no methods other than GET and HEAD. This is a synthetic
DOM comparison with simplified styling, without a live session or device.

![Operator form states in the synthetic probe](2026-12-18-tg296-recipient.png)

## Cause and scope

In `apps/admin/src/app/notifications/page.tsx`, `handleUserSearch` changes
the text and results but keeps the previously chosen ID. The indicator,
button and `validateForm` depend on that ID. `handleSubmit` skips audience
confirmation for an individual and `handleSend` would pass the old ID
to `notificationService.sendAdminPush`. A delayed search can also replace
a newer list. Treat the latter as a risk to test separately.

Keep implementation confined to this page and its screen tests in
`apps/admin/src/screens/__tests__/`. The review classifier maps the page
and its admin and notification service imports to access and money. The
downstream send-push function also has dispatch and Edge Function rules.
Leave those services, the endpoint, role checks, database, history,
confirmation flow, delivery and error handling unchanged.

## Proposed change and acceptance

1. Add failing screen tests for both edits in all three roles. Verify the
   indicator disappears, the button disables and the existing required
   recipient check cannot pass until a result is selected. Re-typing the
   original label, including for two users with the same name, must never
   restore an ID automatically.
2. On every manual input change clear the selected ID and visible results
   synchronously. Keep the draft title and body. Only selecting a result
   can set an ID and its display label together.
3. Track the latest lookup with a request generation local to the form.
   Invalidate it for each edit, selection, audience change and close.
   Clear results on audience changes too. A late success or failure must
   leave newer results alone. A short query or a current failure leaves
   no selectable stale row. Verify slow Alfa after fast Beta, a failure
   after success, selection while a request is pending and cancel/reopen.
4. Keep operator restricted to a single individual. Check admin audience
   switches in both directions, preserve the group confirmation and
   confirm marketing has no access. Use a local spy only for any eventual
   payload assertion. No live push, accounts or writes.
5. Run notification screen, permission, type and locale checks. Request
   separate code review after plan approval and implementation. Rehearse
   with an isolated browser fixture before release. Roll back the page
   and tests together if selection regresses.

## Verification commands for the reviewer

Run from the repository root with the workspace dependencies installed.

```sh
sed -n '112,170p;328,390p;424,436p' apps/admin/src/app/notifications/page.tsx
printf '%s\n' apps/admin/src/app/notifications/page.tsx packages/api/src/services/admin.service.ts packages/api/src/services/notification.service.ts | node scripts/review-areas.mjs --stdin
(cd apps/admin && ../../node_modules/.bin/vitest run notificationHistory)
(cd packages/utils && ../../node_modules/.bin/vitest run adminPanelAccess)
```

On fbbf4021, the history suite passed 13 checks and the permission suite
passed 38. These existing suites do not detect the stale recipient. The
external probe and its red expectations remain separate from this plan.

## Status

Implemented on `claude/tg296-notification-recipient-1babzx`.

- `e847735` adds `apps/admin/src/screens/__tests__/notificationRecipient.screen.test.tsx`:
  25 cases with the real page in jsdom and local spies on `adminService.getUsers` and
  `notificationService.sendAdminPush`. On `de09cd5` with the page unchanged: 22 failed,
  3 passed (the three controls: operator limited to one person, group confirmation,
  marketing without access).
- `48af2b2` changes only `apps/admin/src/app/notifications/page.tsx`. Every manual edit of
  the search clears the chosen ID and the visible results; only a pick sets the ID and its
  label. A form-local search generation is bumped on each edit, pick, audience change and
  close, so late answers and failures are ignored. Audience changes also clear results.
- Green: the new suite, `notificationHistory` and `massSends` 73/73; `adminPanelAccess`
  38/38; admin `tsc --noEmit` clean; eslint with no errors (two warnings that predate
  this change); i18n parity clean. No new user text, so no new locale keys.

Still open: separate code review, and the browser check in the QA round before release.
