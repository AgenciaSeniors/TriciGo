# TG-323 — Reach Terms and Privacy when Expo web cannot load the CMS

## Plan

The rider's browser profile links to About, whose two legal routes use the same
[reader](../../../apps/client/src/components/profile/LegalDocument.tsx).
The browser fallback embeds the public document, but the
[public site](../../../apps/web/next.config.ts) sends both
`frame-ancestors 'none'` and `X-Frame-Options: DENY` for all routes.
Changing those headers would affect unrelated pages. Keep them intact.

1. Render both Expo web routes with failed or absent CMS responses. Require a
   normal link to the matching public document and a way to retry the CMS.
   Verify a second failure, recovery and the existing native WebView paths.
2. Limit the fix to the browser fallback. Reuse the localized document title,
   load error and retry action. Leave the public site, consent flows, service,
   legal content and native loading logic unchanged.
3. Exercise the two destinations in Chromium with synthetic responses carrying
   the site's frame restrictions. Check the rider suite, types, lint, locale
   parity and PR gate. Record the limits separately from device QA.

## Retest

Start with a test build of the rider Expo web client. Open Profile → About
and try Terms and Privacy separately. Keep the public fallback available
through a local fixture with the frame headers from the web configuration.

1. Return 503 for the CMS GET. The error view must offer the matching
   `https://tricigo.com/terms` or `https://tricigo.com/privacy` link and a
   Retry button. Do not display an embedded page.
2. Focus the link and press Enter. Check that the document opens in its own
   tab and Retry remains available when returning to the original tab.
3. Return no row on the next CMS read, then a document with two paragraphs.
   Tap Retry twice. The link must stay after the missing row and disappear
   once the paragraphs are visible.
4. In the Android and iOS builds, confirm the native WebView still handles
   the fallback and exposes Retry on load failure. Check the button with a
   screen reader. These device checks remain pending.

## Evidence

Run `pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 riderLegalReads.screen`.
The [screen tests](../../../apps/client/src/screens/__tests__/riderLegalReads.screen.test.tsx)
use local CMS responses. At `29bd352b`, both browser tests found an iframe.
The ten existing native-path tests passed. After replacing the iframe, querying
Retry by role at `1b62e324` revealed that the control exposed no button role on
either page. The error view now names its existing pressable as a button. The
native WebView, fallback destinations and CMS calls are unchanged.

All 46 tests across the legal reader, blog, profile, profile promises,
appearance persistence and photo editor passed with the fix. Local Chromium
also loaded DOM snapshots from both versions of the two browser routes.
With simulated documents and the site's framing restrictions, Chromium
rejected both old frames. Enter on each new link opened the matching
document in a separate tab without an opener, leaving the Retry button on
the original page. The retry sequence itself ran in the screen harness.
This did not test a deployed Expo site, a real CMS or a physical device.
