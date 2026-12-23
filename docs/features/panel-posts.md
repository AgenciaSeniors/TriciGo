# Blog publication and home announcements

Admin and super admin can open both editors. Marketing can also use
`/blog` and `/announcements` under 00642. Operators cannot. Neither
route has a dedicated feature switch. Only administrators have the
separate [legal page editor](panel-content.md).

## Blog

A new post starts as an unpublished draft. Saving an edit to a live
post preserves its publication state. Publish sets `published_at`
and makes the post available to [readers](blog.md). Unpublish clears
that timestamp and returns it to draft. A draft has no manual notify
action. Check the slug and both languages before publishing.

## Home announcements

Migration 00237 introduced `home_announcements`. The editor starts with
an inactive card. It requires a nonblank Spanish title. The button
destination is a list: "Sin botón" or one of `ANNOUNCEMENT_CTA_TARGETS`
(TG-142, D14). A destination saved before that is not on the list (an
outside link, another route) appears as the current one, and an edit sends
`cta_url` and `cta_label_es` only if it changed them. Its date fields use
Havana time.
The notification action requires an active card in its open time
window. The panel checks again at confirmation. A future start does
not schedule a push.

At master fa0d993e the edit payload sets `city_id` to null. Until the
TG-174 fix is verified, avoid editing city-specific cards. The card
audience and notification recipients are separate concerns.
`broadcastToActiveUsers` calls `activePushUserIds()` without a city
filter. The target count is not a delivery receipt.

## Notifications

See 00380 and 00381 for categories and publication fields. Selecting
`notify_on_publish` can offer a confirmation on publication or
activation if `notified_at` is unset. It does not send by itself.
The blog prefers Spanish and falls back to English for each missing
notification field. Announcements use Spanish. A partial send can reach
some recipients. The timestamp update can fail after a successful
broadcast. Check for prior deliveries before considering another send.
