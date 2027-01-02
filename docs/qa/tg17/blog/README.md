# TG-17 · Blog search and pagination on narrow screens

On a 360px screen a search with no spaces widened the document to 366px.
With a 32px root the field had no space left for the query, the empty
state reached 731px and a page with both navigation links reached 510px.
The submit button and links now move onto new lines as needed. At 360px
with the same larger text, the field leaves 258px for text after padding.

## Reproduction

Use the server markup for /blog with synthetic, Spanish-language data
and the local wordmark in place of image optimization. The three cases
use the same list and page mocks as blogPagination.test.tsx.

- Return one post titled “Cómo pedir mensajería” with the excerpt
  “Recomendaciones para confirmar entregas.”
- Search for `transportealaeropuertodelahabana` with no matching post.
  Check the entire message and the link to all posts.
- Return page 2 of 3 with a search for “viaje”, twelve posts titled
  “Transporte al aeropuerto” and both pagination links. Use a November
  date and no cover images to include the fallback and date.

Serve the main content on loopback with globals.css, Montserrat Latin
and the theme script. Test 320, 360, 390, 768 and 1366 CSS pixels at
16, 24 and 32px root sizes to vary text size independently of zoom.
Use each system theme, then each saved theme over the opposite system
theme. After fonts load, measure document and element scroll widths and
compare text rectangles with their cards, navigation or empty panel.
This catches clipped text even when the document fits.

| Chromium views affected out of 180 | Before | After |
| --- | ---: | ---: |
| Horizontal document scroll | 56 | 0 |
| Search field with zero width inside padding | 24 | 0 |
| Pagination overflow | 24 | 0 |
| Article overflow | 24 | 0 |
| Text extending outside a container | 72 | 0 |

The counts overlap. The smallest field content width after the change
was 149px. Removing the inline styles and the input class gives identical
HTML across versions in each case. At 360px and a 32px root, Tab reached
the field, button and links with visible focus. In both themes, submitting
“taxi & moto” with Enter sent a GET to the local /blog route and preserved
the decoded query.

## Contrast

Measure the empty input's placeholder separately using its computed
color and opacity on the card background. In dark mode the ratio rose
from 3.70 to 5.34 and in light mode from 4.61 to 5.25. The minimum
ratios for the other measured text were 6.03 in dark mode and 5.25 in
light mode. These checks cover the isolated index and exclude the
site header, footer and live content.

Lighthouse 12.8.2 accessibility scored 100 in eight isolated checks.
The no-results and middle pages each ran with both themes and both
mobile and desktop presets. The build and smoke checks run in CI.

## Captures

All 28 pairs of saved and system preferences matched byte for byte.
Desktop controls also matched across versions. Each pair below links
to one copy per distinct image.

| Case | Width | Root | Theme | Before | After |
| --- | --- | --- | --- | --- | --- |
| No results | 360px | 16px | Light | [Before](empty-before-360-16-light.png) | [After](empty-after-360-16-light.png) |
| No results | 360px | 16px | Dark | [Before](empty-before-360-16-dark.png) | [After](empty-after-360-16-dark.png) |
| No results | 360px | 32px | Light | [Before](empty-before-360-32-light.png) | [After](empty-after-360-32-light.png) |
| No results | 360px | 32px | Dark | [Before](empty-before-360-32-dark.png) | [After](empty-after-360-32-dark.png) |
| Pagination | 360px | 32px | Light | [Before](middle-before-360-32-light.png) | [After](middle-after-360-32-light.png) |
| Pagination | 360px | 32px | Dark | [Before](middle-before-360-32-dark.png) | [After](middle-after-360-32-dark.png) |
| Article | 320px | 32px | Light | [Before](list-before-320-32-light.png) | [After](list-after-320-32-light.png) |
| Placeholder | 360px | 16px | Dark | [Before](list-before-360-16-dark.png) | [After](list-after-360-16-dark.png) |
| Pagination | 1366px | 16px | Light | [Before](middle-desktop-light.png) | [After](middle-desktop-light.png) |
| Pagination | 1366px | 16px | Dark | [Before](middle-desktop-dark.png) | [After](middle-desktop-dark.png) |
| No results | 1366px | 16px | Light | [Before](empty-desktop-light.png) | [After](empty-desktop-light.png) |
| No results | 1366px | 16px | Dark | [Before](empty-desktop-dark.png) | [After](empty-desktop-dark.png) |
