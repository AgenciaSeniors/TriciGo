# Manual notices and saved notifications

The sidebar opens `/notifications` from the content group. The page and
`packages/utils/src/adminPanelAccess.ts` give admins and super admins
both `push.one` and `push.broadcast`. Operators have only `push.one`.
Marketing cannot open this route. Other screens have separate rules.
The feature has no rollout flag.

## Before sending

An individual send starts directly. The search uses `adminService.getUsers`
after two characters and shows up to ten results. Selecting a row stores
its ID. Editing or clearing the query removes the ID and the results
but preserves the draft message. The search generation discards late results.
Changing audiences or canceling also clears the recipient. Even if the
text matches the original name, check the phone and pick the row again.
The operator path accepts one
recipient in the announcement category with no custom data. Check
`supabase/functions/_shared/panel-roles.ts` and migration 00673.

For groups, `AudienceConfirmModal` requests a count before confirmation.
A pending count or zero blocks confirmation. A failed count displays a
warning and permits confirmation. In `notification.service.ts`,
`countAdminPush` and `sendAdminPush` each resolve the audience at the
time of the call. They page through devices with a push token, apply the
selected role filter and count distinct accounts. The list can change.
The service submits batches of up to 300 accounts. The `send-push`
function applies the promotions preference for announcements. An
interrupted send may already have reached some devices. Repeating it
can duplicate notifications.

## Interpreting the records

- The manual log reads the 50 newest `notification_log` rows. Device
  counts reflect accepted Expo tickets. One person can have several
  devices. The function logs operator sends and the service logs admin
  sends. Logging can fail independently of delivery.
- The admin inbox reads saved `notifications` and read flags. A saved
  notice can exist even without a push token. The daily count and type
  distribution use the current Cuban calendar date. The unread count
  spans all dates. A failed statistics read leaves figures unavailable.

For a local recheck, review the synthetic cases in
`massSends.screen.test.tsx` and `notificationHistory.screen.test.tsx`.
The role cases in `notificationRecipient.screen.test.tsx` cover edits,
stale responses, cancellation and audience changes with mocked services.
Check that sending stays disabled until a fresh selection.
