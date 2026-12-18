# TG-17 · Reading the four service pages on a narrow screen

The server component ServiceLanding renders /moto, /auto, /triciclo and
/mensajeria. Scope this check to its content. Keep the store buttons,
site chrome, copy, structured data, destinations and guide visibility intact.

1. Render all four pages with local images, the theme bootstrap, the
   shipped font and global styles. Check text rectangles, document width,
   and links against card bounds at 320, 360 and 1366 CSS pixels. Test
   root font sizes of 16, 24 and 32 pixels in both themes.
2. If overflow is confirmed, add failing regression tests for those
   cases. Keep changes local and support text enlargement and natural
   wrapping. Never hide horizontal overflow to pass a width check.
3. Repeat with system preferences and saved overrides. Check keyboard
   navigation, contrast and Lighthouse accessibility. Verify the compiled
   routes with synthetic data and run the web checks. Document any
   failures outside this component separately.

## Reproduction and scope

At 360px with a 32px root, the heading on /mensajeria extended the
document to 466px. The 2.25rem heading was a flex item whose minimum
width came from its longest word. The fixed 150px column minimum also
left room for two columns at 390px with a 24px root, pushing the labels
of related services outside their cards. The download panel's 2rem
padding on each side left too little space for its own heading at 320px.

The heading now uses the coverage page's scalable range. Long words
can break when needed. Page and panel gutters are bounded by the
viewport and the card minimum grows with text up to the available
width. The renderer produces identical markup with inline styles
removed for all four pages, including both JSON-LD blocks and the guide
links. The shared store buttons proposed in #1559 are separate from
these changes.

## Isolated checks

Use React server markup with all four guides listed as published and
the local vehicle images in place of optimized image requests. Load
globals.css, Montserrat Latin and the theme bootstrap. For each route
use 320, 360, 390, 768 and 1366px viewports with root sizes of 16, 24
and 32px. For each theme try a matching system theme, then a stored
preference with the opposite system theme. These root sizes simulate
text enlargement independently of browser zoom.

After fonts load, compare document width to viewport width and text
node rectangles to the viewport. Separately compare the related service
labels with each link's border box. Use Tab through every link at 360px
and a 32px root with each system theme. Check focus outlines and link
order without navigating. Measure each text color against its closest
opaque background in both themes.

| Chromium check | Before | After |
| --- | --- | --- |
| Content overflows the viewport | 56 of 240 | 0 of 240 |
| A label spills out of a card | 52 of 240 | 0 of 240 |
| Minimum text contrast | 5.25 to 1 | 5.25 to 1 |
| Tab order and focus outlines | 8 of 8 | 8 of 8 |

[Before and after screenshots](../../qa/tg17/services/README.md).

The eight new checks in serviceReflow.test.tsx fail on the prior
renderer. Together with cubaPages.test.tsx all 20 checks pass.

Lighthouse 12.8.2 scored the isolated /mensajeria content 99/100 for
accessibility in Chromium 156, on mobile and desktop in both themes.
It flagged the existing image alternatives repeating the visible labels
of the three related services. This layout change preserves all labels.
