# TG-306 · Reading public schedules with larger text

At 360 px wide with 32 px root text, the transport hub needed 404 px.
The time heading ran almost one letter per line, and individual times
split across lines. At intermediate widths, neighboring vehicle tables
could overlap. The original reflow tests used the unavailable state,
which contains no tables.

The grid now sizes each table in proportion to the font and stacks
vehicles sooner. Narrow screens spend less space on side padding. Each
price label can wrap at spaces while the digits of a time or amount
stay together. The native table structure and every label are unchanged.

## Reproduction

1. Use the synthetic configurations and pricing rules from
   `apps/web/src/__tests__/publicFares.test.ts`. Return them from a local
   mock of `getPublicFaresServer` with a 15-minute maximum and no zone
   minimums. Return an empty list from the blog slug mock.
2. Render the transport hub and the four service pages. Set a 360 px
   viewport and change the root font from 16 to 32 px. Wait for
   Montserrat, finish transitions and verify the computed root and
   heading sizes. Scroll down to the first schedule.
3. Compare the document width to the viewport, each table to its
   section and every pair of table rectangles to each other. Check
   non-space runs in captions, headers and cells with a DOM Range to
   detect words and times split across lines. Repeat without prices.

## Chromium results

Local Chromium 156 on Linux compared the server-rendered main content
from `db1d03bc` with the updated version. Styles, Montserrat and the
theme script came from the web app. Both versions used identical
synthetic inputs. These numbers are examples, not a price list.

| Document width at 360 px and 200% root text | Before | After | Schedule rows |
| --- | ---: | ---: | ---: |
| /transporte | 404 | 360 | 16 |
| /moto | 395 | 360 | 4 |
| /triciclo | 399 | 360 | 4 |
| /auto | 404 | 360 | 8 |
| /mensajeria | 404 | 360 | 16 |
| /transporte without prices | 360 | 360 | 0 |

Each run covered six page states at 320, 360, 390, 480, 520, 640, 768,
900 and 1366 px wide, with 16, 24 and 32 px root text. Both system
themes ran with and without a saved preference for the opposite theme.
That gives 648 views per version, including 540 with prices.

| Views affected | Before | After |
| --- | ---: | ---: |
| Horizontal document overflow | 124 | 0 |
| Table extends past its section | 180 | 0 |
| Vehicle tables overlap | 96 | 0 |
| A time splits across lines | 228 | 0 |
| Digits of a price split across lines | 0 | 0 |

The schedule section text matched the baseline in every case, including
all times, prices and notices. Lighthouse accessibility scored 100 on
the local transport hub body in light and dark, mobile and desktop.
These checks exclude the shared layout, hydration, live pricing and
physical devices.

## Screenshots

Each pair uses the system theme. Captures with the same saved theme
matched them byte for byte.

| Page, viewport width, root text and theme | Before | After |
| --- | --- | --- |
| /transporte, 360 px, 32 px, light | [Before](transporte-360-32-light-before.png) | [After](transporte-360-32-light-after.png) |
| /transporte, 360 px, 32 px, dark | [Before](transporte-360-32-dark-before.png) | [After](transporte-360-32-dark-after.png) |
| /moto, 320 px, 32 px, light | [Before](moto-320-32-light-before.png) | [After](moto-320-32-light-after.png) |
| /moto, 320 px, 32 px, dark | [Before](moto-320-32-dark-before.png) | [After](moto-320-32-dark-after.png) |
| /auto, 640 px, 32 px, light | [Before](auto-640-32-light-before.png) | [After](auto-640-32-light-after.png) |
| /auto, 640 px, 32 px, dark | [Before](auto-640-32-dark-before.png) | [After](auto-640-32-dark-after.png) |
| /mensajeria, 768 px, 24 px, light | [Before](mensajeria-768-24-light-before.png) | [After](mensajeria-768-24-light-after.png) |
| /mensajeria, 768 px, 24 px, dark | [Before](mensajeria-768-24-dark-before.png) | [After](mensajeria-768-24-dark-after.png) |
| /transporte, 1366 px, 16 px, light | [Before](transporte-1366-16-light-before.png) | [After](transporte-1366-16-light-after.png) |
| /transporte, 1366 px, 16 px, dark | [Before](transporte-1366-16-dark-before.png) | [After](transporte-1366-16-dark-after.png) |
| /transporte without prices, 360 px, 32 px, light | [Before](empty-360-32-light-before.png) | [After](empty-360-32-light-after.png) |
| /transporte without prices, 360 px, 32 px, dark | [Before](empty-360-32-dark-before.png) | [After](empty-360-32-dark-after.png) |
