# TG-8 · Numbered intermediate stops

The shared StopMarker uses white numerals on brand orange in both modes.
At 28, 32 and 36 logical pixels in diameter, its 13–17 px numerals need
at least 4.5:1 contrast for normal text.

1. Render current and pending StopMarker variants with synthetic data in
   the stops list screen suite. Verify computed numeral contrast against
   the orange disc at all three sizes in both modes. Confirm the failure.
2. Use the brand black foreground on numbered stops only. Preserve the
   orange disc, completed check, pulse, positioning and stop semantics.
3. Rerun the list and map screen suites, type checks and scoped lint.
   On native devices, verify the readability of two numbered stops on
   both maps and in the list when the current stop changes.

The apps' routes, dispatch logic, map style, pickup marker, attribution
and services are outside this change. DOM checks cover colour contrast
only. They cannot establish native map or text rendering.
