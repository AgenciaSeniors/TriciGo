# Notification inbox

The home bell in each mobile app is gated by `notification_center_enabled`
(00040). The website exposes a signed-in navigation link to `/notifications`.
The inbox lists account records. Seeing a row does not establish that the
phone received a push, and marking it read does not change device permissions.

- The three surfaces use `notificationService.getInboxNotifications`. They
  request 20 rows at a time, newest first, with the unread filter applied
  before pagination. The driver screen asks for the unread snapshot separately
  and can show a count larger than the number of rows loaded.
- Both apps support pulling to refresh and refreshing on focus. Opening an
  unread item attempts to mark it read. On mobile a failed read update does
  not prevent routing, and the rider app opens the notice without waiting for
  it, then reads the number for Home again. A support reply goes to the ticket. A chat message
  with a ride ID goes to the conversation before the generic ride route.
- Both apps draw the icon of a row with `@tricigo/ui/NotificationIcon`: one table
  over `NotificationType`, all in the brand orange on a soft orange box. The
  drawing and the title say what the notice is about, and support's answer has its
  own, which its data names. An unread row has a
  heavier title and a dot, so color is never the only sign.
- In the rider app, a list or a count asked for before a notice was marked as
  read is not used when it answers after: it would show that notice unread
  again. Neither is a count asked for before a notice arrived. It is asked for again (`askAfterReads`, `lib/notificationReads.ts`). Every
  read of the number on Home goes through `refreshHomeBadge`, in the same file:
  on opening Home, when a notice arrives, and after one or all are marked as read.
  The next page of the list starts after the last notice on screen (`before`), never
  after a count: new notices, or ones read meanwhile, would skip or hide others.
- `markAllAsRead` updates unread rows for the account, including rows outside
  the current page. It neither deletes the records nor changes push settings.

Test with synthetic rows only. Compare the first page and the count with 21
unread items, switch filters while the first request is still pending, open
a ticket and a chat, then verify all pages after marking everything read.
Test a failed update separately from navigation. Do not send a real push.
