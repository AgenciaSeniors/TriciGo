# TG-17 · One pair of download links for the public home page

[Point 3, reservation 13084](https://edua56621636.atlassian.net/browse/TG-17?focusedCommentId=13084) · baseline `0fd088a5`

The home page has a local passenger button component plus a second pair of links for the driver. The public service and location pages use a different component. Keep one implementation of the anchor pair and preserve all four home placements.

1. Exercise the existing default buttons and the proposed home variants. Check the actual home markup for the correct app listing, accessible name, target, rel, icons, classes and parent layout. Confirm the baseline does not support the new variants.
2. Move the home icons and link rendering into the shared StoreButtons component. Leave the driver copy in HomeClient and the existing public landing wrapper in place. Keep CSS, copy, translations, other routes and store constants unchanged.
3. Compare the rendered output and link geometry before and after at mobile and desktop widths with both explicit and system themes. Run the layout and translation tests, then verify the focus cases from [#1802](https://github.com/AgenciaSeniors/TriciGo/pull/1802) in a separate QA copy. The public blog work in #1814 stays separate.

The route and import check identified no sensitive area. No store link needs to be opened.

## Results

The shared home variant initially rendered the default wrapper and no direct white anchors, while the existing home still passed its eight-link control. Both assertions passed after consolidation. All 242 tests in seven web suites passed, including the default server layouts, contrast and untranslated text. Web TypeScript, ESLint and translation parity passed.

Chromium on loopback rendered HomeClient with the real CSS, Montserrat and local translations. Next links became plain anchors and images used inert placeholders. The eight links retained the same markup, parent classes, colors and positions across 36 cases covering es/en/pt, explicit and system light/dark, 360px with 16px or 32px root type, and 1280px with 16px root type. All 23 layout cases passed. Applying the CSS and keyboard test from #1802 at `55ec4672` to the QA copy gave 27 passes, including four focus cases. This change does not include the focus patch.

Repeat the web checks from `apps/web` with `pnpm exec vitest run --maxWorkers=1 homeStoreButtons cubaPages coverageClaims uberCubaReflow untranslatedText textContrast zoomLayout`. Follow [web QA](../../qa/web-desktop.md) for browser checks on the assembled site. Lighthouse, Safari, physical devices and the assembled site remain pending.

## Capture pairs

Each image stacks the hero, invitation card, driver card and download section in page order. Each before and after PNG pair was byte-identical. Explicit modes use the opposite system preference.

| Width | Theme | Source | Before | After |
| --- | --- | --- | --- | --- |
| 360 | light | saved | [Before](../../qa/tg17/home-store-buttons/before-360-light-saved.png) | [After](../../qa/tg17/home-store-buttons/after-360-light-saved.png) |
| 360 | light | system | [Before](../../qa/tg17/home-store-buttons/before-360-light-system.png) | [After](../../qa/tg17/home-store-buttons/after-360-light-system.png) |
| 360 | dark | saved | [Before](../../qa/tg17/home-store-buttons/before-360-dark-saved.png) | [After](../../qa/tg17/home-store-buttons/after-360-dark-saved.png) |
| 360 | dark | system | [Before](../../qa/tg17/home-store-buttons/before-360-dark-system.png) | [After](../../qa/tg17/home-store-buttons/after-360-dark-system.png) |
| 1280 | light | saved | [Before](../../qa/tg17/home-store-buttons/before-1280-light-saved.png) | [After](../../qa/tg17/home-store-buttons/after-1280-light-saved.png) |
| 1280 | light | system | [Before](../../qa/tg17/home-store-buttons/before-1280-light-system.png) | [After](../../qa/tg17/home-store-buttons/after-1280-light-system.png) |
| 1280 | dark | saved | [Before](../../qa/tg17/home-store-buttons/before-1280-dark-saved.png) | [After](../../qa/tg17/home-store-buttons/after-1280-dark-saved.png) |
| 1280 | dark | system | [Before](../../qa/tg17/home-store-buttons/before-1280-dark-system.png) | [After](../../qa/tg17/home-store-buttons/after-1280-dark-system.png) |
