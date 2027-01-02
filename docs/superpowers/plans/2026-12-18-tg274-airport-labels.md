# TG-274 · Name each airport destination once

On the airport hub, render all four cards with an empty guide feed.
Check each visible destination, URL and distance against the source
record. The current fixed "Al" prefix produces "Al El Vedado" and
"Al La Habana Vieja". Remove only that prefix. The section heading
already explains the origin. Do not edit route records, estimates,
metadata, guide selection, pricing, or other transport pages.

Run airportReflow, cubaPages and untranslatedText, then type check
the web project, lint the touched files and check locale parity.

On 435897fa the hub returned Al El Vedado instead of El Vedado. The
hub case failed and all four detail controls passed. Removing the prefix
made the new assertions pass for all four routes. The three targeted
files passed 58 tests. Type checking, lint and i18n parity also passed.
The check renders the real hub with a stubbed public blog feed. It does
not verify live road distances or device layout.

## TG-284 · Sibling navigation

From each route detail, link directly to the other three destinations
in registry order. Keep the hub return link and the publication check
for the guide. Use the same transport breadcrumb label as the hub and
its JSON-LD. Test exactly one link per other destination, no self link,
and the common breadcrumb on all four pages. Compare the rendered pages
in an offline browser at enlarged text sizes in light and dark themes.

All four sibling lists were empty and the visible breadcrumb differed
from the hub. Five new tests failed before changing the detail template.
All 63 tests in airportReflow, cubaPages and untranslatedText passed
afterwards. Focused lint, web type checking and locale parity passed.

In offline Chromium, render each of the four route pages without a
published guide. Check the three sibling targets, the transport
breadcrumb and horizontal bounds at 320, 360 and 1366 pixels with
16, 24 and 32 pixel root sizes and two themes. Zero of 72 views met
all three conditions before and 72 of 72 met them afterwards. This
matrix uses server markup and local CSS, not a deployed Next build.

| El Vedado at 360 px | Before | After |
| --- | --- | --- |
| Light | [Before](../../qa/tg129/airport/284-light-before.png) | [After](../../qa/tg129/airport/284-light-after.png) |
| Dark | [Before](../../qa/tg129/airport/284-dark-before.png) | [After](../../qa/tg129/airport/284-dark-after.png) |

## TG-287 · Public airport copy

Check the hub and all four pages for the same estimate, wait and
availability disclosures as the released service pages. Remove claims
of a guaranteed pickup or immutable total. Prefer an explicit statement
that a driver must accept. Describe full additional minutes and the cap
without inventing live thresholds. Keep the airport data and public
Spanish copy convention. Do not change price calculation, metadata
routing, any API or deployment. Check every page before the booking
link, every route FAQ and the existing page copy and SEO tests.

### TG-287 verification

The five new rendered-page tests failed before the change. A separate
metadata check then caught stale wording on Playas del Este. After both
corrections, all 121 tests in the nine web suites listed in the PR passed,
along with type checking, focused lint and locale parity. No price, live
data or service configuration was changed.

Repeat the F22 Chromium matrix on the hub and four routes. Check for an
estimate in CUP, driver acceptance, full minutes and a cap before the first
booking link, and check the page width. No view met all conditions before
the change. All 90 did afterwards. These are offline rendered pages.
Device testing and production routing remain outside this check.

| Page at 360 px | Before | After |
| --- | --- | --- |
| Hub, light | [Before](../../qa/tg129/airport/287-hub-light-before.png) | [After](../../qa/tg129/airport/287-hub-light-after.png) |
| Hub, dark | [Before](../../qa/tg129/airport/287-hub-dark-before.png) | [After](../../qa/tg129/airport/287-hub-dark-after.png) |
| El Vedado, light | [Before](../../qa/tg129/airport/287-vedado-light-before.png) | [After](../../qa/tg129/airport/287-vedado-light-after.png) |
| El Vedado, dark | [Before](../../qa/tg129/airport/287-vedado-dark-before.png) | [After](../../qa/tg129/airport/287-vedado-dark-after.png) |

## TG-129 · D10 and I18 follow-up

The search result and both social titles still advertise a price list.
Until the measured route examples are available, name the distances and
routes the hub actually shows. Use a single title for all three surfaces.
Give travelers specific steps to check the terminal and pickup point and
identify the vehicle before boarding. Keep the acceptance and waiting
notice in place. Use the existing Spanish public page convention. Do not
invent airport prices, meeting locations, service schedules or distances.

First exercise metadata, structured heading order and the pre-booking
instructions against the previous head. Check search, links, layout with
enlarged text, public copy, types and i18n. Preserve the canonical URL.
This does not implement the route price table or the public quote flow.

### TG-291 verification

On the previous page the title and pickup instructions tests both failed.
All 130 tests in ten web suites now pass. Focused lint, web types and
locale parity passed. In offline Chromium, without published guides, the
three steps appeared above the booking action with all four route links
and no horizontal overflow in 18/18 views (320, 360 and 1366 px,
16, 24 and 32 px text, light and dark). The baseline had no steps.

| View | Before | After |
| --- | --- | --- |
| 360 px light | [Before](../../qa/tg129/airport/291-360-light-before.png) | [After](../../qa/tg129/airport/291-360-light-after.png) |
| 360 px dark | [Before](../../qa/tg129/airport/291-360-dark-before.png) | [After](../../qa/tg129/airport/291-360-dark-after.png) |
| 1366 px light | [Before](../../qa/tg129/airport/291-1366-light-before.png) | [After](../../qa/tg129/airport/291-1366-light-after.png) |
| 1366 px dark | [Before](../../qa/tg129/airport/291-1366-dark-before.png) | [After](../../qa/tg129/airport/291-1366-dark-after.png) |
