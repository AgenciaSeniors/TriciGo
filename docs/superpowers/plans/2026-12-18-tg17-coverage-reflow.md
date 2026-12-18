# TG-17 · Province index with enlarged text

## Scope

Keep the Spanish /transporte index usable when the reader enlarges text.
At 360 CSS px and a 32 px root font the heading in the existing server
markup pushes the document to 465 px. The fixed 200 px minimum for the
province grid can also leave too little room for a large name on desktop.
The index uses local geography and route constants, with no API service.
Leave all URLs, metadata, copy, colors, other routes and services unchanged.

## Checks

1. Render the actual page in a test. Keep every province link and its count.
   Confirm the current styles fail the reflow assertions. Measure the title,
   grid and document in offline Chromium using the app font and stylesheet.
2. Adjust only the page's side spacing, heading and grid sizing. Keep text
   scalable and allow long words to wrap before they overflow. Use the normal
   desktop sizes as the upper bounds for spacing and heading size.
3. Repeat at 320, 360 and 1366 CSS px with 16, 24 and 32 px root fonts.
   Exercise light and dark via system settings and saved overrides. Check
   link visibility and contrast, record before/after captures and run web
   tests, type checking, lint, build and the PR gate. Distinguish isolated
   layout checks from any navigation that requires a deployed environment.

## Results

Both rendering checks failed on e98aee66 and passed after the layout
change. [Captures and measurements](../../qa/tg17/province-index/README.md)
show the 36 offline cases and the separate full-page check. The 16
destinations and counts remain unchanged. No user copy changed.
