# TG-342 | Driver About description contrast

[Issue](https://edua56621636.atlassian.net/browse/TG-342) from TG-12 item 13.
Driver 1.8.1, base `6f4e9bf2`. A driver who saved dark mode before the
theme selector was removed can still see a fixed white description card
under secondary text styled for a dark background.

1. Extend the driver screen contrast tests. Mount About with the app's
   theme sync, resolve the compiled NativeWind foreground against the
   actual card, and require 4.5 to 1 for normal text. Exercise light and dark
   saved preferences on light and dark phones.
2. Use the existing driver page palette for the card when dark. Preserve
   the light card, typography, version, links and all shared components.
3. Check existing locale, navigation and contrast controls, then verify
   types, lint and locale parity. Record the device retest in the QA log.

## Screen measurements

From `apps/driver` run
`pnpm exec vitest run driverAboutContrast.screen.test.tsx -t 'About description'`.
The real About route runs in jsdom with a simulated phone appearance.
The test reads the rendered paragraph and resolves NativeWind classes and
inline styles through its ancestors. Results were identical on simulated
light and dark phones.

| App preference | Text | Original card | Proposed card | Contrast before | Contrast after |
| --- | --- | --- | --- | ---: | ---: |
| Light | #525252 | #FFFFFF | #FFFFFF | 7.81 | 7.81 |
| Dark | #A3A3A3 | #FFFFFF | #11172A | 2.52 | 7.06 |

The dark cases failed on the fixed light background. The new card uses
`palette.bg.elev1` and the matching dark border. It retains the original
light border. All four combinations pass the contrast threshold. The test
does not establish physical display quality. Capture Android and iPhone
results separately using the QA steps.
