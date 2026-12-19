# TG-17 · Current public page in the footer

[Point 5](https://edua56621636.atlassian.net/browse/TG-17?focusedCommentId=13138) · base `0fd088a5`

## Scope and plan

1. Render the existing footer before hydration and after pathname changes. Check exact matches with and without a trailing slash. A child path, a similar prefix and an unknown route should not mark a parent as the current page.
2. Add an underline and `aria-current="page"` to matching public information and service links after hydration. Keep all destinations, native anchors, keyboard focus and the recharge flag unchanged. Avoid layout shifts by leaving text size and weight alone.
3. Check keyboard navigation, light and dark contrast, narrow layouts at normal and enlarged root size, and screenshots at 360px and desktop width. Repeat the existing footer, hydration and translation tests.

The active treatment excludes recharge, refunds, account deletion, external links and the scanner. The footer and its direct dependencies triggered no sensitive change. The existing flag hook uses the API client internally. Neither the client nor the flag behavior changes. Full document navigation keeps the current browser permission boundaries, including the camera policy for the gift scanner. Header and global styles stay untouched.

## Verification

On the base component the exact-match and hydration checks failed. Both flag controls passed. After the fix all four passed, including the 13 public destinations, trailing slashes, similar prefixes, excluded routes and a missing pathname.

From `apps/web` run `pnpm exec vitest run --maxWorkers=1 webFooter footerGrid textContrast wordmark webHeader giftQrScanner untranslatedText`. All 122 tests across eight suites passed. Web TypeScript, targeted ESLint and the repository translation parity check passed.

Chromium 156 rendered the original and updated footer in an isolated local harness using the web stylesheet, font, logos and ES, EN and PT dictionaries. The harness supplied the pathname through browser history, set the recharge flag on, rendered local images directly and resolved translations from the dictionaries. System preference used the browser color scheme alone. Saved preference used the corresponding document theme against the opposite browser setting.

All 36 pairs passed at 360px (16px and 32px root size) and 1366px (16px root size), both themes and both preference sources. At `/blog/`, the current link had an underline and a contrast ratio of 17.91:1 in light mode and 15.65:1 in dark mode. All anchor labels, URLs and rectangles matched the baseline and no horizontal overflow appeared. Tab reached Blog with a visible outline. Switching to `/terms` updated the marker without stealing focus. Shift+Tab moved to the drivers link.

These component checks do not cover integrated Next.js navigation, initial theme persistence, Safari or a physical device. Those remain follow-up checks for the wider task.

## Capture pairs

Spanish quick links at 360px and the footer grid at 1366px, both with 16px root size.

| Width | Theme | Source | Before | After |
| --- | --- | --- | --- | --- |
| 360 | light | saved | [Before](../../qa/tg17/footer-current/before-360-light-saved.png) | [After](../../qa/tg17/footer-current/after-360-light-saved.png) |
| 360 | light | system | [Before](../../qa/tg17/footer-current/before-360-light-system.png) | [After](../../qa/tg17/footer-current/after-360-light-system.png) |
| 360 | dark | saved | [Before](../../qa/tg17/footer-current/before-360-dark-saved.png) | [After](../../qa/tg17/footer-current/after-360-dark-saved.png) |
| 360 | dark | system | [Before](../../qa/tg17/footer-current/before-360-dark-system.png) | [After](../../qa/tg17/footer-current/after-360-dark-system.png) |
| 1366 | light | saved | [Before](../../qa/tg17/footer-current/before-1366-light-saved.png) | [After](../../qa/tg17/footer-current/after-1366-light-saved.png) |
| 1366 | light | system | [Before](../../qa/tg17/footer-current/before-1366-light-system.png) | [After](../../qa/tg17/footer-current/after-1366-light-system.png) |
| 1366 | dark | saved | [Before](../../qa/tg17/footer-current/before-1366-dark-saved.png) | [After](../../qa/tg17/footer-current/after-1366-dark-saved.png) |
| 1366 | dark | system | [Before](../../qa/tg17/footer-current/before-1366-dark-system.png) | [After](../../qa/tg17/footer-current/after-1366-dark-system.png) |
