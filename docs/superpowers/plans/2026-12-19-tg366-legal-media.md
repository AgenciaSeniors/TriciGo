# TG-366 | Read legal media at narrow widths

## Scope

The HTML branch of CmsLegalPage is shared by /terms and /privacy. The
outer text wrapping covers ordinary paragraphs. It does not constrain
an image with an intrinsic width or a pre element that forbids wrapping.
This is a layout test using synthetic CMS data, not evidence of content
currently in production.

1. Reproduce on 82b4c71f with a 1200 by 675 figure, an 80 by 45 stamp
   and a preformatted reference containing spaces and 75 repeated letters.
   Preserve the source content. Check document width and image geometry.
2. Restrict media rules to the legal HTML body. Keep small images at
   their authored size and preserve line spacing in preformatted text.
   Leave the plain reader, translation choice and sanitizer unchanged.
3. Exercise both themes at 320, 360 and 1280 CSS pixels with 16 and 32 px
   root fonts. Check the server markup, existing legal reading tests,
   type checks, locale parity and lint. Verify in mobile browsers later.

## Verification commands for the reviewer

From apps/web run
`pnpm exec vitest run legalReflow legalPagesSsr tg128LegalTexts`.
Use Chromium with local CSS and the rendered fixture. Compare
documentElement.scrollWidth with the viewport, the image with its figure
and the pre element's scroll width with its client width. Check the
small image, original reference, table cells and proportions too.

## Results

All 12 configurations exceeded the available width of at least one
container on the baseline. At 360 px with 16 px text, the document
measured 1262 px before the change and 360 px afterwards. All 12 now
fit. The reference text, seven table cells, stamp width and 16:9 figure
ratio survived. The initial markup regression failed and the six
related suites now pass all 84 tests. The browser used offline HTML
from React server rendering with local styles, without fetching live
content. The captures below show the full scrollable document.

![Before at 360 CSS pixels](tg366-before.png)

![After at 360 CSS pixels](tg366-after.png)
