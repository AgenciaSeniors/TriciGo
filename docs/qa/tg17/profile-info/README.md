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

## Saved language and integration

Use the same question identifier before and after filtering. In Spanish search
for "pago", expand payment methods, then restore Portuguese. The remaining
question must stay collapsed. With an empty search, focus payment methods,
change to English, and check focus and the answer target. Return to Spanish
and filter again. Changing search text must clear the selection.

Using the screen tests from #1932 with the answers and catalogs of #1937
and #1953, the original presentation failed the Portuguese case. The added
focus test also failed. All 40 targeted checks passed with stable IDs, including
the combined screens and profile tests. TypeScript passed on that combination.
The overlapping accordion markup still needs an integration choice. Keep
this Card and Button implementation with openId, the tests from #1932 and
the separate answer and catalog updates. Do not apply the old index-based
accordion or discard either answer update.

Safari 27.2 on macOS passed 324 local layout checks after waiting for image
decoding. Chrome Lighthouse 13.6.0 accessibility snapshots scored 100 on
both mounted screens at 360 and 1366 in light and dark themes. These are
screen fixtures. They do not measure the surrounding site or a physical phone.
The theme guard also requires explicit foreground and background on the
search field. The same inherited foreground and surface token are set there.
