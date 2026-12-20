# TG-370 | Readable registration and delivery steps

A 360-point registration screen has four 80-point columns after padding.
The delivery search indicator has at most 90 points per column. A single
line cannot hold the localized delivery status at large type. Both hosts
already scroll vertically and leave the indicator height unconstrained.

1. Render the shared indicator with the real driver and delivery labels
   in Spanish, English and Portuguese. Check the native text props for
   line limits and font scaling. Preserve the current step semantics.
2. Let labels wrap within their columns. Align the markers at the top
   so the connectors remain level when one label needs more lines.
   Keep colors, state, routes, strings and services unchanged.
3. Compare narrow layouts at normal and doubled size, including uneven
   label heights. Run nearby screen tests, types, lint and locale parity.
   On Android and iOS, confirm the full words, marker alignment, scroll
   reachability and spoken step before release.
