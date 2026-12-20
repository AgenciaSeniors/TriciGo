# TG-394 — Keep keyboard focus clear of the cookie notice

[Issue and scope](https://edua56621636.atlassian.net/browse/TG-394?focusedCommentId=13580)

## Plan

1. Render the public contact page with the footer and an unanswered cookie notice. Tab into and out of the footer in both directions. Compare the focused link and its outline with the notice bounds, including after scrolling and resizing.
2. Add a failing screen test covering a clear target, an obscured target and a return to the banner. Check the alternative message after a rejected save and the behavior when the notice is reopened.
3. Keep the initial fixed notice. If it overlaps visible keyboard focus on the page, place it in its existing document position after the footer. Keep it there for that prompt so switching between keyboard and pointer cannot move a button mid-click. Retain the short-window scroll area and native tab order. Do not move focus, answer the question or reserve a hard-coded amount of space.
4. Repeat at mobile and desktop sizes, with larger text, in light and dark themes. Verify the existing cookie and analytics suites, types, lint, translation parity and the PR gate.

Only the presentation in CookieConsent and its screen tests change. The surrounding layout, footer, session provider, storage, analytics and copy are out of scope. A browser fixture does not exercise a deployed site or a physical device.

## Verification commands for the reviewer

```sh
(cd apps/web && pnpm exec vitest run cookieConsent consentTakenBack analyticsAccount analyticsPrivacy webFooter contactPage)
(cd apps/web && pnpm exec tsc --noEmit --incremental false)
pnpm check:i18n
node scripts/review-areas.mjs --base origin/master
```

## Results

The browser scrolled each link into the viewport but the fixed notice still painted over the link. The page has no fixed clearance for the notice, which grows with the language, text size and viewport width. The component now checks focus, scrolling and window resizing against its actual bounds, including the 4px outline and offset. After the first overlap it stays in normal flow until closed. The question remains unanswered and reachable by continuing past the footer.

| Focused link | Before | After |
| --- | --- | --- |
| Política AML, light, 360 × 640 | [Obscured](../../qa/tg394/mobile-before.png) | [Visible](../../qa/tg394/mobile-after.png) |
| ANPC, dark, 1366 × 768 | [Obscured](../../qa/tg394/desktop-before.png) | [Visible](../../qa/tg394/desktop-after.png) |

### Reproduction

1. In Chromium 156, start with empty cookie preferences. Use the signed-out contact page with the guest header, recharge link enabled, footer and cookie notice. The local fixture rendered these React components with the site's CSS, Montserrat, theme script and translations. It used synthetic contact values, stubbed session and analytics dependencies, and blocked outbound requests.
2. Focus the support email, Tab through the contact and footer links to the last notice button, and Shift+Tab back to the email. At each step check that the intended target holds focus. Outside the notice, intersect its rectangle with the focused element's rectangle expanded by 4px on every side. An intersection counts once, including a partially covered ring. Inside the notice, verify the controls remain reachable.
3. Repeat for Spanish, English and Portuguese and system and saved light and dark modes. The matrix used instant scrolling and two animation frames after focus. Each combination covered 53 steps. These counts are repeated focus observations, not distinct links.

| Viewport and root font size | Intersections before | Intersections after |
| --- | ---: | ---: |
| 360 × 640, 16px | 296 | 0 |
| 1366 × 768, 16px | 96 | 0 |
| 360 × 800, 32px | 576 | 0 |
| 640 × 360, 24px | 576 | 0 |

The 48 combinations yielded 1,544 intersections before and zero after across 2,544 steps per revision. Every expected target received focus. A separate comparison with the footer from #1831 at `7f141d1b` passed all 318 steps in six Spanish combinations.

With smooth scrolling restored, the same route in Spanish at 360 × 640 and 1366 × 768 in system light and dark went from 62 overlaps to zero across 212 steps. In each case clicking the essential-only option with storage blocked showed the alternative message and the close button remained usable.

The three new screen tests failed with the original component. With the change, 132 tests in nine files passed, including existing consent, analytics and untranslated-text checks. These isolated local results leave full Next.js integration, a physical device and assistive technology testing to the release QA round.
