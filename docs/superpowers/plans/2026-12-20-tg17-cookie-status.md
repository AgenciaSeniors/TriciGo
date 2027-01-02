# TG-17 · Cookie preference feedback

On the public cookies page the change button follows the current preference.
A visitor tabbing to it cannot tell which choice it changes. A failed attempt
changes the preceding text without moving focus or updating a live region.

Keep the visible text and button name intact. Connect the button to its own
status after the browser reads the choice, without pointing to a missing
element during server rendering. Keep the same polite status node while
the value changes. Do not change storage, measurement, the banner, or the
legal copy. Check the component and its existing screen suite only.

## Verification commands for the reviewer

From the repository root with dependencies installed, run

```sh
(cd apps/web && ../../node_modules/.bin/vitest run --maxWorkers=1 cookieConsent)
node scripts/check-i18n-parity.mjs
```

Check the initial description, a blocked removal, a successful retry and
another tab changing the preference. Test with the existing three languages.
Verify that keyboard focus stays on the button. Inspect the accessibility
tree in Chromium. A real screen reader is still needed for actual speech,
including whether any combination announces the changed text twice.

## Local evidence

The component used an ordinary paragraph for the message. The button had
no accessible description. With the new assertions and the original component
at `e8a153b6`, four tests failed because the description had no status role.
After mounting, the button now describes itself through the current message.
The status stays mounted during updates. The server still renders neither
the choice nor a reference to an absent element.

The isolated Chromium 156 fixture mounted the real button and storage helper
with a dictionary adapter and the global stylesheet. It used a synthetic
origin with no external requests. The rest of the site and the analytics
banner were absent. Each case started with an analytics choice in storage,
tabbed to the button and pressed Enter twice. The first removal raised a
storage error. The retry succeeded. At all three states the browser's
accessibility tree was checked against the locale text.

| Check | Original | Updated |
| --- | ---: | ---: |
| Button describes the displayed preference or failure | 0/144 | 144/144 |
| Polite status in the accessibility tree | 0/144 | 144/144 |
| Action name, keyboard focus and no horizontal overflow | 144/144 | 144/144 |

The 144 states cover three languages, two widths, two root font sizes
(16 and 32 px), light and dark modes, saved and system preferences, and
three stages. A saved theme was tested against the opposite system theme.

Spanish captures show the blocked attempt at 16 px. The accessibility
change is visible in the tree, so no visual difference is expected. Six
of eight pairs were identical. The two dark desktop pairs differed by 21
pixels apiece. Both raster variants occurred before and after the change.

| Viewport | Theme | Preference | Before | After |
| --- | --- | --- | --- | --- |
| 360 | light | system | [Before](../../qa/tg17/cookie-status/before-360-light-system.png) | [After](../../qa/tg17/cookie-status/after-360-light-system.png) |
| 360 | light | saved | [Before](../../qa/tg17/cookie-status/before-360-light-saved.png) | [After](../../qa/tg17/cookie-status/after-360-light-saved.png) |
| 360 | dark | system | [Before](../../qa/tg17/cookie-status/before-360-dark-system.png) | [After](../../qa/tg17/cookie-status/after-360-dark-system.png) |
| 360 | dark | saved | [Before](../../qa/tg17/cookie-status/before-360-dark-saved.png) | [After](../../qa/tg17/cookie-status/after-360-dark-saved.png) |
| 1366 | light | system | [Before](../../qa/tg17/cookie-status/before-1366-light-system.png) | [After](../../qa/tg17/cookie-status/after-1366-light-system.png) |
| 1366 | light | saved | [Before](../../qa/tg17/cookie-status/before-1366-light-saved.png) | [After](../../qa/tg17/cookie-status/after-1366-light-saved.png) |
| 1366 | dark | system | [Before](../../qa/tg17/cookie-status/before-1366-dark-system.png) | [After](../../qa/tg17/cookie-status/after-1366-dark-system.png) |
| 1366 | dark | saved | [Before](../../qa/tg17/cookie-status/before-1366-dark-saved.png) | [After](../../qa/tg17/cookie-status/after-1366-dark-saved.png) |
