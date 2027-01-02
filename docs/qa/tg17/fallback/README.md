# TG-17 — System dark theme with JavaScript disabled

Chromium crops of the public home page at 360 and 1366 CSS pixels. The store
buttons and corporate tile now match the scripted dark theme. The first
column of images is from the previous build at `a4d2dea5`.

| Viewport and location | Before | After |
| --- | --- | --- |
| 360 px · stores | ![stores before at 360 px](360-stores-before.png) | ![stores after at 360 px](360-stores-after.png) |
| 360 px · tile | ![tile before at 360 px](360-tile-before.png) | ![tile after at 360 px](360-tile-after.png) |
| 1366 px · stores | ![stores before at 1366 px](1366-stores-before.png) | ![stores after at 1366 px](1366-stores-after.png) |
| 1366 px · tile | ![tile before at 1366 px](1366-tile-before.png) | ![tile after at 1366 px](1366-tile-after.png) |

## Ride history status text

These are isolated badge samples rendered over the real card background with
the compiled stylesheet, without account data. The 360 px examples below
use the system setting with scripting disabled. The same colors were checked
with the script and a saved choice opposite to the system theme, at 360 and
1366 px. The foreground is measured against the badge tint composited over
the card.

| Theme | Before | After |
| --- | --- | --- |
| Light | ![light status text before](light-badges-before.png) | ![light status text after](light-badges-after.png) |
| Dark | ![dark status text before](dark-badges-before.png) | ![dark status text after](dark-badges-after.png) |

| Label | Light before | Light after | Dark before | Dark after |
| --- | ---: | ---: | ---: | ---: |
| Completed | 2.12 | 6.64 | 6.13 | 6.13 |
| Canceled | 3.39 | 5.83 | 4.03 | 5.48 |
| Disputed | 6.60 | 6.60 | 9.30 | 9.30 |
