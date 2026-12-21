# TG-17 mobile notification badge

The signed-in mobile menu uses a flex link with a translated label, a gap and an unread count. At 320 CSS px with 200% text, the Spanish label and a nonzero badge could exceed the link even though the document had no horizontal scroll. A second problem affected the digits at large text sizes. The font grows in rem while the original 18 px badge height stays fixed.

The menu now wraps when a row runs out of space. The badge keeps its natural width and a single line of digits. Its minimum height follows the text size, and vertical margins leave room for the 115% pulse on a separate line. The rules apply only to the notifications link inside the mobile menu. Desktop naming, session behavior and focus after live updates are separate work.

## Reproduction

Baseline `757db753eb238a9b4182af479222f184b8bc2e11`. Chrome 159.0.8154.108 headless on macOS 27.2.1, with emulated CSS viewports and device scale factor 1. These are local browser measurements. They do not provide physical device or screen reader coverage.

1. Mount WebHeader, globals.css, local Montserrat and real locale strings in a local page with synthetic authentication and notification events. Enable the recharge link. Use a pathname adapter to switch between Home and Notifications. No external page requests.
2. Set a 320 × 568 viewport, Spanish, 32 px root text, dark theme, 12 unread. Open the phone menu, focus Notifications and scroll it into view. The displayed count should be `9+`.
3. Read the link and badge rectangles with getBoundingClientRect. Use DOM ranges for the label and digits. On both axes check that the link contains each range and the badge, and the badge contains its digits. Check for text overlap and horizontal scroll. Repeat with reduced motion and at the pulse maximum by pausing badgePulse at 1000 ms of its 2000 ms cycle.
4. Repeat with the matrix below. The measured font faces were Montserrat Medium or SemiBold for the link and Montserrat Bold for the digits.

| Before | After |
| --- | --- |
| ![Spanish, dark, 320 px, 200% text, active notifications, pulse at maximum before wrapping](before.png) | ![Same browser settings with the badge inside the wrapped link](after.png) |

## Measurements

Each run used 320×568, 360×800, 390×844, 768×1024, 1024×768, 1366×768 and 1920×1080 CSS px. Each viewport was tested with ES, EN and PT, 100%, 150% and 200% root text, Home and Notifications, 0, 1, 9, 10 and 12 unread, system light and saved dark, and both motion settings. The size container can switch a wide viewport to the mobile menu as text grows. The active layout was detected for each measurement.

At 320×568 with 200% Spanish text, the right edge of the link was x288. The original badge reached x298.31 from Home and x302.56 on the active route with reduced motion. At peak on the active route it reached x303.91, and the range of the digits ended at x307.27. With wrapping, at peak the badge lies within x45.61–82.22 and y356.51–389.63. The enclosing link spans x32–288 and y302.80–390.34.

| Local browser check | Before | After |
| --- | ---: | ---: |
| Mobile layouts with the digit range outside the badge | 576 / 1,800 | 0 / 1,800 |
| Mobile layouts with the badge outside its link | 32 / 1,800 | 0 / 1,800 |
| Mobile layouts with the digit range outside its link | 32 / 1,800 | 0 / 1,800 |

These categories overlap. All 720 desktop samples and all 504 zero-count samples were identical between runs. The desktop badge is deliberately raised. In both runs the desktop digit range extended vertically beyond the badge in 288 samples at 150% or 200% text. This is a separate baseline observation about DOM range geometry, not proof of clipped glyphs. At 320 px and 12 unread, 24 sampled mobile accessibility names and font results also matched the baseline. The fixture made no external page requests and reported no uncaught runtime exceptions.

## Local checks

Run from the repository root with the workspace dependencies available.

```sh
node scripts/check-i18n-parity.mjs
cd apps/web
../../node_modules/.bin/vitest run --maxWorkers=1 --no-cache zoomLayout webHeader.screen
../../node_modules/.bin/tsc --noEmit --incremental false
../../node_modules/.bin/eslint . --config ../../tools/lint-rules.config.mjs
```

Both new zoomLayout assertions failed before the stylesheet change. After the change the two test files passed 31/31. TypeScript and translation parity passed. Web ESLint had zero errors and 20 warnings in unrelated files.
