# TG-17 · Loading terms and privacy

If the server cannot supply a document, the browser requests it again.
Until that request resolves, both pages showed only the same loading
paragraph. At base `435897fa`, the two new tests failed because there
was no heading. Chromium also exposed no status role on either route.
The original text fit within the viewport.

## Reproduction

1. In the web test environment, render each of `TermsContent` and
   `PrivacyContent` with `initialContent={null}`. Hold the mocked
   `cmsService.getContent` promise open. Check the server response and
   client render for one document heading and one loading status.
2. Resolve the promise with a synthetic CMS title and body. Check that
   the page now has one heading with the CMS title, the body text and
   no loading status. From `apps/web`, run
   `pnpm exec vitest run --maxWorkers=1 legalPagesSsr`.
3. For the screenshots, use the waiting view with the route's actual
   translated strings. Render the HTML locally with the app stylesheet,
   Montserrat Latin and theme script. Use reduced motion and set the
   root text size directly. Compare the accessibility tree of `main`,
   document width and the scroll and client widths of each heading
   and paragraph. Check text contrast against the effective background.

## Chromium checks

Both routes × Spanish, English and Portuguese × 320, 360, 390, 768
and 1366 CSS pixels × 16, 24 and 32 px root text × four theme settings
gave 360 views per revision. We checked system light and dark, plus
saved light and dark overriding the opposite system preference.
Saved and system captures for each matching theme were byte-identical.

| Check | Before | After |
| --- | ---: | ---: |
| Views with a translated level-one heading | 0 | 360 |
| Views with a status role | 0 | 360 |
| Views with horizontal overflow or clipped text | 0 | 0 |
| Minimum text contrast in light mode | 5.25:1 | 5.74:1 |
| Minimum text contrast in dark mode | 6.04:1 | 7.37:1 |

The accessibility tree now exposes the document title followed by the
loading status. The three decorative lines are hidden from assistive
technology. Server markup for both populated sample documents was
byte-identical before and after the change.

Lighthouse accessibility scored 100 on the isolated Spanish terms
view in mobile light mode before the change and in both themes on
mobile and desktop afterwards. Its score alone missed this issue.
These checks cover the isolated content, excluding site navigation,
real network timing, screen reader announcements and physical devices.

## Representative captures

| Route | Locale | Width | Root text | Theme | Before | After |
| --- | --- | ---: | ---: | --- | --- | --- |
| /terms | es | 360 | 16 px | light | [Before](terms-es-360-16-light-before.png) | [After](terms-es-360-16-light-after.png) |
| /terms | es | 360 | 16 px | dark | [Before](terms-es-360-16-dark-before.png) | [After](terms-es-360-16-dark-after.png) |
| /privacy | es | 1366 | 16 px | light | [Before](privacy-es-1366-16-light-before.png) | [After](privacy-es-1366-16-light-after.png) |
| /privacy | es | 1366 | 16 px | dark | [Before](privacy-es-1366-16-dark-before.png) | [After](privacy-es-1366-16-dark-after.png) |
| /terms | en | 360 | 32 px | light | [Before](terms-en-360-32-light-before.png) | [After](terms-en-360-32-light-after.png) |
| /terms | en | 360 | 32 px | dark | [Before](terms-en-360-32-dark-before.png) | [After](terms-en-360-32-dark-after.png) |
| /privacy | pt | 320 | 32 px | light | [Before](privacy-pt-320-32-light-before.png) | [After](privacy-pt-320-32-light-after.png) |
| /privacy | pt | 320 | 32 px | dark | [Before](privacy-pt-320-32-dark-before.png) | [After](privacy-pt-320-32-dark-after.png) |
