# TG-17 · Profile information screens

Chrome 159.0.8154.108 for macOS with Spanish, English and Portuguese
catalogs, local Montserrat and a synthetic session. The two actual React
screens were mounted independently of the site shell. Navigation, session
and image loading used local adapters. No messages or external requests.

## Reproduction

Open About and Help after a simulated session read. In each language use
320, 360, 390, 768, 1024 and 1366 CSS pixels with the system theme,
then with the opposite saved preference. Apply 100%, 150% and 200% text.
Tab through the actions and use Space twice on the first FAQ. For About,
repeat with 200% set **before** mount, await the fonts and scroll to the
contact link. Check both edges after scrolling. Measuring immediately after
changing the font size can miss an overflow farther down the page.

The baseline is 757db753. At 320px the original address ended at x=396.69.
At 360 and 390px it also ran off screen in all three languages. The fixed
contact fits in all nine cases with the complete mail target intact. All
432 candidate layouts fit, followed the expected theme and showed exactly
one wordmark on About. Tab reached 90 visible focus targets in the Spanish
light runs. These are desktop browser and responsive emulation results.
Native readers and a deployed session are separate checks.

## Spanish screenshots

The names describe the system theme and any saved override. Identical
screenshots share a file.

| Page | Width | System | Saved | Before | After |
| --- | ---: | --- | --- | --- | --- |
| about | 360 | light | none | [Before](original-about-360-light-sys-100.png) | [After](final-about-360-light-sys-100.png) |
| about | 360 | dark | none | [Before](original-about-360-dark-sys-100.png) | [After](final-about-360-dark-sys-100.png) |
| about | 360 | dark | light | [Before](original-about-360-light-sys-100.png) | [After](final-about-360-light-sys-100.png) |
| about | 360 | light | dark | [Before](original-about-360-dark-sys-100.png) | [After](final-about-360-dark-sys-100.png) |
| about | 1366 | light | none | [Before](original-about-1366-light-sys-100.png) | [After](final-about-1366-light-sys-100.png) |
| about | 1366 | dark | none | [Before](original-about-1366-dark-sys-100.png) | [After](final-about-1366-dark-sys-100.png) |
| about | 1366 | dark | light | [Before](original-about-1366-light-sys-100.png) | [After](final-about-1366-light-sys-100.png) |
| about | 1366 | light | dark | [Before](original-about-1366-dark-sys-100.png) | [After](final-about-1366-dark-sys-100.png) |
| help | 360 | light | none | [Before](original-help-360-light-sys-100.png) | [After](final-help-360-light-sys-100.png) |
| help | 360 | dark | none | [Before](original-help-360-dark-sys-100.png) | [After](final-help-360-dark-sys-100.png) |
| help | 360 | dark | light | [Before](original-help-360-light-sys-100.png) | [After](final-help-360-light-sys-100.png) |
| help | 360 | light | dark | [Before](original-help-360-dark-sys-100.png) | [After](final-help-360-dark-sys-100.png) |
| help | 1366 | light | none | [Before](original-help-1366-light-sys-100.png) | [After](final-help-1366-light-sys-100.png) |
| help | 1366 | dark | none | [Before](original-help-1366-dark-sys-100.png) | [After](final-help-1366-dark-sys-100.png) |
| help | 1366 | dark | light | [Before](original-help-1366-light-sys-100.png) | [After](final-help-1366-light-sys-100.png) |
| help | 1366 | light | dark | [Before](original-help-1366-dark-sys-100.png) | [After](final-help-1366-dark-sys-100.png) |

## Contact at 320px and 200% text

| Before | After |
| --- | --- |
| ![Original email](orig-check-es320.png) | ![Wrapping email](profile-check-es320.png) |
