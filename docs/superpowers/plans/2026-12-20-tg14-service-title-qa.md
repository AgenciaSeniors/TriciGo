# TG-14 — Service titles in public browser checks

[Point 11, reservation](https://edua56621636.atlassian.net/browse/TG-14?focusedCommentId=13669)

## Plan

1. Build the current web app locally, with production traffic disabled and no live CMS or fare data. Run the existing Playwright spec against the four service routes at 360 and 1366 CSS pixels. Capture the actual titles and compare them to the service metadata and the layout template.
2. Change only the stale independent expectations in scripts/qa/web-desktop.spec.mjs. Keep the heading, canonical, navigation, theme, error and layout checks. Do not read the expected value from the page or import production content into the test.
3. Repeat all four services in each system and saved theme combination at both widths. Prove the check rejects the generic home title and swapped service titles. Leave the blog fixture, product code, translations and related branches untouched.

## Cause

The service content update in #1543 (`12f356e8`) removed the unconfirmed electric-vehicle claim and renamed the motorcycle page. The browser test from #1561 still required both old terms. The metadata builder in `apps/web/src/components/ServiceLanding.tsx` uses the service's `metaTitle` and the root template appends the brand. The home title mentions both vehicles, so accepting the vehicle name anywhere would hide inherited metadata.

| Path | Earlier title before the brand | Current title before the brand |
| --- | --- | --- |
| /triciclo | Triciclo eléctrico en Cuba: pídelo en la app | Triciclo en Cuba: pídelo en la app |
| /moto | Moto y mototaxi en Cuba: pide tu motorina | Moto en Cuba: pide tu motorina en la app |

The two patterns now require the matching service topic at the start, descriptive copy and the brand at the end. They allow wording changes in the middle. The independent expectations for /auto and /mensajeria already match the correct titles.

## Verification commands for the reviewer

Use the loopback server in [the desktop test guide](../../qa/web-desktop.md). The local run used Chromium 156, Next.js 15.5.29 on Linux, a synthetic backend URL on loopback and no live CMS or fare data. No credentials are needed to check the fallback service pages. The local Playwright configuration set the path to Chromium and blocked external host resolution.

```sh
git diff 12f356e8^ 12f356e8 -- apps/web/src/lib/services-content.ts | grep metaTitle
node --check scripts/qa/web-desktop.spec.mjs
for width in 360 1366; do
  WEB_QA_WIDTH="$width" pnpm exec playwright test scripts/qa/web-desktop.spec.mjs \
    --browser=chromium --fully-parallel --workers=2 --grep '/(triciclo|moto|auto|mensajeria)$'
done
```

For negative controls, use a disposable copy of the spec. Just before the original `toHaveTitle` assertion in `checkLayout`, wait for load and assign one of these values to `document.title` in the page. Keep the expected title, URL, heading and canonical unchanged. Repeat on /triciclo and /moto in system light without a saved preference. Each visit must fail at the title assertion and report the injected value.

- The real home title, “TriciGo: app de transporte en triciclo, moto y auto”.
- The complete current title of the opposite service, including the brand.
- The generic fallback “Servicio | TriciGo”.
- Only the vehicle and brand, “Triciclo | TriciGo” or “Moto | TriciGo”.

## Results on 757db753

The local build generated 105 pages. The unchanged browser spec failed both updated topics on this build at 1366px in system light without a saved preference. The two other services passed. Chromium reported “Triciclo en Cuba: pídelo en la app | TriciGo” and “Moto en Cuba: pide tu motorina en la app | TriciGo”.

After the assertion update, all four services passed in each system and saved preference combination, 16 visits at 360px and 16 at 1366px. All 84 tests in seoTitles, cubaPages, pageMetadata and publicCopy passed as well. These results cover the local service pages. They do not exercise the live backend, blog content, Firefox or physical devices.

All eight negative visits failed at the expected title assertion with the injected title. An initial attempt with a shortened timeout stopped at the URL assertion for one generic-title case. Only the repeat using the standard assertion timeout counted for that pair.
