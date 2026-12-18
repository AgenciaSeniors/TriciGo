# TG-17 · Reading the 404 page with enlarged text

## Scope

The Spanish 404 heading pushes the document to 499 CSS px at a
360 px viewport and a 32 px root font. The word "encontramos" is wider
than the page's text area. Check the same title in Portuguese and
the English controls before choosing the final bounds.

Only change the layout in NotFoundContent. Keep the existing labels,
destinations, theme colors and language hydration behavior. Leave all
metadata, status codes, shared header and CSS, blog and service pages
alone. The component imports Link and the web translation hook and
does not call an app service. No review area matched.

## Steps

1. Add a failing regression to notFoundPage.test.tsx and exercise the
   actual localized component with offline Chromium and the local font.
   Check width, text overflow, focus order and text contrast.
2. Bound the side gutters and heading size. Retain rem scaling within
   the responsive range and at its minimum. Ensure a long word still
   has a wrapping opportunity instead of being clipped.
3. Repeat at 320, 360 and 1366 px with 16, 24 and 32 px root fonts.
   Cover all three languages, light and dark, with both system and
   saved themes. Verify rendering on a compiled local unknown route,
   run web tests, lint, types, translations and smoke checks, and record
   remaining limitations for real devices and the shared header.

## Results

The layout regression failed on the previous 1.5rem gutters. The 404 and
hydration suites now pass all 24 tests. The [browser evidence](../../qa/tg17/not-found/README.md)
covers both components at 108 settings each, six Lighthouse runs on the
updated component, and 27 full route checks on the compiled local build.
The shared header still needs separate work.
