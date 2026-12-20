# TG-413 — Reverse tabbing under the guest header

[TG-14 point 1](https://edua56621636.atlassian.net/browse/TG-14?focusedCommentId=13614) · [TG-413](https://edua56621636.atlassian.net/browse/TG-413?focusedCommentId=13621)

## Plan

- Reproduce on the public contact page with an answered cookie notice and a signed-out header. Focus support email, Tab through the footer to App Store, then Shift+Tab to email. At 360 × 800 with 24px root text, the header occupies 134.6px and the focused Terms link is at 85.5–123.9px. The page has 80px top scroll padding. TG-378 allows 6px for the ring but does not test a wrapped header. TG-388 handles the two body links.
- Extend the Chromium regression in scripts/qa/footer-focus-scroll.test.mjs with a wrapped sticky header. Prove that the link has focus and still fails the header clearance or hit test on the original CSS.
- Limit the fix to scroll margins for anchors inside the footer. Preserve the lower clearance and the layout of the existing links. Keep the header, routes, services, copy and cookie behavior unchanged. Use the bounded approach of the contact links so a short viewport still has room for a target.
- Recheck the focused element, both edges of the ring, tab order and hit testing in normal and forced colors. Repeat with the public components, fonts, languages, wider and shorter viewports and pending footer and cookie changes. Record the result in the QA log.

## Verification commands for the reviewer

```sh
node --test scripts/qa/footer-focus-scroll.test.mjs
(cd apps/web && pnpm exec vitest run webFooter contactPage cookieConsent webHeader)
node scripts/review-areas.mjs --base origin/master
```

The browser test accepts CHROMIUM_EXECUTABLE_PATH for a local Chromium binary.

## Results

On the original CSS both normal and forced-color subtests reached the intended link. The outline overlapped the header and the center hit test returned the header. The earlier viewport-only checks passed. With the new top scroll margin bounded by 35% of the viewport height, all six Node test entries passed, including both parent tests. The lower clearance is still 6px.

| Terms, 360 × 800, 24px root | Before | After |
| --- | --- | --- |
| Light | [Obscured](../../qa/tg14/footer-reverse/before-light.png) | [Visible](../../qa/tg14/footer-reverse/after-light.png) |
| Dark | [Obscured](../../qa/tg14/footer-reverse/before-dark.png) | [Visible](../../qa/tg14/footer-reverse/after-dark.png) |

Chromium 156 on Linux rendered the public header, contact body and footer with Montserrat, translated labels and the site's theme script. The fixture used synthetic contact data, a signed-out session, the recharge link and an essential-only cookie preference. Outbound requests were blocked. Each route through the links used 47 steps, from the email to App Store and back. At each step compare the focused target's bounds plus its 4px ring with the sticky header and check what receives a center-point hit.

- At 360 × 640 and 1366 × 768 with 16px text, 360 × 800 and 640 × 360 with 24px text and 360 × 850 with 32px text, run all three languages with system and saved light and dark themes and instant scrolling. Across these 60 configurations the header intersected 296 of 2,820 focus observations before and zero after. It covered the link center in 184 before and zero after. No target changed.
- A separate comparison substituted the footer from #1831 (`7f141d1b`) and cookie component from #1898 (`cfe3dd19`). With smooth scrolling in Spanish, 26 of 141 observations intersected before and zero after. Another 564 observations with forced colors and 32px text in Spanish and Portuguese passed with the change across six sizes from 320px to 844px wide.

All 73 focused web tests passed. The browser fixtures do not establish integrated Next.js behavior, physical device results or completion of TG-14.
