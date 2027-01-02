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

The editor has no city field. Creating a card sets `city_id: null`
(all cities). Since #1648 the edit payload omits `city_id`. The service
passes the patch through, so a city change made while the editor was
open survives the save. Editing cannot restore a previously lost city.

A card that still carries a city is shown to nobody. The rider app home
and the web booking page (`/book`, signed-in people) call
`announcementService.getActive(null, 6)`, which returns only rows with
`city_id IS NULL`. Do not use one for a local message.

The driver app shows no announcement cards, while the push also goes to
drivers: `get_active_push_user_ids` (00238) has no role filter.

The card's city does not restrict the notification audience.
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
