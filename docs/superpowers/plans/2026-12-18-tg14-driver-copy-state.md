# TG-14 · Copy confirmation on the public driver page

Reservation CLOUD17-W2 (12562) is limited to the copy button's display
state on `/conductores`. The route and imports are outside review areas.
Leave URL validation, session storage, registration, incentives, styles
and text unchanged. Use only synthetic parameters and clipboard doubles.

1. Render the invitation with an invented code and copy it successfully.
   Try another copy within two seconds, once failing and once succeeding.
   Check whether the previous success or its timer affects the newer one.
2. Update the query while keeping the invitation mounted. Exercise both
   an immediate success and a pending write that finishes after the change.
   A code never copied must have no success label.
3. If reproduced, scope feedback to the current code and attempt. Preserve
   manual copying and the two-second confirmation. Check retries, timer
   cleanup, languages, touch and desktop interaction in isolated tests.
   Run the related web tests, lint, types, translation and PR checks.

## TG-305 · Result

The card shared a single copied flag across codes. A denied retry left
the first confirmation visible. Two successes scheduled two timers,
so the first could end the second confirmation early. A write that
finished after the query changed could also mark the new code as copied.

The copy button now owns its status and timer. Its key follows the
displayed code. A pending write prevents duplicate requests for that
button. Starting another attempt clears the previous success. The timer
is canceled when the confirmation ends or the button unmounts. On error,
the code stays visible and the button returns to its original label.

### Regression tests

From `apps/web`, run

```sh
../../node_modules/.bin/vitest run driverCodeCopy driverLandingStores untranslatedText zoomLayout --maxWorkers=1
```

The five new tests failed against `db1d03bc`. All 15 tests in the
combined run passed with the change. Focused ESLint, web type checking
and translation parity also passed.

- Copy successfully, deny the next write and retry successfully.
- Copy again 1.5 seconds after a success. The second confirmation lasts
  the full two seconds, including the instant before expiry.
- Change the displayed query while mounted. Resolve the original copy
  once before and once after the change. Neither can confirm the new code.
- Repeat a press during one write and unmount after success. Expect one
  write and no active timer.

### Browser evidence

Chromium 156 on Linux rendered the real card, local CSS, font and text
from the three web dictionaries. The fixture supplied a synthetic query
and rerendered the same card on changes. Clipboard writes went to a
local double only. Each case covered a denied retry, a successful retry,
a code change, an older response arriving late and a final successful
copy of the current code. The 12 combinations of touch at 360 px or
mouse at 1366 px, light or dark mode, and Spanish, English or Portuguese
all failed before and passed after.

The following crops show QA02 after only QA01 had been copied.

| Width | Before | After |
| --- | --- | --- |
| 360 px | [Stale success](../../qa/tg14/driver-copy/before-360.png) | [Ready to copy](../../qa/tg14/driver-copy/after-360.png) |
| 1366 px | [Stale success](../../qa/tg14/driver-copy/before-1366.png) | [Ready to copy](../../qa/tg14/driver-copy/after-1366.png) |

Integrated Next.js navigation, system clipboard behavior and physical
devices remain untested. No account, registration or referral operation
was performed.
