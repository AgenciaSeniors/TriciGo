# TG-308 · TG-15 · Keep the table pager inside its card

Cloud reservation 12596 covers only the pagination footer and its tests.
The administrator preview at `/preview/data` supplies 58 synthetic rows,
starts at ten per page and imports no service. The surrounding shell uses
one rem of horizontal padding on small screens. DataTable clips overflow.
In a 360 px viewport with a 32 px root, the Next button ends at x=375 and
the card ends at x=328. The outer row can wrap but neither of its two
inner groups can break onto a new line.

1. Exercise both control groups in the shared component. Verify the layout
   contract in jsdom, next/previous boundaries, page-size reset and a list
   whose total is unknown. Reproduce clipping with compiled Tailwind styles
   in offline Chromium using a card matching the preview.
2. Let each group use multiple lines when needed and keep controls intact.
   Preserve DOM order, desktop spacing, the overflow boundary, all data
   handling, labels and loading behavior.
3. Compare card and control bounds before and after across sizes, languages,
   themes and totals. Check keyboard reachability. Run the panel suite,
   types, lint, language parity, area detection and local PR checks.

## Device follow-up

In the development preview, repeat the first, middle and final page with
large system text on a phone. Change the page size, rotate to landscape,
and confirm the page counter and both buttons remain readable and in order.
This component exercise does not validate authenticated routes or devices.

## TG-308

[Issue](https://edua56621636.atlassian.net/browse/TG-308) · [Round](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=12596)

| Before | After |
| --- | --- |
| ![Next arrow clipped at 360 px](2026-12-18-tg15-pager-before.png) | ![Next button fits below Previous](2026-12-18-tg15-pager-after.png) |

Offline Chromium 156.0.8078.79 on Linux. Render the footer to static
markup, use the panel translations with a local interpolation stub,
compile the actual panel Tailwind rules, and put the footer in the same
clipping card with 1 rem gutters. Network fonts were unavailable, so
these measurements use the system fallback. Compare the bounding boxes
of the buttons, labels, select and spans with the card boundary, and
their scroll widths with their client widths.

- The matrix covers widths 320, 360, 390 and 1366, root size 16 and 32 px,
  ES, EN and PT, both themes, and six states. The states are first, middle
  and last of 58 records, a six-digit total, unknown total and empty list.
- 90 of 288 cards clipped the Next button before the change. None clipped
  afterwards. All 48 desktop cases kept the controls on one line.
- The 360 px Spanish example moved the button's right edge from 375 to
  200 px within the 328 px boundary. At this width with the larger root,
  72 Tab transitions across the six language/theme variants followed DOM order.
- The three regression tests failed on efedcd29 without the style change.
  With the change, the four focused suites passed all 32 tests. They cover
  page-size reset, previous/next callbacks and the wrapping contract.
