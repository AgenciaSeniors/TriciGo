# TG-7 · Driver About page edges

## Goal and acceptance

The driver About page paints its paper inside a padded Screen. This leaves
the outer gutters on another surface. A 20 pt margin on the parent alone
(as proposed by #1609) still leaves the strips. Make the full content view
own the profile header paper, a single 20 pt horizontal inset and the
14 pt title offset from TG-104 D26. Keep the shared ProfileScreenHeader,
Midnight Ember card and text tokens, the existing phone scheme hook, one bottom inset, all three destinations
and the missing-version fallback.

Change only apps/driver/app/profile/about.tsx and driver About screen
tests. The main risk is a double inset after #1609. Compare the outer
page, the header and the last link in light and dark with and without
safe-area insets. Confirm the existing title and description contrast
and the translated destinations. No changes to the shared theme,
header, navigation, services, dependencies or app configuration.

## Verification commands for the reviewer

From apps/driver with workspace dependencies installed, run
`../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 driverAbout darkHeaders`.
Compare with the layout tests copied onto 757db753. Repeat on an isolated
tree incorporating #1609 and inspect the page on small Android and iOS
screens with enlarged text before final visual sign-off.

## Visual evidence

The screen harness rendered About with synthetic data. Chromium replayed
its DOM, the driver Tailwind utilities at a 14 px root, bundled fonts
and the app icon offline. The safe area stub drops its classes, so the
fixture supplied Screen's outer background. The version, icon glyphs,
line wrapping and scaling are illustrative. These are layout comparisons,
not native screenshots.

| 360 px | Base 757db753 | This change | With #1609 shared components |
| --- | --- | --- | --- |
| Light | [Before](../../qa/tg7-driver-about/before-light.png) | [After](../../qa/tg7-driver-about/after-light.png) | [Combined](../../qa/tg7-driver-about/candidate-light.png) |
| Dark | [Before](../../qa/tg7-driver-about/before-dark.png) | [After](../../qa/tg7-driver-about/after-dark.png) | [Combined](../../qa/tg7-driver-about/candidate-dark.png) |

Both themes at 320, 360 and 390 px, with text at 100% and 200%, measured
14 px at each side before and 20 px after. The header row started 14 px
below the safe area. A separate local check applied the packages from
#1609 at 4e4dc46e to the test checkout and repeated the measurements.
Both runs kept the same page color required by the driver header tests.
Only the shared header proposal supplies Bricolage and the 44 pt circle.
