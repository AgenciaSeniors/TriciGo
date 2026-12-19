# TG-322 · Read the driver’s legal documents in either theme

Driver 1.8.1 at `d9899c48`, 2026-12-19. TG-12, profile, item 13.

## Plan

A driver who saved dark mode before the theme selector was removed can
still have a navy page. Both Terms and Privacy use the same reader.
The page follows the resolved scheme but the paragraphs use a fixed
light-theme ink. Its contrast on navy is 2.54:1.

1. Render both routes with a synthetic CMS response. Check the first and
   last paragraphs against their actual background in light and dark
   mode, including the inline styles that override NativeWind classes.
   The target is 4.5:1 or higher. Confirm the dark cases fail first.
2. Use the existing matching secondary ink for the navy page, preserving
   the current light appearance. Keep the texts, theme settings, shared
   components, CMS request, browser fallback and retry behavior intact.
3. Repeat the screen suite including fallback failures and re-entry, then
   check headers, app types, lint, locales and the PR gate.

## Native follow-up

On a QA installation with the dark preference saved, open Profile →
About → Terms, then Privacy. Read the first and last paragraphs before
and after returning from the background. Compare with a default light
installation. Capture the build, system theme and screen on Android and
iOS. A simulated appearance and local test output cannot confirm device
rendering.

## Results

On Linux at 03:09 UTC, both dark cases failed against the original
reader. The two light controls and 12 existing cases passed.

```text
Driver profile → 'terms' > keeps document paragraphs readable on dark paper
Driver profile → 'privacy' > keeps document paragraphs readable on dark paper
AssertionError: #475569 on #0A0E1A: expected 2.5409935297678077 to be greater than or equal to 4.5
Tests  2 failed | 14 passed (16)
```

The rendered tests resolve NativeWind classes and inline styles for both
paragraphs. The ratios below use the foreground and paper token values.

| Scheme | Paper | Text before | Text after | Contrast before | Contrast after |
| --- | --- | --- | --- | --- | --- |
| Light | #FFFBF5 | #475569 | #475569 | 7.35:1 | 7.35:1 |
| Dark | #0A0E1A | #475569 | #B7C4CF | 2.54:1 | 10.83:1 |

Reproduce from the repository root:

```sh
pnpm --filter @tricigo/driver test driverLegalReads darkHeaders driverAbout performanceMetricContrast
```

After the change, all 40 tests in these four suites passed. These use
synthetic CMS responses, simulated appearance and a stubbed WebView.
