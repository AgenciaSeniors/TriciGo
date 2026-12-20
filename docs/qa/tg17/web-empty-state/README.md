# TG-17 · Empty lists at enlarged text sizes

At `5e2bf3d3`, a 320 px viewport with a 32 px root left 192 px
for the Spanish notification title. The word “notificaciones” needed
260 px, widening the document to 324 px. The title also extended past
its text box at 360 px. Both the page and the nested empty state used
root-relative horizontal padding, so the gutters grew with the words.

The component now limits its horizontal padding by viewport width and
allows long words to wrap. On the 320 px screen with doubled text,
the title renders at 32 px instead of 36 px. At default text sizes it
keeps the existing 18 px. The action padding also adapts, leaving
“recurrente” intact instead of stranding the last letter on a new line.

## Reproduction

Render `WebEmptyState` using the following three sets of localized
props. The samples use the consumer's content width and padding, with
no sessions, API calls or account data.

| Case | Text | Container |
| --- | --- | --- |
| Notifications, no action | `web:notifications.empty_title` and `empty_description` | 480 px maximum, 1 rem side padding and card background |
| Receipts, link | `web:receipts.empty_title`, `empty_description` and `go_recharge` | `.page-main > .page-container` |
| Recurring rides, button | `common:web.recurring_empty`, `recurring_empty_desc` and `recurring_create` | 600 px maximum and 1 rem side padding |

1. Serve the server-rendered samples locally with the web stylesheet,
   Montserrat Latin and the theme script. Use Chromium with reduced
   motion. Check Spanish, Portuguese and English at 320, 360, 390, 768
   and 1366 CSS pixels with 16, 24 and 32 px root text.
2. For each case, check light and dark system themes and both saved
   themes overriding the opposite system preference. Wait for fonts
   and finish transitions after resizing. Compare each heading,
   paragraph and action's scroll width to its client width. Check
   text ranges and action rectangles against the viewport.
3. From `apps/web`, run `pnpm exec vitest run --maxWorkers=1 webEmptyState.screen`
   to check the layout declarations, missing action, destination and
   single button invocation. The browser measurements supplement
   jsdom, which cannot compute line breaks.

| Result across 540 views per version | Before | After |
| --- | ---: | ---: |
| Document wider than viewport | 4 | 0 |
| Text or action beyond viewport | 4 | 0 |
| Internal text overflow | 40 | 0 |
| Minimum action height | 50 px | 50 px |
| Minimum contrast, light | 5.25:1 | 5.25:1 |
| Minimum contrast, dark | 5.34:1 | 5.34:1 |

Lighthouse accessibility scored 100 on the isolated Spanish
notification sample on mobile and desktop in both themes. This
does not assess the surrounding signed-in screens or a physical device.

## Captures

Saved and system preferences for the same theme produced identical
PNG files. Each pair below represents both preference sources.

| Case | Locale | Width | Root text | Theme | Before | After |
| --- | --- | ---: | ---: | --- | --- | --- |
| Notifications | es | 320 | 32 px | light | [Before](notifications-es-320-32-light-before.png) | [After](notifications-es-320-32-light-after.png) |
| Notifications | es | 320 | 32 px | dark | [Before](notifications-es-320-32-dark-before.png) | [After](notifications-es-320-32-dark-after.png) |
| Notifications | es | 360 | 32 px | light | [Before](notifications-es-360-32-light-before.png) | [After](notifications-es-360-32-light-after.png) |
| Notifications | es | 360 | 32 px | dark | [Before](notifications-es-360-32-dark-before.png) | [After](notifications-es-360-32-dark-after.png) |
| Receipts | pt | 320 | 32 px | light | [Before](receipts-pt-320-32-light-before.png) | [After](receipts-pt-320-32-light-after.png) |
| Receipts | pt | 320 | 32 px | dark | [Before](receipts-pt-320-32-dark-before.png) | [After](receipts-pt-320-32-dark-after.png) |
| Recurring | es | 320 | 32 px | light | [Before](recurring-es-320-32-light-before.png) | [After](recurring-es-320-32-light-after.png) |
| Recurring | es | 320 | 32 px | dark | [Before](recurring-es-320-32-dark-before.png) | [After](recurring-es-320-32-dark-after.png) |
| Receipts | es | 360 | 16 px | light | [Before](receipts-es-360-16-light-before.png) | [After](receipts-es-360-16-light-after.png) |
| Receipts | es | 360 | 16 px | dark | [Before](receipts-es-360-16-dark-before.png) | [After](receipts-es-360-16-dark-after.png) |
| Notifications | es | 1366 | 16 px | light | [Before](notifications-es-1366-16-light-before.png) | [After](notifications-es-1366-16-light-after.png) |
| Notifications | es | 1366 | 16 px | dark | [Before](notifications-es-1366-16-dark-before.png) | [After](notifications-es-1366-16-dark-after.png) |
