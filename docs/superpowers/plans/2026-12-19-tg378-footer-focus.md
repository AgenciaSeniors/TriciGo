# TG-378 · Keep the keyboard outline inside the viewport

## Plan

1. Reproduce in Chromium with the production stylesheet. Position the bottom of a footer link one pixel inside the viewport. Press Tab and measure the outside edge of the actual focus ring. Repeat backwards at the top edge.
2. Give footer grid links a small block-axis scroll margin. Keep document flow, focus appearance, markup, destinations, Tab order and other anchors unchanged.
3. Compare the same checks in normal and forced colors. Exercise the rendered footer at a 360 px width with normal and enlarged text and at desktop width. Check the standalone diff and the combination with #1802 (home focus colors) and #1831 (current page).

The release risk is an unnecessary scroll. Check standalone views and controls for stable geometry and keyboard order. Keep full browser and device rounds under TG-14.

## Reproduction and evidence

With Chromium available to Playwright, run `node --test scripts/qa/footer-focus-scroll.test.mjs`. To select a local browser, set `CHROMIUM_EXECUTABLE_PATH` to its executable. The fixture reads the actual stylesheet and positions a footer link just inside the viewport. Disabling smooth scrolling in this fixture makes the measurement synchronous. With the original CSS the bottom edge assertion failed in both color modes. A 6 px block margin covers the 2 px outline, its 2 px offset and fractional rounding, without changing the link box. Both modes passed, including Shift+Tab back to the previous link.

For the second check, render WebFooter with the web stylesheet, bundled font, logos and Spanish, English and Portuguese dictionaries. Use an isolated pathname adapter, a simulated flag and local images. Start before the footer at /blog/. Use Tab through the 22 links and Shift+Tab back. Measure the 13 public destinations on the way forward after scrolling. Test widths of 360 and 1366 at 16 px root size plus 360 at 32 px. Use light and dark colors, with and without emulated forced colors. At 360 × 850 with 32 px text, the lower edge of Moto reached 849.9 px on the original page. Its outline extended beyond the viewport. The text and action were still available.

| Before | After |
| --- | --- |
| ![Bottom of the outline outside the viewport](tg378/before.png) | ![Entire outline visible](tg378/after.png) |

The captures use the standalone footer in Chromium 156 with forced colors. They do not establish integrated navigation or native device behavior.

In both the standalone and combined runs, 12 of 36 configurations clipped at least one outline before the change. All 36 configurations passed after the change. The order remained unchanged in all runs.
