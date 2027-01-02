# TG-12 · Driver inbox when only the count succeeds

Use the existing driver inbox failure harness on f9456756. Simulate the
list and count separately. Never deliver push messages or use a live account.

1. Keep a successful empty read as a control. Return HTTP 503 for the list
   with a successful count of one. Repeat with a successful count of zero.
   Capture the visible state before refreshing, including the empty text,
   badge and any guidance about unseen messages.
2. Verify that manual refresh can replace a failed page with a successful
   read. Recheck the visible message, account count and stored page. Confirm
   the new checks catch a broken refresh in an isolated copy.
3. Keep any failing state assertion as a reproducible case for independent
   access review. Do not edit the route, shared service, count, store or
   passenger inbox. Run the driver checks. Device and push checks stay open.

## TG-223 reproduction

On 2026-12-18 at 15:22 UTC the real driver notification route and
service ran under the Linux screen harness with synthetic replies.
The unread query succeeded independently of both initial list calls
(mount and focus). Each list call returned HTTP 503.

| Successful count | Visible before retry | Visible after retry |
| --- | --- | --- |
| One | Unread badge, scroll hint and “Sin notificaciones” together | Unread row, no scroll hint |
| Zero | “Sin notificaciones” | Read row |

![Synthetic driver inbox text before retry](./2026-12-18-tg12-inbox-read-status.png)

For a red check, insert this assertion immediately before
`const beforeRefresh = attempts` in the two recovery cases in
`apps/driver/src/screens/__tests__/notificationFailures.screen.test.tsx`.

```ts
expect.soft(screenText()).not.toContain('Sin notificaciones');
```

From `apps/driver`, run
`../../node_modules/.bin/vitest run --maxWorkers=1 notificationFailures.screen`.
Both probes failed alongside four passing controls in two independent
runs. The soft check allows the rest of the test to exercise recovery.
An isolated mutation skipping refresh for an empty list broke both
recovery cases. The unchanged screen passes all six tests. Compare
request counts relative to the start of refresh so the tests do not
require duplicate initial requests.

## Proposed correction for access review

In `apps/driver/app/notifications/index.tsx` the list rejection only logs
an error. The loading flag clears and the empty component renders, even
if the independent unread total is positive.

- Distinguish the first page failing from a confirmed empty page. Show a
  localized error and retry control. Keep pull to refresh. Suppress the
  scroll hint until the page succeeds. A successful unread count of zero
  says nothing about the presence of read notifications.
- Scope the state to the current session, filter and latest inbox request.
  Preserve the independent count. A late failure must not replace a newer
  successful result. Never restore rows belonging to a previous session.
- Retain confirmed rows during a failed refresh of the same view. Keep a
  pagination failure separate from the initial error. Clear the error on
  successful retry. Leave count failures and read actions independent.
- Promote the two failing assertions with the fix. Verify retry by button
  and gesture, a real empty response, delayed replies, filter changes and
  a session change. Check Spanish, English and Portuguese on Android and
  iOS. These captures establish DOM text only. The personal cross-review
  runner was unavailable and this proposal remains pending access review.
