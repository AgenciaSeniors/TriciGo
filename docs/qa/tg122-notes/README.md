# TG-122: the text stored with each movement

Left to right in each picture: before in light, after in light, before in dark, after in dark. "Before" is `master` at #1848 with #2068 on top. Both sides have the same invented movements.

**These are not photos of a phone.** They are the web export of each app, and the web itself, in Chromium at 360 px with an invented server. The rider's row is the one of the phone, not the one of the app's web build. A phone uses its own system font, so a line can break at another word.

| Where | 360 px |
| --- | --- |
| Rider app, TriciCoin | ![360](rider-360.webp) |
| Driver app, TriciCoin and Ganancias | ![360](driver-360.webp) |
| Web, `/wallet` | ![360](web-360.webp) |
| Text at 200 % | ![360](large-text-360.webp) |

Text at 200 % is the size and the line height of every text doubled in the apps, with the six lines that a note takes there, and a root font of 32 px on the web. Where a phone breaks the row was measured apart, with the layout engine of React Native 0.83.4: the amount goes under the title there too.
