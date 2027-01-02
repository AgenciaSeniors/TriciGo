# TG-373 | Keep remaining minutes visible

At 360 points the progress indicator leaves at most 328 points after
padding. At double size the distance and time can exceed that width
together. The ride panel already supports vertical scrolling.

1. Render the indicator in isolation using Spanish, English and Portuguese
   ride labels. Check that the distance and minutes can wrap as separate
   items, that a missing estimate stays absent and that no text is shrunk.
2. Compare 320, 360 and 390 point wide layouts with synthetic trip data,
   at regular and doubled size. Record each label's bounds. Keep the two
   values on one line when there is room.
3. Change only the distance row layout. Preserve calculations, progress,
   the separate stops and arrival row, and the route and service behavior.
4. Repeat both checks, run related rider screens, types, lint and locale
   parity. Verify readability and scrolling on Android and iOS before release.
