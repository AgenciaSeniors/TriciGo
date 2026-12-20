# TG-424 · Keep keyboard focus visible in the legal index

[Bug report](https://edua56621636.atlassian.net/browse/TG-424) · [Web redesign](https://edua56621636.atlassian.net/browse/TG-17)

At 360 × 800 with 24px root text, the signed-out header wraps. When a reader
tabs back into the delivery policy index, Chromium can place the active link
entirely under that header. The document's 80px scroll padding alone does not
clear both rows. Section targets already have their own margin.

1. Reproduce with the consent prompt answered and a keyboard. Focus the first
   index link on /delivery-policy, tab six times into the body and reverse six
   times. Record the header edge, focus outline and position of each link.
2. Add a failing server markup check in legalReflow for the links. Keep the
   section ids, target margins and link destinations intact.
3. Give only the index links extra scroll margin. Scale with text, cap the
   extra clearance on short screens and leave space for the lower outline.
   Preserve text wrapping, DOM order, navigation, shared styles and services.
4. Repeat the browser check on /delivery-policy, /cookies, /aml and /refunds
   using local assets. Check both themes, normal and enlarged text, short and
   desktop viewports and Enter navigation. Compare before and after captures.
5. Run the web regression suites, type check, targeted lint, locale parity,
   shared QA log compatibility and the PR gate before delivery.

## Verification

The first delivery policy link sat at y = 80.4–106.4px on reverse navigation.
The header ended at y = 134.6px. With the extra margin the same link sits at
224.4–250.4px, including room for its 4px outline and offset. Six rem above
the link leaves space for the second header row as text grows. The 35vh cap
preserves space for multiline links in a short viewport. The lower 6px
allows for the outline and rounding.

| Theme | Before | After |
| --- | --- | --- |
| Light | [Hidden](../../qa/tg424/before-light.png) | [Visible](../../qa/tg424/after-light.png) |
| Dark | [Hidden](../../qa/tg424/before-dark.png) | [Visible](../../qa/tg424/after-dark.png) |

The markup regression failed on 757db753 and passed with the change.
The Playwright regression failed on two links including “Qué entregamos”,
then passed. To repeat it, start a local web build as described in
[web desktop QA](../../qa/web-desktop.md) and run these commands from the repository root.

```sh
pnpm exec playwright test scripts/qa/web-legal-index-focus.spec.mjs --browser=chromium --workers=1
pnpm --filter @tricigo/web exec vitest run --maxWorkers=1 --no-cache legalReflow legalPagesSsr tg128LegalTexts tg128ReviewRound1 webTheme textContrast untranslatedText
```

The cloud run used local HTML, fonts, logos and CSS from a synthetic Next
build. The header and original LegalPage sources matched 757db753. That
fixture included separate changes to input outlines, footer links and
reduced motion. The Playwright spec ran against static HTML without
hydration. For the wider matrix, Chromium loaded the local JS as well.
For both checks the candidate replaced only the index links' inline style
with the one rendered by the edited component. External requests were
blocked. A fresh integrated build and physical devices remain unverified.

Each route ran with both themes at 360 × 800 (16, 24 and 32px root text),
320 × 568 (24px) and 1280 × 800 (16px), plus forced colors at 360 × 800
(24px). To check final geometry the runs used instant scrolling. Two extra
delivery policy visits used normal smooth scrolling at 360 × 800 (24px).
Tab from the first link through the remaining links and into the body.
Reverse with Shift+Tab. Check the active link, its outline, the header edge
and hit testing on the first line. Press Enter on the first link and check
the fragment and the destination heading.

Before the fix, 72 of 526 focus positions failed. In 50 cases the top was
obscured and in 22 the bottom outline was clipped. After the fix all 526
positions passed. The first heading was visible after Enter on all 50
visits both before and after the fix. All 147 tests in the seven web
suites passed.
