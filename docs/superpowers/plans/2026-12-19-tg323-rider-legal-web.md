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
