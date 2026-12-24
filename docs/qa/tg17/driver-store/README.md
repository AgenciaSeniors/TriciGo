# TG-313 · Closing store links on /conductores

At a 320 px viewport with a 32 px root font the old buttons left 166 px for
their labels. The last letter of Conductor moved onto the next line. The new
buttons reserve 16 px per side instead of 48 px and leave 230 px for the label.

| Before | After |
| --- | --- |
| ![The final r moves to the next line](before-es-320-light.png) | ![Both labels keep Conductor intact](after-es-320-light.png) |

## Browser checks

Render the page body locally with the real closing links, locale data, global
CSS and Montserrat Latin. Use an empty referral state. Stub navigation and
structured data. Keep the browser offline and do not follow any links.

Compare 320, 360, 390, 768 and 1366 px viewports with 16, 24 and 32 px root
text, both themes, and Spanish, English and Portuguese labels. After loading
Montserrat, check the computed size and weight. For each word in both closing
links, select its text with a DOM Range and check that getClientRects returns a
single rectangle. Check page width and that each label fits inside its link.

Chromium 156 on Linux, 90 cases per version. Both buttons split Conductor in
six cases before the fix (320 px, 32 px root, every language and theme).
No words split after the fix. Neither version overflowed horizontally. Both
labels and hrefs remained unchanged and desktop measurements matched.

This covered the isolated route body. Repeat with the full page on Android
and iPhone with large text and confirm that each app name remains readable.
