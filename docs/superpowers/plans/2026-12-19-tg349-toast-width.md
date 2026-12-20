# TG-349 — Keep the toast accent inside a narrow window

The passenger and driver root layouts both mount the same brand toast
configuration. The library's AnimatedContainer stretches from the left to
the right edge and centers its child. A fixed 340-point box therefore
starts at −10 and ends at 330 when only 320 points are available. The
entire five-point leading accent falls outside the window.

1. Render the four configured kinds with synthetic text. Check the computed
   width limit on the actual touch target. In a separate offline Chromium
   run, render the React Native Web component with the installed
   react-native-toast-message container styles and a size-matched icon stub.
   Measure its bounding rectangle at 300, 320, 340, 360 and 390 CSS pixels.
2. Cap the box at its parent's width. Preserve the 340 × 60 dimensions
   when space permits, existing text ellipses, icon, accent, press behavior
   and colors. Leave both app layouts and their services untouched.
3. Repeat the measurements. Require every box to fit and retain its full
   width at and above 340. Run the toast and wiring suites for both apps,
   type checks, lint and locale parity.
4. Check the leading bar and touch target on Android and iPhone in a narrow
   window, then at regular width. Browser measurements are synthetic.
