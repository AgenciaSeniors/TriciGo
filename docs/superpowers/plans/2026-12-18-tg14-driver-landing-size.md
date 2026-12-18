# TG-14 · Check the driver landing page at larger text sizes

## Scope

Exercise the public page at `/conductores` (item 1). Verify the download
links, onboarding cards, benefits, disclosures and optional invitation
on narrow screens. The page uses fixed minimum widths inside rem-based
padding, which may leave too little space when the root font grows.

Keep the text, store URLs, invitation logic, structured data, theme and
global layout unchanged. The route, client components and screen test
are outside review areas. The JSON-LD serializer maps to access and is
outside this change. No network calls or real invitation codes.

## Steps

1. In offline Chromium, render the actual components with local Montserrat,
   the web stylesheet and local dictionaries. Compare normal and enlarged
   root text at 320, 360 and 1366 px in both themes. Use both a plain URL
   and a maximum-length synthetic invitation. Check open answers too.
2. Record a failing browser assertion, a screenshot and the affected
   dimensions before editing the page. Add a targeted regression check.
3. Limit changes to the local constraints responsible for each overflow.
   Verify the matrix again, including card text, links, referral display
   and navigation by keyboard. Keep ordinary desktop widths stable.
4. Run web screen tests, focused lint, types and translation parity.
   Device, Safari and production checks remain outside local coverage.
