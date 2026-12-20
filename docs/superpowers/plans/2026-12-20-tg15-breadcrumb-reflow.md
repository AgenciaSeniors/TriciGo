# TG-15 · Admin breadcrumb reflow

## Goal and scope

At narrow widths and enlarged text, check the complete shared
`AdminBreadcrumb` independently of route loading and permissions. Use
the labels from the incident and cancellation detail pages and a synthetic
unbroken label. Preserve every character, link destination, keyboard
navigation, focus indicator and TG-387 contrast. Only change presentation
if the browser demonstrates overflow. Leave all routes, services, roles,
the redesign and application data untouched.

## Verification commands for the reviewer

Run from the repository root with the workspace dependencies installed.

```sh
(cd apps/admin && pnpm exec vitest run --maxWorkers=1 adminBreadcrumb panelRecords.screen supportRoles.screen)
(cd apps/admin && pnpm exec tsc --noEmit --incremental false)
pnpm check:i18n
node scripts/review-areas.mjs --base origin/master
```

## Browser check

Use a local Chromium page offline. Build the actual component with React
and the panel Tailwind preset and stylesheet, without external fonts.
Match the shell's responsive padding, flex width, and scrolling main
region. Check both themes, ES, EN and PT labels from admin.json, 320,
360 and 1280 CSS px at 100% and 200% root text size. Tab to the link.
Measure each label against its navigation container and compare the main
region's scroll width with its client width. Verify ordinary desktop
labels still fit on one line. The tests use no authenticated session or
physical device.

## TG-407

[Issue](https://edua56621636.atlassian.net/browse/TG-407) from
[TG-15 item 13](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=13582).

At `52b8b410` the non-wrapping flex row needed room for the longest
word in **each** label, the separator and two gaps at once. At 320 px
and 200% text, the available content width is only 256 px. With the
Spanish cancellation labels the row needed 317 px, overrunning the
content by 61 px and the viewport by 29 px. For incidents the overrun
was 45 px and 13 px respectively.

Let the breadcrumb flow as inline text with spaces around the separator.
Allow an unbroken label to wrap as a last resort. Keep the original
link, title and outline styles. Nothing in the calling pages changes.

| Cancellation review at 320 px with 200% text and the link focused | Result |
| --- | --- |
| [Before](../../qa/2026-12-20-tg407-breadcrumb-red.png) | Current label cut off at the right edge |
| [After](../../qa/2026-12-20-tg407-breadcrumb-green.png) | Complete current label visible below the link |

In Chromium 156.0.8078.79, test each combination above with
`cancellations.title` and `cancellations.detail_title`, then
`incidents.title` and `incidents.detail_title`. Also use "Cases"
and "Example" repeated eight times without spaces for a long-label
stress case. Check that the right edge of the current label stays
within 1 px of the navigation boundary or to its left, main has no
horizontal overflow, focus is visible on the correct link and all
text remains intact. At 1280 px with default text, normal labels must
stay on one line.

Before the fix, 20 of 72 localized cases and 24 of 36 stress cases
failed. All 108 passed after the fix. Both new component tests failed
on the baseline and passed after the change. They verify the inline
flow, long-label wrap rule, actual labels, links and focus in jsdom.
The measurements above come from the separate browser run.
