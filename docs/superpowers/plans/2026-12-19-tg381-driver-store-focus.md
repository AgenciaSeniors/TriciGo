# TG-381 · Keyboard focus on the driver landing page

[Reservation](https://edua56621636.atlassian.net/browse/TG-381?focusedCommentId=13158) · [TG-17, point 6](https://edua56621636.atlassian.net/browse/TG-17?focusedCommentId=13159)

## Plan

1. Reproduce the low contrast on the two closing store links at `/conductores`. Press Tab from the last FAQ summary, Tab again and Shift+Tab. Measure the rendered outline against adjacent gradient pixels in both themes.
2. Add a screen regression for both links and a control for the opening links. Run `pnpm exec vitest run driverLandingStores` in `apps/web` before the change.
3. Use the existing foreground token for orange surfaces on these two outlines. Retain the platform and site rules for focus visibility, thickness and offset. Leave the page, global CSS, links, referral handling and structured data alone.
4. Repeat the tests and compare before and after in Chromium at 360 and 1366 pixels. Check saved and system themes, enlarged text, keyboard order, link sizes, translated names and a minimum 3:1 contrast against the gradient. Run web type checking, targeted lint and translation parity.

The component imports only the translation hook. The page also renders JSON-LD via the protected HTML serializer. The serializer, its callers and their behavior are outside the change.

## Results

On the base component (`5f505512`), the new focus check failed and the three existing driver store checks passed. With the outline color set to `var(--on-primary)`, all 63 tests across the four selected web suites passed. TypeScript, scoped ESLint and translation parity passed.

The isolated browser comparison used Chromium 156 on Linux, server-rendered page markup, the web CSS, Montserrat, the ES/EN/PT dictionaries and no network. The harness supplied an empty query, rendered the Next link as an anchor, looked up translations directly and omitted the nonvisual JSON-LD. It opened neither store.

For each link, sample the straight part of the upper outline every 10 pixels, starting 32 pixels from the corner. Compare the pixel 3 pixels above the link box with the gradient 4 pixels further up using WCAG relative luminance. Each pair below is the range of observed contrast ratios for both links.

| Theme | Before | After |
| --- | --- | --- |
| Light | 1.06–1.35:1 | 6.72–8.54:1 |
| Dark | 1.04–1.19:1 | 7.77–8.90:1 |

All 36 before/after comparisons covered three locales, two themes, two preference sources and three viewport/root-size combinations (360/16, 360/32 and 1366/16). The saved theme was applied against the opposite system preference. Both links kept their dimensions, 2px outline and 2px offset. Tab and Shift+Tab preserved the order. At 360/32 with Spanish text and forced colors, the rendered outline reached 11.31:1 in light mode and 8.73:1 in dark mode.

The screen assertion checks focus and the token on each closing anchor plus the default opening anchors. Pixel measurements come from Chromium. Integrated site navigation, theme persistence, Safari and hardware keyboard checks on a real phone remain unverified.

## Spanish captures at 16px root size

| Width | Theme | Source | Before | After |
| --- | --- | --- | --- | --- |
| 360 | light | saved | [Before](tg381/before-360-light-saved.png) | [After](tg381/after-360-light-saved.png) |
| 360 | light | system | [Before](tg381/before-360-light-system.png) | [After](tg381/after-360-light-system.png) |
| 360 | dark | saved | [Before](tg381/before-360-dark-saved.png) | [After](tg381/after-360-dark-saved.png) |
| 360 | dark | system | [Before](tg381/before-360-dark-system.png) | [After](tg381/after-360-dark-system.png) |
| 1366 | light | saved | [Before](tg381/before-1366-light-saved.png) | [After](tg381/after-1366-light-saved.png) |
| 1366 | light | system | [Before](tg381/before-1366-light-system.png) | [After](tg381/after-1366-light-system.png) |
| 1366 | dark | saved | [Before](tg381/before-1366-dark-saved.png) | [After](tg381/after-1366-dark-saved.png) |
| 1366 | dark | system | [Before](tg381/before-1366-dark-system.png) | [After](tg381/after-1366-dark-system.png) |
