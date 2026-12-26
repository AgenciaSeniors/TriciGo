# TG-129 — Prices and measured distances on the airport pages

Left to right in each picture: before in light, after in light, before in dark, after in dark. "Before" is master at `7eba06108`. Both sides are the real pages, rendered with the public fares of 2026-12-23 and the site's own styles and font, in Chromium. The header and the footer of the site are not drawn.

| Page | 360 px | 1366 px |
| --- | --- | --- |
| The hub | ![360](hub-360.png) | ![1366](hub-1366.png) |
| El Vedado: two prices in the day | ![360](vedado-360.png) | ![1366](vedado-1366.png) |
| Miramar: the airport minimum at any hour | ![360](miramar-360.png) | ![1366](miramar-1366.png) |
| Playas del Este: a price for each band | ![360](playas-del-este-360.png) | ![1366](playas-del-este-1366.png) |
| The prices could not be read | ![360](no-prices-360.png) | ![1366](no-prices-1366.png) |
| `/transporte`: the store buttons under "Dónde funcionamos" | ![360](transporte-360.png) | ![1366](transporte-1366.png) |

## What was measured

* Sideways movement: 0 px at 320, 360, 390 and 1366 px with text at 200 %, and at 360 and 1366 px at 100 %, in both themes. A first version of the table moved the page 93 px at 320 px with text at 200 %: each row stacks now.
* Where "Pedir mi viaje" starts at 360 px, El Vedado: 636 px before, 769 px after. It was 1,118 px with the price after the introduction, so the price and the button went first.
* The price of each destination in the hub is one line at 360 and 390 px, and two at 320 px.
