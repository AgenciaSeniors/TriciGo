# TG-14 · Passenger download links on the home page

## Problem to check

The passenger app has three pairs of store links on the public home page.
At 200% root text, each store link has a 352 px minimum width. The closing
row also refuses to shrink, and the invitation card clips overflow. Check
whether people can still read and focus both links without scrolling
horizontally at mobile and tablet widths.

## Scope and validation

1. Exercise the actual home markup and stylesheet in isolated Chromium
   with local Montserrat, inert image placeholders and local dictionaries.
   Check all six links and their destinations without opening either store.
   Record card, viewport and text rectangles before applying any change.
2. If reproduced, add a loopback Playwright regression, verify it fails
   against the original CSS and apply the smallest local reflow change.
   Preserve the desktop row, colors, button icons and destinations.
3. Rerun with native and enlarged text across the layout breakpoints
   and both themes. Verify the failing cases, keyboard focus and desktop
   controls. Save reproduction steps and before/after evidence. Full-site
   and device validation remain separate.

No copy, shared header, footer, business, driver or referral behavior is in
scope. The CSS selectors for passenger downloads are only used on this
page. The changed paths have no review area. The route's JSON-LD serializer
maps to access and is unchanged.

## [TG-277](https://edua56621636.atlassian.net/browse/TG-277) · 2026-12-18, 21:05 UTC

Web 0.0.1, base `435897fa`, Linux Chromium 156.0.8078.79. The fixture
server-rendered HomeClient locally with the actual CSS, dictionaries and
Montserrat. It replaced Next Image and Link with inert image placeholders
and anchors. No account, real user data or store visits were involved.

### Reproduction

1. Set the root font to 32 px. At 360 px wide, scroll to the invitation.
   Its flex child forced a 352 px line into a 280 px card. The card clipped
   its own text and both download links.
2. At 769 px, inspect the closing download strip without scrolling sideways.
   The App Store link covered x=769–1121 px, rounded. The new bounds are
   x=209–561 px. Tab from Google Play to App Store in each section.

| View | Base | Local correction |
|---|---|---|
| Invitation, 360 px, light | [Clipped](../../qa/tg14/passenger-downloads/before-light-invite.png) | [Wrapped](../../qa/tg14/passenger-downloads/after-light-invite.png) |
| Closing links, 769 px, dark | [Missing second store](../../qa/tg14/passenger-downloads/before-tablet.png) | [Both stores](../../qa/tg14/passenger-downloads/after-tablet.png) |

### Correction and results

Cap the link minimum at the available width. Let the text columns in
the hero and invitation shrink. The closing buttons can wrap within
the width of two links and their gap. The desktop pair stays on one
row at 1366 px even at the largest text size.

- Playwright failed at 320, 360, 481 and 769 px on the original CSS.
  The desktop control passed. All five cases passed with the new CSS,
  including keyboard navigation at 16 and 32 px.
- A separate offline run covered widths 320, 360, 480, 481, 768, 769,
  1024, 1025 and 1366, root sizes 16, 24 and 32 px, light and dark,
  and ES, EN and PT. Views with at least one link outside its group,
  section or viewport, or with clipped link text, fell from 48/162 to
  0/162. All 18 passenger store destinations across the three dictionaries
  retained their app IDs and external-link protections.
- This result only covers passenger downloads. Other home content still
  widened the document in 44 views. At 360 px with Spanish text doubled,
  the feature cards reached 415 px and the FAQ reached 361 px both before
  and after. Those sections require independent checks.

To repeat on the [integrated loopback site](../../qa/web-desktop.md), run
`pnpm exec playwright test scripts/qa/web-passenger-downloads.test.mjs --browser=chromium --workers=1`.
Repeat in Firefox and on Android and iOS. Local coverage excludes the
shared shell, production, a Next.js build and device testing.

## Follow-up plan · The four feature cards

The download probe also exposed a separate 415 px feature grid at 360 px
with 32 px root text. The existing 768 px breakpoint changes column count
without reducing card padding. The grid minimum still follows its longest
word. Check this separately against `02e8698d`.

1. Record actual heading, description and icon bounds in all four cards.
   Exercise the single column, both sides of the tablet breakpoint and
   the desktop grid. Check that normal desktop text still uses two columns.
2. If reproduced, confine the change to the feature CSS. Allow fewer columns
   when enlarged text makes cards too narrow and preserve the order, icons
   and wording. Do not change HomeClient or the FAQ.
3. Rerun the download and card tests together. Compare the result with the
   pending coverage copy patch independently. Record remaining page overflow
   separately from the measured cards.

## [TG-283](https://edua56621636.atlassian.net/browse/TG-283) · 2026-12-18, 21:12 UTC

