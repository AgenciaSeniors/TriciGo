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
