# TG-313 · Driver download buttons on narrow screens

## Diagnosis

The two closing links on /conductores have 1.5rem of padding on either side.
With a 320 px viewport and 32 px root text this leaves 166 px for the label.
In Montserrat 800 the word Conductor then spans two lines in all three locales.
The earlier TG-265 fix kept the page within the viewport, so checking only its
scroll width misses this case.

## Plan

1. Render the existing page and check the padding of both closing links. Preserve
   the store destinations and translated labels. Reproduce the line break in Chromium.
2. Cap horizontal padding at 5vw while preserving its 1.5rem desktop limit. Leave
   vertical padding, typography, colors, and page layout unchanged.
3. Measure word boundaries, button bounds and page width in the three locales
   and both themes. Run the web tests, types, lint and translation checks.

Repeat the [browser checks](../../qa/tg17/driver-store/README.md) in the integrated
site and on physical phones before signing off the mobile test round.
