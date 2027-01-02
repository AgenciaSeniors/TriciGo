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

## [TG-265](https://edua56621636.atlassian.net/browse/TG-265) · 2026-12-18 20:24 UTC

At 360 × 780 and a 32 px root font, the heading and steps on the
original page made the document 376 px wide. A 20-character code
pushed it to 474 px. The step spacing and nested horizontal padding
scaled with the root font, leaving the title and other long words
too little room. The invitation also enforced a 220 px minimum inside
a smaller card.

Limit the horizontal padding and step gap relative to the viewport.
Allow an unbroken word or invitation code to wrap when needed. Keep
the invitation minimum within its parent. The desktop page retains
its 860 px maximum. No changes to the URL, store links, copy, session
storage or referral behavior.

### Evidence

Web 0.0.1, Linux Chromium 156.0.8078.79, base `fa0d993e`. A local
Vite fixture mounted the page and both client components, with local
Montserrat, global web styles and dictionaries. It replaced Next's
Link and search parameters with an anchor and a local query reader.

- Four new Playwright cases failed on the base and passed on the fix.
  They open all five disclosures with Enter, check four download links
  and measure text against its container as well as the screen.
- A separate offline measurement covered 320, 360 and 1366 px at
  16, 24 and 32 px root sizes, light and dark themes, ES, EN and PT
  dictionaries, with and without the synthetic invitation. The page's
  static copy stays in Spanish. Measurements waited for fonts, finite
  transitions and the heading to reach its expected size.
- Document overflow fell from 30/108 to 0/108. Content outside its
  container or the viewport fell from 40/108 to 0/108. The two
  existing store link tests passed, as did web type checking, targeted
  ESLint and translation parity.

| 360 px, doubled text | Base | Local correction |
|---|---|---|
| Steps | [Light](../../qa/tg14/conductores/before-steps-light.png) | [Light](../../qa/tg14/conductores/after-steps-light.png) |
| Invitation | [Dark](../../qa/tg14/conductores/before-invite-dark.png) | [Dark](../../qa/tg14/conductores/after-invite-dark.png) |

### Integrated retest

Use the [local web build](../../qa/web-desktop.md) and run
`pnpm exec playwright test scripts/qa/web-driver-landing.test.mjs --browser=chromium --workers=1`.
Repeat with Firefox. On a phone, check the steps, both stores and the
invitation in both themes at normal and enlarged text sizes. The local
fixture did not include the shared shell, a Next build or a real device.
