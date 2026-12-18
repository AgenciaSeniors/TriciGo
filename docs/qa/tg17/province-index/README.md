# TG-17 · Province index reflow

The /transporte title used to extend 105 CSS px beyond a 360 px viewport
when the root font was 32 px. A 1366 px viewport still had three columns
at that setting. Guantánamo overflowed its card even there. The new column
minimum scales with the reader's font and stops at the available width.
Side padding and the heading size are bounded independently. Long words
can wrap without horizontal clipping.

## Before and after at 200% text size

Mobile captures show the title. Desktop captures center the Guantánamo card.

| Width and theme | Before | After |
| --- | --- | --- |
| 360 light | [Before](360-light-before.png) | [After](360-light-after.png) |
| 360 dark | [Before](360-dark-before.png) | [After](360-dark-after.png) |
| 1366 light | [Before](1366-light-before.png) | [After](1366-light-after.png) |
| 1366 dark | [Before](1366-dark-before.png) | [After](1366-dark-after.png) |

## Method and results

Rendered TransporteHubPage with React's renderToStaticMarkup. Used the
repository's globals.css, local Montserrat Latin file and theme bootstrap
in an isolated HTML document, served from memory with Playwright routes
in offline Chromium. No site shell, real services, sessions or navigation
in the layout measurements. Used 320, 360 and 1366 px viewports, light
and dark, and a second pass with a stored preference opposite to the OS.
The stored and system measurements matched, including byte-identical
screenshots at 360 and 1366 with default and doubled text.

Set the root font size to 16, 24 and 32 px. This simulates a change in
text size separately from browser zoom. Check document width, each
element's right edge, and scrollWidth versus clientWidth inside the
page. Allow 1 px for rounding in descendant measurements. Verify all
16 province links. Check foreground contrast against the nearest opaque
background for every text node.

| Viewport | Root font | Before | After |
| --- | --- | --- | --- |
| 320 | 24 px | Document 349 px wide | 320 px |
| 320 | 32 px | Document 465 px wide | 320 px |
| 360 | 24 px | Heading content 313 px in 288 px | Fits inside 324 px |
| 360 | 32 px | Document 465 px wide | 360 px |
| 1366 | 32 px | Three columns, one overflowing name | One column with no overflow |

20 of 36 combinations had overflow before the change, zero afterward.
The grid still has three columns at 1366 px with default text.
Minimum measured contrast was 5.25:1. Lighthouse accessibility scored
100 on mobile and desktop for the isolated Spanish page at default
text size. Recheck the deployed route and device text settings separately.

## Recheck in a browser

Open the local /transporte route. In DevTools, choose a viewport above
and run the snippet with each root size. Verify the first two entries are
equal, the link count is 16 and the overflow array is empty.

```js
document.documentElement.style.fontSize = '32px';
await document.fonts.ready;
const main = document.querySelector('main');
[
  innerWidth,
  document.documentElement.scrollWidth,
  main.querySelectorAll('h2 + div a').length,
  [...main.querySelectorAll('*')].filter(el =>
    el.getBoundingClientRect().right > innerWidth + 1 ||
    (el.clientWidth && el.scrollWidth > el.clientWidth + 1)
  ),
]
```

The local Next.js production build was also checked with the complete
site shell. At each of the nine combinations of viewport width and root
font size above, the document matched the viewport, all 16 province links
rendered and no descendant of main overflowed. Header and footer widths
matched the viewport. External requests were blocked.
