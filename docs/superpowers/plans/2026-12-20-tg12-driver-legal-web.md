# TG-12 · Driver Terms and Privacy on Expo web

## Goal

When the CMS has no usable document, give the driver a way to open the public
page and retry in the original tab. The rider app already handles this in
TG-323. The driver still embeds the URL in an iframe. The public site disallows
framing for all pages in `apps/web/next.config.ts`.

## Scope

Change the fallback rendering in `apps/driver/src/components/profile/DriverLegalDocument.tsx`
and exercise the Terms and Privacy routes in `driverLegalReads.screen.test.tsx`.
Keep the native WebView, document text, service reads, web headers, publishing
and rider app unchanged. The shared failure view must expose a named Retry
button in both themes. Do not add another external request on mount.

## Verification

- Use synthetic CMS reads for both routes in Spanish, English and Portuguese.
  Fail a read, return no row on retry and then recover with a bilingual row.
  Check the correct direct HTTPS destination and localized caption, a separate
  tab with no opener, no frame and no link left after recovery.
- Check the failure screen in Chromium with intercepted synthetic pages. The
  link should work by keyboard without navigating the original tab.
- Repeat the native fallback, stale callback and dark-theme checks. Run driver
  types, focused lint, untranslated text and translation key checks, locale
  parity, the shared QA log comparison and local PR gate.
- Confirm on integrated Expo web and physical Android and iOS separately.

## Results · [TG-425](https://edua56621636.atlassian.net/browse/TG-425)

Driver 1.8.1, base `757db753`. The reader tests initially failed in all six
combinations of document and language because the screen still mounted a frame.
The button role is shared with the native error state. The color of the
label on orange is covered separately by TG-399 in #1923. This change leaves
that line untouched so the two patches can be applied in either order.

In separate local Chromium checks, serve the rendered DOM from a synthetic
origin. Intercept the two public URLs and return fixture text with the site's
frame restrictions. On the base revision all six loads ended in a blocked
frame with no direct link or retry. After the change, Tab reached the link,
Enter opened the correct document in a separate tab with no opener, and Retry
remained reachable by keyboard in the original tab. These checks cover static
DOM snapshots. The screen tests exercise the live callbacks and recovery
after another failed read. No live CMS or public site was contacted.

Run from `apps/driver`:

```sh
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 driverLegalReads.screen driverAbout.screen driverTitleContrast.screen i18nKeys untranslatedText
../../node_modules/.bin/tsc --noEmit --incremental false
```
