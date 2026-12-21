# TG-448 · Keyboard navigation in the service policy

[Web redesign](https://edua56621636.atlassian.net/browse/TG-17) · [Bug report](https://edua56621636.atlassian.net/browse/TG-448)

At 320 × 568 with 32px root text, the header wraps. On returning from
Contact to the support email in /delivery-policy, Chromium scrolls the
email to 80px from the top, under a header that ends near 126px.

1. Render the current public page with its guest header and footer. Tab from
   the last contents link to Contact and reverse. Measure the outline of
   each link against the header edge and the bottom of the viewport.
2. Add failing markup and browser checks for the four links within sections.
   Leave the contents links in LegalPage to #1924. Keep the destinations,
   legal text, reading order, contact address and header unchanged.
3. Reuse the clearance pattern from the contact page. Change only the
   scroll margin of the inline links. Check the email wrapping over two
   lines and both ways of reaching it.
4. Repeat with saved and system colors, 320px, 360px and desktop layouts.
   Verify compatibility with #1924, run the related web tests and check the
   combined site separately. All navigation stays local.

## Verification

In Chromium 156 with the 320 × 568 layout at double text size, only the
last letter remained visible. Let the address wrap after the at sign, as on
/contact. The copyable address and mailto target remain identical.

| Theme | Before | After |
| --- | --- | --- |
| Light | [Clipped](../../qa/tg448/before-light.png) | [Visible](../../qa/tg448/after-light.png) |
| Dark | [Clipped](../../qa/tg448/before-dark.png) | [Visible](../../qa/tg448/after-dark.png) |

The red and green runs used the static HTML of the page, guest header and
footer with the local Montserrat font, logos, theme script and stylesheet.
No sign-in, external requests or email. Start on the final index link.
Tab through all four body links and reverse four times, recording the
focused outline at each step. At 320 × 568 the email moved from 79.5 to
271.8px from the top, clearing the 125.8px header and the 4px focus rim.
The measurement used instant scrolling, once per saved preference and
once per system preference in both themes. Four out of 256 positions
failed before, zero after. The checks covered 320 × 568 at 24 and 32px
and both 360 × 800 and 1366 × 850 at 16, 24 and 32px.

The two markup tests failed on the base, then all 153 related web checks
passed. The keyboard spec failed on the email, then passed. A separate
integrated Next.js build included the index fix from #1924. Both keyboard
specs passed there along with the two driver page scenarios from #1939.
Repeat on a small phone with a keyboard and assistive technology.

With the [local web build](../../qa/web-desktop.md) running, use

```sh
pnpm exec playwright test scripts/qa/web-delivery-policy-focus.spec.mjs --browser=chromium --workers=1
pnpm --filter @tricigo/web exec vitest run --no-cache --maxWorkers=1 deliveryPolicyFocus contactPage legalReflow legalPagesSsr tg128LegalTexts tg128ReviewRound1 webTheme textContrast untranslatedText
```
