# TG-17 · Enlarged text on the 404 page

The Spanish and Portuguese headings both contain the word “encontramos”.
It was wider than the text area on narrow screens. The heading now scales
within rem bounds and the side padding uses at most 5% of the viewport.
Longer words can wrap without clipping.

## What changed at 360 CSS px

The following full-page captures use a 32 px root font. The width includes
any overflow. Both recovery links appear below the body text.

| Locale and theme | Before (499 px) | After (360 px) |
| --- | --- | --- |
| Spanish, light | [Before](es-360-light-before.png) | [After](es-360-light-after.png) |
| Spanish, dark | [Before](es-360-dark-before.png) | [After](es-360-dark-after.png) |
| Portuguese, light | [Before](pt-360-light-before.png) | [After](pt-360-light-after.png) |
| Portuguese, dark | [Before](pt-360-dark-before.png) | [After](pt-360-dark-after.png) |

For comparison, the desktop captures at 1366 px use the same root size.
The heading remains 2rem.

| Theme | Before | After |
| --- | --- | --- |
| Light | [Before](es-1366-light-before.png) | [After](es-1366-light-after.png) |
| Dark | [Before](es-1366-dark-before.png) | [After](es-1366-dark-after.png) |

## Isolated Chromium checks

1. Render the component from f2cdfe01 and this branch to static markup.
   Bind the translation hook to each actual web dictionary for this check.
   Include the app's global CSS, local Montserrat and theme bootstrap.
2. Test widths of 320, 360 and 1366 px at 780 px high. Set the root font
   to 16, 24 or 32 px. Use Spanish, English and Portuguese. Run light and
   dark first as the system theme, then as saved overrides with the opposite
   system setting. Wait for fonts to load.
3. Check the document's scroll width and each descendant's right edge and
   scroll width. Press Tab twice to verify destinations and focus outlines.
   Compute text contrast against the nearest opaque background.

| Root size | Spanish and Portuguese at 320 or 360 px, before | After | Overflows across all cases |
| --- | --- | --- | --- |
| 16 px | Fits | Fits | 0 → 0 |
| 24 px | 375 px | Fits | 16 → 0 |
| 32 px | 499 px | Fits | 16 → 0 |

All 108 cases fit after the change. English and desktop fit on both builds.
The smallest contrast ratio was 5.74:1. Both links were at least 50 px
high. Tab reached home (`/`) then the blog (`/blog`) with a visible focus
outline in every case. Saved and system theme screenshots matched byte
for byte at the captured sizes.
The 12 desktop captures also matched the baseline byte for byte.
Lighthouse accessibility scored 100/100 on the isolated page in each
language on both the mobile and desktop presets at default font size.

## Compiled local route and limits

With synthetic backend responses, visit an unknown path in the local
production build. Use a signed-out session, essential cookies and a
stored language. Wait for hydration and fonts. Check each of the three
widths, font sizes and languages above.

All three requests returned HTTP 404. The main content fit in all 27
combinations. The translated headings, action labels and destinations
matched their locale entries. The complete document fit in 19 cases.
The shared signed-out header extended beyond the viewport in the eight
cases below. The footer stayed within bounds. This change only addresses
the 404 content.

| Locale | Root size | Document width at 320 px | At 360 px |
| --- | --- | --- | --- |
| Spanish | 24 px | 363 px | 413 px |
| Spanish | 32 px | 445 px | 497 px |
| Portuguese | 32 px | 353 px | 405 px |
| English | 32 px | 362 px | 414 px |

Full Spanish document at 360 px with a [16 px](compiled-360-16.png)
and [32 px](compiled-360-32.png) root font. The extra width in the
second capture comes from the shared header.

Changing the root size in Chromium models enlarged text. Device font
settings, the full TG-14 pass and post-deployment checks remain open.
