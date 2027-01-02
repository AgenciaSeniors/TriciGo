# TG-348 · Keep the panel error message and retry button on screen

[TG-15, item 13](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=12806) · Medium severity

On `513b6b3a` the panel error banner puts the message and controls in one flex row. At 320 CSS pixels and 200% text size the read-only driver error shows only the beginning of the retry button. The button ends at x=457. The panel requires horizontal scrolling to reach it.

## Plan

1. Mount the real `AdminErrorBanner` in an offline Chromium page with the panel's CSS, shell padding and the read-only driver error label. Repeat with retry and dismissal together, then a long unbroken message without actions.
2. Add screen tests for control wrapping, long words, absent controls and callbacks. Confirm the narrow layout rules fail on the original banner.
3. Let the banner wrap and allow the controls to wrap within their own row. Keep the DOM order and callback behavior. Keep unbroken words within their column.
4. Repeat the browser matrix with the same CSS pipeline, then run related panel screen tests, type checks, lint and translation parity.

Only the component layout changes. It imports React and accepts text and callbacks. Its consumers use protected services. Keep their routes, data loading, permission checks and message sources untouched.

## Browser check

The reference surface was `/drivers/[id]` for marketing. The isolated component received the same catalog entry as `DriverDetailReadOnly`. No authentication, service requests or live retries occurred.

Run the compiled panel utility styles in Chromium 156 on Linux. With the Spanish catalog, set the viewport to 320 × 780 CSS pixels and root text to 200%. The retry button should fit in the alert with no horizontal scrolling. Check Tab and Enter reach each simulated button exactly once.

| Sample | Cases | Overflow before | Overflow after |
| --- | ---: | ---: | ---: |
| Read-only error with retry | 24 | 12 | 0 |
| Driver list message with retry and dismissal | 24 | 12 | 0 |
| Unbroken synthetic text with no controls | 24 | 18 | 0 |

The matrix used Spanish, English and Portuguese message catalogs in light and dark mode. The panel's existing default button labels stayed unchanged. The four configurations were 320 and 390 CSS pixels wide at 200% root text, then 320 and 1280 at 100%. Each run checked the panel's horizontal scroll range, the message width, the rightmost edge of the text and buttons, and the order of local callback calls.

With the fix, the Spanish retry button ends at x=243 inside the alert's right edge at x=288. The message can wrap independently of the buttons. A message with no controls has no empty button row.

| Original at 320 pixels | Patched at 320 pixels |
| --- | --- |
| ![Retry extends off the right edge](tg348/before.png) | ![Full retry label below the message](tg348/after.png) |

The two new jsdom checks failed on the original layout. They cover wrapping rules and control behavior. The pixel measurements come from Chromium. Signed-in role checks and physical phone validation remain pending.
