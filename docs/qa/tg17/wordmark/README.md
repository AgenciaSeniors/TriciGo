# TG-17 — Driver document page and public footer

Local production build, Chromium. The crops show the driver document landing
and the shared footer on the same page. The left images use commit `aab3b0ee`.
The right images show the wordmark change with the same system preference.
Widths are CSS viewport widths, not device tests.

| Location and viewport | Before | After |
| --- | --- | --- |
| Driver · 360 px · light | ![driver before, light, 360 px](360-light-driver-before.png) | ![driver after, light, 360 px](360-light-driver-after.png) |
| Footer · 360 px · light | ![footer before, light, 360 px](360-light-footer-before.png) | ![footer after, light, 360 px](360-light-footer-after.png) |
| Driver · 360 px · dark | ![driver before, dark, 360 px](360-dark-driver-before.png) | ![driver after, dark, 360 px](360-dark-driver-after.png) |
| Footer · 360 px · dark | ![footer before, dark, 360 px](360-dark-footer-before.png) | ![footer after, dark, 360 px](360-dark-footer-after.png) |
| Driver · 1366 px · light | ![driver before, light, 1366 px](1366-light-driver-before.png) | ![driver after, light, 1366 px](1366-light-driver-after.png) |
| Footer · 1366 px · light | ![footer before, light, 1366 px](1366-light-footer-before.png) | ![footer after, light, 1366 px](1366-light-footer-after.png) |
| Driver · 1366 px · dark | ![driver before, dark, 1366 px](1366-dark-driver-before.png) | ![driver after, dark, 1366 px](1366-dark-driver-after.png) |
| Footer · 1366 px · dark | ![footer before, dark, 1366 px](1366-dark-footer-before.png) | ![footer after, dark, 1366 px](1366-dark-footer-after.png) |

The same checks ran with a saved choice opposite to the system setting and
with JavaScript off. After the change only the expected image was visible in
each location, both images decoded and the driver badge stayed beside its
mark. The document never exceeded the viewport width. All 24 final crops
matched byte for byte in a second pass that also loaded the application
scripts where JavaScript was enabled. The feature flag response was local.

## Store links in the footer copy

Below are local /uber-cuba crops at the same zoom before and after underlining
the inline links. Both links share one line. Contrast with the background was
5.45:1 in light mode and 6.52:1 in dark mode. The underline distinguishes links
from adjacent text even without color. The check covered saved preferences and
system settings at both widths.

| Viewport | Before | After |
| --- | --- | --- |
| 360 px · light | ![Store links before, light, 360 px](360-light-links-before.png) | ![Store links after, light, 360 px](360-light-links-after.png) |
| 360 px · dark | ![Store links before, dark, 360 px](360-dark-links-before.png) | ![Store links after, dark, 360 px](360-dark-links-after.png) |
| 1366 px · light | ![Store links before, light, 1366 px](1366-light-links-before.png) | ![Store links after, light, 1366 px](1366-light-links-after.png) |
| 1366 px · dark | ![Store links before, dark, 1366 px](1366-dark-links-before.png) | ![Store links after, dark, 1366 px](1366-dark-links-after.png) |
