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
