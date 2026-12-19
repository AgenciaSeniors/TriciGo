# TG-17 · Business feature icons

[V30](https://edua56621636.atlassian.net/browse/TG-17?focusedCommentId=10431) · [Reservation](https://edua56621636.atlassian.net/browse/TG-17?focusedCommentId=13193)

## Plan

1. Inspect the six public business feature cards in Chromium. Confirm that each decorative emoji contributes a text node before its heading. Add a server-render regression and run `pnpm exec vitest run publicSections` against the base page.
2. Replace those emoji with local decorative SVGs following the public home page's 24-unit view box, round strokes and current color. Use the themed foreground token and scale with text. Keep each feature heading and explanation as the content of its card.
3. Compare every heading, description and link target in the section and the page's tab order. Measure icon contrast and page width in both system and explicit light and dark themes, at desktop and mobile widths, including enlarged text. Check adjacent public page tests, types, targeted lint and translation parity.

Scope is limited to the public presentation on `/empresas`. No changes to business registration, pricing, forms, services, global CSS, metadata or the shared JSON-LD serializer.

## Results

On base `5f505512`, the new regression detected an extra credit card character before the first heading and the six existing checks passed. With the change, all 30 tests in the five selected web suites passed, including public sections and the metadata and translation controls.

Chromium 156 rendered the server component in isolation on Linux, with Next links, local Montserrat and the web stylesheet. The harness omitted the nonvisual JSON-LD. In the accessibility tree each of the six original cards exposed a separate emoji as text. The updated cards exposed only their heading and description. All six heading strings and six descriptions matched the base. Tab reached the same four links in the same order and all destinations matched.

All 12 before/after comparisons covered both light and dark themes from either the system preference or an explicit theme against the opposite system preference at 360px (16px and 32px root size) and 1366px (16px root size). No horizontal overflow appeared. Each SVG had nonempty bounds. Its computed stroke color contrasted against the card at 6.14:1 in light mode and 6.09:1 in dark mode.

This covers only the six feature cards on the business landing page. Integrated navigation, Lighthouse on the complete app, Safari and real device checks remain open.

## Feature section at 16px root size

| Width | Theme | Source | Before | After |
| --- | --- | --- | --- | --- |
| 360 | light | saved | [Before](tg17-business-icons/before-360-light-saved.png) | [After](tg17-business-icons/after-360-light-saved.png) |
| 360 | light | system | [Before](tg17-business-icons/before-360-light-system.png) | [After](tg17-business-icons/after-360-light-system.png) |
| 360 | dark | saved | [Before](tg17-business-icons/before-360-dark-saved.png) | [After](tg17-business-icons/after-360-dark-saved.png) |
| 360 | dark | system | [Before](tg17-business-icons/before-360-dark-system.png) | [After](tg17-business-icons/after-360-dark-system.png) |
| 1366 | light | saved | [Before](tg17-business-icons/before-1366-light-saved.png) | [After](tg17-business-icons/after-1366-light-saved.png) |
| 1366 | light | system | [Before](tg17-business-icons/before-1366-light-system.png) | [After](tg17-business-icons/after-1366-light-system.png) |
| 1366 | dark | saved | [Before](tg17-business-icons/before-1366-dark-saved.png) | [After](tg17-business-icons/after-1366-dark-saved.png) |
| 1366 | dark | system | [Before](tg17-business-icons/before-1366-dark-system.png) | [After](tg17-business-icons/after-1366-dark-system.png) |
