# TG-435 · Keyboard navigation on the driver landing page

[TG-17 item 6](https://edua56621636.atlassian.net/browse/TG-17?focusedCommentId=13745) · [TG-435](https://edua56621636.atlassian.net/browse/TG-435?focusedCommentId=13750)

## Plan

1. In the local guest page at `/conductores`, start at the breadcrumb. Tab through the two opening store links and five FAQ summaries. Return with Shift+Tab. Check the focus outline against the sticky header and viewport edges without activating the store links.
2. Reproduce at 360 × 800 and 320 × 640 with a 32px root font. Add a web screen regression and a browser test. Limit the change to the scroll margins of the seven targets. Leave the header, referral behavior, structured data, closing store controls, copy and destinations alone.
3. Compare both directions with the system themes and opposite saved themes. Check the store URLs and native FAQ keyboard behavior. Repeat on the next integrated web build.

## Verification commands for the reviewer

Use a local server as in `docs/qa/web-desktop.md`. Set `WEB_QA_PORT` to that server's port. From the repository root run:

```sh
(cd apps/web && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 driverLandingStores untranslatedText)
node node_modules/@playwright/test/cli.js test scripts/qa/web-driver-focus.spec.mjs --workers=1
```

## Local results · 2026-12-20

The original page and shared header came from an isolated local build. The page source matches `757db753`. Open the guest page with essential cookies, a 32px root font and instant scrolling. From the home breadcrumb, press Tab seven times, then Shift+Tab three times. At 360 × 800 the focused second question occupied y = 87.6–161.6px behind a header ending at 221.8px. With the margin it occupied 271.6–345.6px. Returning to Google Play at 320 × 640 also hid the middle of the link before the change.

The browser comparison applied the seven scroll margins from the updated server-rendered markup to the original local page. This isolates the style change while keeping the same header and font. Repeat the committed browser test on the next integrated build. No production or external store requests were needed.

- Chromium 156, 320 × 640, 360 × 800, 390 × 844 and 1366 × 900. Tested each at 16px, 24px and 32px with light and dark system themes and both opposite saved choices. Seven forward and six reverse steps gave 624 observations per version.
- The focus outline crossed a viewport edge or the header on 56 steps before and zero after. The header intercepted the center on 32 steps before and zero after. The destinations of both pairs of links stayed identical. Enter opened the first FAQ and Space closed it in each run.
- The two Playwright cases failed on the original build and passed with the rendered margins applied. The markup regression failed on the original page. Both web suites passed all seven tests after the change. Type checking, scoped ESLint and translation parity passed.
- No change to the HTML serializer used by the existing structured data. Physical device and integrated checks remain open.

## Captures

These crops show the second question after the third Shift+Tab at 32px. Saved themes override the opposite system theme.

| Width | Theme | Before | With rendered margins |
|---|---|---|---|
| 360 | light | [Before](../../qa/tg435/before-360-light.png) | [After](../../qa/tg435/after-360-light.png) |
| 360 | dark | [Before](../../qa/tg435/before-360-dark.png) | [After](../../qa/tg435/after-360-dark.png) |
| 360 | saved-light | [Before](../../qa/tg435/before-360-saved-light.png) | [After](../../qa/tg435/after-360-saved-light.png) |
| 360 | saved-dark | [Before](../../qa/tg435/before-360-saved-dark.png) | [After](../../qa/tg435/after-360-saved-dark.png) |
| 1366 | light | [Before](../../qa/tg435/before-1366-light.png) | [After](../../qa/tg435/after-1366-light.png) |
| 1366 | dark | [Before](../../qa/tg435/before-1366-dark.png) | [After](../../qa/tg435/after-1366-dark.png) |
| 1366 | saved-light | [Before](../../qa/tg435/before-1366-saved-light.png) | [After](../../qa/tg435/after-1366-saved-light.png) |
| 1366 | saved-dark | [Before](../../qa/tg435/before-1366-saved-dark.png) | [After](../../qa/tg435/after-1366-saved-dark.png) |
