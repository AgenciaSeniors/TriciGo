# Airport coverage · TG-17

At 360 CSS px with text at 200%, the airport index grew to 477 px and
all four destination pages grew to 470 px. The fixed title size, long
breadcrumb links running together with their separators, and nested
padding reduced the room for text. On the Vedado page the second booking
action took three lines and nearly reached outside its card.

## Visual comparison

The mobile captures show El Vedado at a root font of 32 px, first at the
top of the page and then centered on the second booking link. The desktop
captures show the airport index cards with the root font set to 24 px.

| View | Before | After |
| --- | --- | --- |
| 360 light, title | [Before](360-light-before.png) | [After](360-light-after.png) |
| 360 dark, title | [Before](360-dark-before.png) | [After](360-dark-after.png) |
| 360 light, action | [Before](360-button-light-before.png) | [After](360-button-light-after.png) |
| 360 dark, action | [Before](360-button-dark-before.png) | [After](360-button-dark-after.png) |
| 1366 light, routes | [Before](1366-light-before.png) | [After](1366-light-after.png) |
| 1366 dark, routes | [Before](1366-dark-before.png) | [After](1366-dark-after.png) |

## Verification

1. Render the index and each destination with React renderToStaticMarkup.
   The unit tests mock an empty set of blog posts. The separate browser
   fixture makes the three relevant guide slugs available to exercise
   article links too. Use the same globals.css, inline theme script and
   Montserrat Latin file as the web app. Serve the document from memory
   with Playwright routes and block outside traffic.
2. Check widths of 320, 360 and 1366 px at 16, 24 and 32 px root font
   sizes. Repeat in both themes, once with the OS preference alone and
   once with a stored preference overriding the opposite OS theme.
   Compare the document width with the viewport. Check the right edge
   of each element and compare its scrollWidth with clientWidth, with
   one pixel of tolerance for rounding. Compare the full list of link
   destinations and the number of booking actions with the baseline.
3. At each size compare the text color with the nearest opaque background
   and check the height of each booking action.

On 90262412, 80 of 180 combinations had an overflow. All were at the
larger font sizes and the two narrower widths. After the change all 180
fit. Every link destination matched the baseline. One booking link on the
index and two on every destination were present in each case. Their minimum
height was 46 px. The minimum text contrast was 5.25:1. Saved and automatic
themes produced identical measurements for the same target theme.

Lighthouse accessibility scored 100 on mobile and desktop for both the
isolated index and El Vedado. These checks do not cover device font
settings, actual reservations or post-deployment navigation.

## Full document limitation · shared signed-out header

Checked the compiled Next.js route for the index and all four destinations
with a local synthetic backend and external traffic blocked. After the
signed-out link mounted, dismiss the consent prompt with essential cookies
only. Wait for fonts, layout and finite header transitions to finish before
measuring. Measuring immediately after load missed some overflowing headers.

The main content fits in all 45 combinations of five pages, three widths
and three text sizes. The full document fits in 25 cases. In the other 20,
the header scrollWidth equals the overflowing document width. A 360 px
viewport measured 413 px at a 24 px root and 497 px at 32 px. A 320 px
viewport measured 363 and 445 px respectively. The footer remained within
the viewport. At 360 px and 32 px the theme and menu controls are beyond
the right edge. The single-row signed-out header and its styles are shared
by other routes and remain unchanged here.

[El Vedado with the default font](with-header-16.png) ·
[El Vedado with doubled text](with-header-32.png)
