# TG-17 · Enlarged text on /uber-cuba

Offline Chromium 156.0.8078.79. These captures show the top and bottom
of the rendered page body at 360 × 850 CSS pixels, with Montserrat,
a 32 px root size and the optional blog guide listed.

| Area | Theme | Before on fa0d993e | After |
|---|---|---|---|
| Heading | Light | [Before](before-light-top.png) | [After](after-light-top.png) |
| Heading | Dark | [Before](before-dark-top.png) | [After](after-dark-top.png) |
| Download card | Light | [Before](before-light-bottom.png) | [After](after-light-bottom.png) |
| Download card | Dark | [Before](before-dark-bottom.png) | [After](after-dark-bottom.png) |

## Reproduction

1. Render the server page with React DOM's `renderToStaticMarkup` and the
   `getPublishedSlugsServer` fixture from the Cuba page tests. Render once
   with `transporte-cuba-turistas` published and once with an empty list.
2. In a network-isolated Chromium context load the resulting markup, web
   `globals.css`, local Montserrat Latin and `THEME_SCRIPT`. Check each
   system theme and each saved theme overriding the opposite system theme.
3. Set the viewport width to 320, 360 or 1366 CSS pixels, the root font to
   16, 24 or 32 px and wait for the font. Compare the root scroll width to
   the viewport. Check visible elements for scroll widths exceeding client
   widths by more than one pixel. Check that the store links fit their card.
4. Use Tab to visit every link in DOM order in each theme and guide state.
   No links are activated. Check the markup again with inline styles removed.

| Check | Before | After |
|---|---:|---:|
| Views wider than the viewport | 24/72 | 0/72 |
| Views with overflowing descendants | 32/72 | 0/72 |
| Document width at 360 px with 200% text | 463 px | 360 px |
| Tab destinations matching the expected href | 76/76 | 76/76 |

The two desktop control images at 1366 px with a 16 px root font were
byte-identical across revisions. Markup outside the inline styles matched in
both guide states, including the structured data. Browser checks cover
the page body only. Shared layout, the deployed site and physical devices
were outside this check.
