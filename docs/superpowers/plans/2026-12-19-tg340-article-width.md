# TG-340 • Keep HTML articles within the reading column

TG-17, item 6. The public article page accepts images and preformatted text.
The article's word wrapping alone cannot constrain a wide image or override
the browser's default whitespace handling on a preformatted block.

1. Extend `apps/web/src/__tests__/blogPostBody.test.tsx` with a synthetic HTML
   article. Confirm an image and a preformatted line survive server rendering.
   Check their layout rules and verify they only apply inside the HTML body.
2. Reproduce the horizontal overflow in offline Chromium using the rendered
   article, the site's stylesheet and Montserrat, both with and without zoom.
3. In `apps/web/src/app/blog/[slug]/page.tsx`, scope new article styles to the
   sanitized HTML container. Limit images to available space without enlarging
   smaller ones. Keep whitespace and line breaks while allowing long lines to wrap.
   Leave the sanitizer, plain text parser, cover, actions and index unchanged.
4. Recheck the width of the document and each element, image proportions and
   text content. Repeat with saved and system themes, then run the blog tests,
   web type check, lint and translation checks.

## Results

The new test failed on the original route. In a disposable checkout of
`6f4e9bf2`, the same SSR fixture as `blogPostBody.test.tsx` supplied a local
1200 × 675 map in a figure, a preformatted timetable with an 80-character
unbroken second line and an 80 × 45 thumbnail. Offline Chromium rendered
the returned markup with the web stylesheets and local Montserrat. This
isolates the article without contacting a CMS or loading the site shell.

Each row covers light and dark system themes and both saved overrides
with an opposing system theme. Widths in CSS pixels.

| Viewport | Root font | Document before | Document after | Map after |
| ---: | ---: | ---: | ---: | ---: |
| 320 | 32 | 1557 | 320 | 288 × 162 |
| 360 | 16 | 1218 | 360 | 324 × 182 |
| 360 | 32 | 1559 | 360 | 324 × 182 |
| 1366 | 16 | 1507 | 1366 | 752 × 423 |

Both the image and the preformatted line exceeded the column in all 16
baseline renders. Both fit after the change. The line contents and thumbnail
dimensions stayed intact. Each saved-theme screenshot matched the corresponding
system screenshot byte for byte, so each pair is included once.

| Viewport and theme | Before | After |
| --- | --- | --- |
| 360 light | [Before](tg340/360-light-before.png) | [After](tg340/360-light-after.png) |
| 360 dark | [Before](tg340/360-dark-before.png) | [After](tg340/360-dark-after.png) |
| 1366 light | [Before](tg340/1366-light-before.png) | [After](tg340/1366-light-after.png) |
| 1366 dark | [Before](tg340/1366-dark-before.png) | [After](tg340/1366-dark-after.png) |

The synthetic fixture covers ordinary HTML width and height attributes.
Explicit inline CSS overrides, wide tables, integrated site checks and
physical phones remain outside this measurement.
