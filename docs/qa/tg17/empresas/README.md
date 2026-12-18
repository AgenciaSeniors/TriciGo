# TG-17 · Public business page

At 360 CSS pixels the document measured 365px with a 24px root and
486px with a 32px root. Both now measure 360px. The heading scales
with the viewport, long words can wrap and the column minimum grows
with the text up to the available width. The two registration links
and the last panel keep enough space for their labels.

## Reproduction

Serve the main element from the public /empresas server component
on loopback with globals.css, local Montserrat Latin and the theme
script. Render Link as an anchor. Compare 320, 360, 390, 540, 768 and
1366px widths at 16, 24 and 32px root sizes. For each light and dark
system setting, try both the system theme and a saved override.
Wait for the font, then compare scroll widths with client widths
and text rectangles with their containers.

| Chromium views affected out of 72 | Before | After |
| --- | ---: | ---: |
| Document wider than viewport | 20 | 0 |
| Heading wider than its container | 24 | 0 |
| At least one feature card overflowing | 4 | 0 |
| Final panel overflow | 16 | 0 |

At 360px and a 32px root, Tab reached the links in order with visible
outlines. The registration form was never opened. The HTML without
inline styles matched across versions including structured data.
The lowest measured text contrast was 5.74 in light mode and 6.52
in dark mode. Lighthouse 12.8.2 accessibility scored 100 on this
isolated content in mobile and desktop modes in both themes. The
full build, site chrome and checks after deployment are separate.

## Captures

Each system theme matched the corresponding saved override byte for
byte. Desktop controls also matched across versions.

| View | Width | Root | Theme | Before | After |
| --- | --- | --- | --- | --- | --- |
| Title | 360px | 16px | Light | [Before](empresas-top-before-360-16-light.png) | [After](empresas-top-after-360-16-light.png) |
| Title | 360px | 16px | Dark | [Before](empresas-top-before-360-16-dark.png) | [After](empresas-top-after-360-16-dark.png) |
| Title | 360px | 32px | Light | [Before](empresas-top-before-360-32-light.png) | [After](empresas-top-after-360-32-light.png) |
| Title | 360px | 32px | Dark | [Before](empresas-top-before-360-32-dark.png) | [After](empresas-top-after-360-32-dark.png) |
| Features | 360px | 32px | Light | [Before](empresas-cards-before-360-32-light.png) | [After](empresas-cards-after-360-32-light.png) |
| Features | 360px | 32px | Dark | [Before](empresas-cards-before-360-32-dark.png) | [After](empresas-cards-after-360-32-dark.png) |
| Actions | 320px | 32px | Light | [Before](empresas-panel-before-320-32-light.png) | [After](empresas-panel-after-320-32-light.png) |
| Actions | 320px | 32px | Dark | [Before](empresas-panel-before-320-32-dark.png) | [After](empresas-panel-after-320-32-dark.png) |
| Desktop | 1366px | 16px | Light | [Before](desktop-light.png) | [After](desktop-light.png) |
| Desktop | 1366px | 16px | Dark | [Before](desktop-dark.png) | [After](desktop-dark.png) |
