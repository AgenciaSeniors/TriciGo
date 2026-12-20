# TG-421 · Respect reduced motion on document scroll

## Plan

1. Check the real stylesheet in offline Chromium. Move focus to an off-screen
   link, check its position in the same task and switch the motion preference
   both ways without reloading.
2. Enable smooth root scrolling only when the browser reports no preference.
   Preserve the anchor offset in either mode. Do not change explicit JavaScript
   scrolling, routing, header layout, consent or keyboard order.
3. Verify keyboard focus, anchor jumps, both viewport sizes, and compatibility
   with the open footer and forced-colors changes. Record the before and after
   in the QA log. A local browser is not a phone or a screen reader.

## Reproduction and evidence

On 757db753, run the following with Playwright Chromium installed or
`CHROMIUM_EXECUTABLE_PATH` set to a local Chromium binary.

```sh
node --test scripts/qa/document-scroll.test.mjs scripts/qa/footer-focus-scroll.test.mjs
```

With the previous stylesheet the link was still outside the viewport
immediately after focus at both widths. With the change all six Node test
results passed, including the preference change without reloading. The four
web suites for contrast, footer, consent and legal reflow passed 97 cases.

For a full-page check, open /contact without signing in. Choose essential
cookies, start at the top of the document and press Tab. In the same task,
focus the footer link to /terms and compare the scroll position immediately
with the position after 950 ms. Reset to the top instantly and repeat with
`scrollIntoView()` without an explicit behavior. The captures below show
the initial view after moving focus, not the final state of a smooth scroll.

Local Chromium 156, synthetic content and no external requests. These
measurements include the proposed footer offset and forced-colors changes
from #1908 and #1905 in both builds. No change to either branch.

| Viewport | Preference | Before, immediate scroll Y | After, immediate scroll Y | After, settled Y |
| --- | --- | ---: | ---: | ---: |
| 360 × 800 | Reduce | 0 | 890 | 890 |
| 1366 × 800 | Reduce | 0 | 16 | 16 |
| 360 × 800 | No preference | 0 | 0 | 890 |
| 1366 × 800 | No preference | 0 | 0 | 16 |

The figures matched in light and dark mode. The anchor offset remained
80 px. With reduced motion the separate scrollIntoView check also moved
immediately, by 1,118 and 428 px respectively.

| Before | After |
| --- | --- |
| ![The focused footer link is still below the fold](tg421-before.png) | ![The Terms link and focus ring are visible](tg421-after.png) |
