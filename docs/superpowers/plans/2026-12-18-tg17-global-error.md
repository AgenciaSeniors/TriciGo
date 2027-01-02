# TG-17 · Recovery without the root layout

The global error screen replaces the entire document. The app's provider,
translation loader and global CSS may have failed. The old screen always
uses Spanish, assumes a light background and claims a notification was
delivered even when the browser is offline.

1. Render the actual document with a synthetic error. Check the language,
   title, message, retry action, exception reporting and absence of raw
   diagnostics. Test blocked storage, invalid preferences, SSR and dark mode.
2. Share the existing guarded read of the saved language without importing
   the translation runtime. Keep one writer in webLanguage. Ship only the
   three small sets of recovery strings. Keep the default document Spanish.
3. Use the existing theme resolver, local font and explicit standalone
   colors. Keep the content usable without global styles or a network.
   Preserve Sentry capture and the reset callback.
4. Compare actual React documents in isolated Chromium, including saved
   overrides, three languages and two widths. Run tests, type checks, lint,
   parity, a production build, browser smoke and PR checks. A standalone
   render does not exercise an actual Next.js root failure in production.

## Local results

Six new tests failed on the previous screen. The invalid-language control
already passed. All 51 focused tests then passed, including language and
theme restoration and the existing font check. The full web suite passed
1,348 cases across 121 files. Type checking, translation parity and lint
passed with 19 existing lint warnings. Next generated 105 pages. Nine
routes passed browser smoke using local HTTP fixtures.

See the [isolated document checks](../../qa/tg17/global-error/README.md)
for before and after captures, contrast and limitations.
