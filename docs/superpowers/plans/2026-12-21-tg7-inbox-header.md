# TG-7 · Inbox header spacing in both apps

## Goal and scope

Follow [D26](https://edua56621636.atlassian.net/browse/TG-104?focusedCommentId=13324)
for the [reported missing margin](https://edua56621636.atlassian.net/browse/TG-104?focusedCommentId=13509).
The back button must start 20 pt inside the horizontal safe area and
the header **row** 14 pt below its top edge. The title may wrap. Keep
44 pt for Back and leave the inbox list full width.

This is a plan for `apps/client/app/notifications/index.tsx` and
`apps/driver/app/notifications/index.tsx`, with separate
`src/screens/__tests__/notificationMargins.screen.test.tsx` files in each
app. Keep the shared header, theme, stores, navigation, analytics, push,
read markers and permissions unchanged. No changes to Contacts.

## Findings and dependencies

At 757db753 both routes render Screen with padded disabled, then a
ScreenHeader directly inside it. The rider has one header, the driver
two (initial placeholder and content). None supplies the page insets.
Increasing shared padding in [#1609](https://github.com/AgenciaSeniors/TriciGo/pull/1609)
cannot reach them. It does reach the rider's padded trusted contacts screen.

Isolated full-screen probes used local fake responses, the screen-test
class recorder and brand-layout helpers from 4e4dc46e. Insets were 0 or
47 at the top, 34 at the bottom. Each inbox was read while waiting, then
with an empty list or one unread item. Values below are left margin and
row top after subtracting the safe area, in points.

| Tree | Rider inbox | Driver inbox | Rider Contacts |
| --- | --- | --- | --- |
| 757db753 | 0 / 0 | 0 / 0 | 14 / 14 |
| Same plus #1609 shared packages | 0 / 0 | 0 / 0 | 20 / 14 |
| Same plus TG-223 at 65969a3e | unchanged route | 0 / 0 | unchanged route |

All eight inbox cases missed D26 both on master and with #1609. Both
Contacts cases met it with #1609, including the description and the
full-width Add button. This does not resolve the device report. Recheck
Contacts on the integrated build before deciding on another fix.

The separate [TG-223 candidate](https://github.com/AgenciaSeniors/TriciGo/commit/65969a3eb8a31f4103a3e44038c717d942719c9b)
removes the driver's early return and keeps one header. The same four
driver probes still missed D26. Coordinate with the owner of TG-223 and
check its actual head before editing that route. Do not bring back the
removed branch. Keep [#1616](https://github.com/AgenciaSeniors/TriciGo/pull/1616)
and its retry assertions separate.

## Steps after review

1. Check for new reservations and the current states of #1609 and TG-223.
   Target the integrated shared components. Add the two test files first.
   Reuse the isolated inbox setups from notificationsInboxStates and
   notificationFailures, including the independent unread count handler.
   Delay a read until after measuring the initial header. Verify the same
   offsets after release, on an error, after retry and after filtering.
   Use recordClassNames on the React Native mock, sideMargin on the localized
   Back button and headerTop for the row. The latter should equal the device
   top inset plus 14. Assert a single Back action after every transition.
2. Keep the existing unpadded Screen. Wrap only the header in a View with
   inline paddingHorizontal set to SCREEN_GUTTER and paddingTop set to
   SCREEN_HEADER_TOP from #1609. Do not add a second safe-area inset,
   move the tabs into the wrapper or pad the list. Cover every remaining
   driver header. Use the shared onLight option only if the driver still
   paints a fixed light surface. Check title and arrow against the actual
   page in both saved themes.
3. Keep the existing mark-all predicate for each app. The driver also
   consults the unread count. Make the action a wrapping, accessible
   row below the title with the same gutter when visible. An unconstrained
   action next to the title can crowd it, particularly with the Portuguese
   label and enlarged text. Keep the existing press handlers, one control
   and one request per tap. Verify the no-unread state adds no empty row.
4. In both apps test a read that outlives a session change, a page failure
   and an unread-count failure. A new account must never see the old
   account's mark-all action or send a write for it. Distinguish any
   baseline issue from a layout regression. Preserve filter switching,
   retry, pagination, back navigation, and opening the selected notice.
5. Compare before and after on a small Android and iPhone with light and
   dark themes at 320 and 360 pt where available, text at 100% and 200%,
   es/en/pt, and a nonzero safe area. Capture loading and populated views.
   Require readable text without truncation, one visible action and an
   accessible final row. Synthetic readings do not establish native fit.

## Verification commands for the reviewer

Run at the repository root with workspace dependencies. On the reference
tree the existing controls passed 35 rider and 18 driver tests.

```sh
printf '%s\n' apps/client/app/notifications/index.tsx apps/driver/app/notifications/index.tsx packages/api/src/services/notification.service.ts apps/driver/src/services/unreadSnapshot.ts | node scripts/review-areas.mjs --stdin
grep -nE '<Screen |<ScreenHeader|handleMarkAllRead' apps/client/app/notifications/index.tsx apps/driver/app/notifications/index.tsx
grep -nE '<Screen |<ScreenHeader|trusted_contacts.desc' apps/client/app/profile/trusted-contacts.tsx
(cd apps/client && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 notificationsInbox trustedContacts)
(cd apps/driver && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 notificationFailures notificationInboxOwner notificationsDates)
```

## What was built

Only the rider app: the driver inbox is being changed in another branch (#2034).
«Marcar todo leído» left the header for the line of the filters, because beside
the title neither fitted at 360 dp. The same change makes the inbox belong to
one account: a list, a count or a mark answered after the account changed is
dropped.

## Plan review

Not done: the opposite-model runner is not available in the cloud session that
built it. The `reviewer-access` agent read the code, and what it found is fixed
with a test. The cross-review of the code stays pending in the pull request.
