# TG-17 · Reading an article on a narrow screen

At a 360px viewport and a 32px root, “Transporte al aeropuerto” pushed
the document to 430px. An address in an HTML paragraph on another page
reached 475px even at a 16px root. The article now lets a long word
break when needed. The title scales within a range, the breadcrumb
title can move to its own line and the cards adapt to the text size.

## Local Chromium checks

Render the article server component with the same mocked blog view
used by blogPostBody.test.tsx. Leave the cover unset. Use three
synthetic cases without reading live content.

- Plain text. Use the title above, a paragraph starting with
  “Recomendaciones” and an ordered list. Include three related posts,
  one titled “Recomendaciones para tu viaje”.
- HTML. Put the address `example.org/guia/transportealaeropuertodelahabana`
  in a strong element in a paragraph and include the same related posts.
- Short post. Use “Viajes” with one short paragraph and no related links
  to isolate the panel with booking and sharing actions.

Serve the main element on loopback with globals.css, the theme script
and local Montserrat Latin. At 320, 360, 390, 768 and 1366 CSS pixels,
set the root size to 16, 24 and 32px independently of browser zoom.
Use light and dark systems and then saved themes overriding the opposite
system setting. Once fonts load, compare scroll widths to container
widths and check text rectangles against their containers.

| Views affected out of 180 | Before | After |
| --- | ---: | ---: |
| Document wider than the viewport | 60 | 0 |
| Title overflow | 16 | 0 |
| Action panel overflow | 24 | 0 |
| At least one related card overflowing | 56 | 0 |
| Text outside a container | 84 | 0 |
| Panel overflow with simulated share failure | 84 | 0 |

The rows overlap. For the last row only, set the status text in the
local DOM to the existing failure message with a long example.org URL.
This measures layout without invoking the clipboard or share sheet.

Tab visited every link and the share button in document order with
visible outlines at 360px and a 32px root. The lowest measured text
contrast against the nearest opaque background was 5.25 in light mode
and 6.03 in dark mode. With inline styles stripped, the server HTML
matched byte for byte in all three cases, including both JSON-LD blocks.

Lighthouse 12.8.2 accessibility scored 100 on the isolated plain text
article in both themes with the mobile and desktop presets. The header,
footer and live content are outside this measurement.

## Captures

All 24 system and saved pairs matched byte for byte. Desktop controls
also matched across versions. Each distinct capture is stored once.

| Case | Width | Root | Theme | Before | After |
| --- | --- | --- | --- | --- | --- |
| Plain text | 360px | 16px | Light | [Before](plain-top-before-360-16-light.png) | [After](plain-top-after-360-16-light.png) |
| Plain text | 360px | 16px | Dark | [Before](plain-top-before-360-16-dark.png) | [After](plain-top-after-360-16-dark.png) |
| Title | 360px | 32px | Light | [Before](plain-top-before-360-32-light.png) | [After](plain-top-after-360-32-light.png) |
| Title | 360px | 32px | Dark | [Before](plain-top-before-360-32-dark.png) | [After](plain-top-after-360-32-dark.png) |
| HTML | 360px | 16px | Light | [Before](html-top-before-360-16-light.png) | [After](html-top-after-360-16-light.png) |
| HTML | 360px | 16px | Dark | [Before](html-top-before-360-16-dark.png) | [After](html-top-after-360-16-dark.png) |
| Actions | 320px | 32px | Light | [Before](short-panel-before-320-32-light.png) | [After](short-panel-after-320-32-light.png) |
| Actions | 320px | 32px | Dark | [Before](short-panel-before-320-32-dark.png) | [After](short-panel-after-320-32-dark.png) |
| Related posts | 360px | 32px | Light | [Before](plain-cards-before-360-32-light.png) | [After](plain-cards-after-360-32-light.png) |
| Related posts | 360px | 32px | Dark | [Before](plain-cards-before-360-32-dark.png) | [After](plain-cards-after-360-32-dark.png) |
| Desktop | 1366px | 16px | Light | [Before](desktop-light.png) | [After](desktop-light.png) |
| Desktop | 1366px | 16px | Dark | [Before](desktop-dark.png) | [After](desktop-dark.png) |
