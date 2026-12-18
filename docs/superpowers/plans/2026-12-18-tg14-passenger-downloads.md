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