At 360 px and 32 px root text the four cards under “¿Por qué elegir
TriciGo?” stretched the 280 px grid to 375 px. At 769 px the two columns
required 970 px within 673 px of space. Narrowing the horizontal padding,
allowing long words to wrap and sizing the columns against both available
space and text size leaves room for one or two cards. Normal desktop
text still produces two columns.

[Before](../../qa/tg14/passenger-downloads/cardsBefore-light.png) and
[after](../../qa/tg14/passenger-downloads/cardsAfter-light.png) at 360 px.

- Against `02e8698d` the new Playwright cases failed at 320, 360 and
  769 px. The desktop control and the five download tests passed.
  All nine cases passed with the card correction.
- In a separate index, applied the home page, HomeClient, coverage
  helper, FAQ and three web dictionary patches from #1650 (`317fb60d`).
  Repeated the same nine checks on the fixture with that HomeClient
  and its dependencies. All passed. This did not modify the other branch.
- The same offline matrix found 40/162 views with card overflow before
  and none after. All six download links fit in all 162 views in both
  versions. Document overflow outside both tested areas remains in
  34 views. In Spanish at 360 px, for example, the FAQ still extends
  to 361 px. It is outside the scope of this fix.

For the integrated retest, add `scripts/qa/web-feature-cards.test.mjs`
alongside the passenger download test in the command above. Include
the tablet breakpoint and text enlargement on devices.

## Follow-up plan · Remaining horizontal page scroll

With the download links and feature cards fixed, 34/162 views still
required sideways scrolling. At 360 px, the FAQ heading measured 321 px
within a 280 px line. Some disclosure indicators also extended past their
summary boxes. The step and service columns retained desktop widths at
tablet breakpoints. Check those causes without changing any copy or HTML.

1. Test document width, section headings, step and service cards, and
   the home disclosures at enlarged text sizes. Include toggling with a
   keyboard. Record failures on `c4a97534` and preserve the prior controls.
2. Adjust only the responsible home CSS. Keep type sizes, source order,
   links and disclosure behavior. Avoid hiding horizontal overflow.
   Scope disclosure styles to the home to leave Support unchanged.
3. Repeat 162 local views with each version of the home content, including
   the isolated #1650 patch. Record closed and expanded dimensions. Check
   desktop control cases and document unrelated remaining limitations.

## [TG-288](https://edua56621636.atlassian.net/browse/TG-288) · 2026-12-18, 21:21 UTC

The baseline is `c4a97534`, with both previous fixes. This check found
34 views with horizontal page scroll. A stricter check also found text,
columns or indicators wider than their containers in 50 of the 162 views,
including some where the outer page width still matched the viewport.

The step and service grids now fit columns according to available space
and text size. The home FAQ keeps its toggle inside the summary and wraps
long words. Support uses the same disclosure classes and is excluded
by the home section selector. There is no overflow clipping rule.

A first pass with word wrapping alone left the final “s” in “Preguntas”
on its own line at 360 px. The mobile section headings therefore use a
responsive 1.5–1.75 rem range instead of a fixed 1.75 rem minimum.
This revises the original plan to preserve every font size. At 360 px
with 32 px root text, the heading measures 50.4 px and both words fit.
The body size and normal mobile heading size are unchanged.

| Spanish text at 32 px root | Original document width | Corrected width |
|---|---:|---:|
| [FAQ at 360 px](../../qa/tg14/passenger-downloads/flowBefore-title.png) | 361 | [360](../../qa/tg14/passenger-downloads/flowAfter-title.png) |
| [Steps at 768 px](../../qa/tg14/passenger-downloads/flowBefore-light-steps.png) | 1000 | [768](../../qa/tg14/passenger-downloads/flowAfter-light-steps.png) |
| [Services at 1025 px](../../qa/tg14/passenger-downloads/flowBefore-dark-services.png) | 1290 | [1025](../../qa/tg14/passenger-downloads/flowAfter-dark-services.png) |

Both the current home and the isolated #1650 version (`317fb60d`) passed
the 162-view matrix after the CSS change. In each run the document matched
the viewport with all FAQ answers closed and again with all answers open.
The checks for steps, service cards, headings, disclosures, feature cards
and passenger downloads also passed. Real vehicle icons from the repository
were used in a second capture of the service grid. The original matrix
used inert images with the same dimensions. This does not test the real
Next Image loader or the site shell.

For the integrated retest, add `scripts/qa/web-home-reflow.test.mjs` to
the two test files above. The six new widths cover keyboard disclosure
controls and clipping within the home page. Scroll width alone cannot prove
that text is readable in every nested card.
