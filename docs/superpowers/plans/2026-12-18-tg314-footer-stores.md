# TG-314 · Keep the download links inside the mobile footer

[TG-14, item 1](https://edua56621636.atlassian.net/browse/TG-14?focusedCommentId=12623) · [issue](https://edua56621636.atlassian.net/browse/TG-314)

## Goal and boundaries

At a 40 px root size, the download pair measures 350 px. The 40 px side padding positions its right edge at 390 px, outside a 320 or 360 px viewport. The existing 37rem grid threshold in TG-213 addresses a separate set of columns. TG-135 V40 requires the two stores to stay together when there is space and prevents the separator from occupying a line of its own.

1. Reproduce with real footer markup, Montserrat, three locales, both themes and a local feature flag. Test the narrow-size behavior before changing the existing style.
2. Use the existing site-footer container and a 9rem threshold (the pair needs 8.75rem). Stack the two full names only below that threshold and hide the visual separator there. Keep both hrefs, focus order, text size, underline and desktop display.
3. Verify the browser widths before and after. Include 320, 360, the transition, 768 and 769 px, and desktop. Test the footer, header, translations and styles. Check real mobile browsers before the release.

Changes are confined to the store row of WebFooter and its CSS, the existing screen and layout tests and the QA record. The route inventory includes the shared layout, Wordmark, storeLinks and useFeatureFlag. It returned no sensitive area. The payment badge, compliance links, operator details, authentication, feature flags and other store buttons are out of scope.

## Verification

Two new assertions failed against the original markup and styles. The isolated web suites for WebFooter, WebHeader, footerGrid, zoomLayout, webTheme and untranslatedText then passed 40/40. Web TypeScript, lint on the touched TS/TSX files and package locale checks passed.

In Chromium 156.0.8078.79 on Linux, render WebFooter with its real CSS, local Montserrat font, local images and Spanish, English or Portuguese copy. Simulate the feature flag as enabled. Use CSS widths 320, 360, 390, 412, 439, 440, 441, 600, 640, 768, 769, 900, 1024, 1025, 1150, 1280 and 1366 at 640 px height. Set the root font size to 16, 24, 32 and 40 px in each theme and wait for document.fonts.ready.

- Before the change, 12 of 408 cases needed a horizontal scroll. At widths 320 and 360 with 40 px text, the document was 390 px wide.
- Afterwards the document fit in 408 of 408 cases. Only 36 stacked the pair. At 40 px the links stacked at 439 px and returned to the same row at 440 px. At 16 px both links always remained on one line.
- In each version, each link could take focus, had an underline, and produced a single client rect (816 link checks). Neither store was opened. Screenshots show focus on App Store.

| Root text at 360 px | Before | After |
| --- | --- | --- |
| Light, 40 px | [Clipped](../../qa/tg14/footer-stores/before-light-40.png) | [Stacked](../../qa/tg14/footer-stores/after-light-40.png) |
| Dark, 40 px | [Clipped](../../qa/tg14/footer-stores/before-dark-40.png) | [Stacked](../../qa/tg14/footer-stores/after-dark-40.png) |
| Light, 16 px | [Original](../../qa/tg14/footer-stores/before-light-16.png) | [Unchanged](../../qa/tg14/footer-stores/after-light-16.png) |
| Dark, 16 px | [Original](../../qa/tg14/footer-stores/before-dark-16.png) | [Unchanged](../../qa/tg14/footer-stores/after-dark-16.png) |

Pending integrated site and physical phone checks in Android Chrome and iPhone Safari with enlarged text, keyboard navigation and screen readers.
