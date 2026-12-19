# TG-352 • Reach both actions in a confirmation dialog

The current row overflows at a doubled root font and the centered panel can
start above the top of the screen. The safe initial focus and the destructive
choice must both be readable without horizontal scrolling.

1. Reproduce the isolated component with localized device confirmation labels
   and synthetic callbacks. Check narrow, short landscape and desktop windows.
   Add a layout regression in `apps/web/src/__tests__/confirmDialogLayout.test.tsx`.
2. Limit the change to styles in `apps/web/src/components/ConfirmDialog.tsx`.
   Cap the panel height to the available space, keep its content scrollable
   and allow long labels and action rows to wrap without shrinking tap targets.
3. Verify Cancel keeps initial focus, Tab brings Confirm into view, Escape
   cancels, colors retain contrast and narrow labels wrap. Run the existing
   keyboard and focus suite plus type, lint and translation checks.
4. Leave action handlers, role, order, route consumers, services and translations
   unchanged. Recheck the open corporate request branch for file overlap.

## Results

The two new component tests failed before the style change. Both pass
with it, along with all five previous dialog controls.

An offline Chromium harness mounted the real component using the device
confirmation strings, site CSS, local Montserrat and synthetic callbacks.
It never touched a session. The matrix ran Spanish, English and Portuguese
in light and dark themes for each row. A failure means the panel exceeded
the viewport, content overflowed horizontally or the focused Confirm
button was outside the viewport. Cancel had initial focus and Escape
cancelled throughout.

| Viewport | Root font | Failures before | Failures after |
| --- | ---: | ---: | ---: |
| 320 × 568 | 16 px | 0/6 | 0/6 |
| 360 × 800 | 16 px | 0/6 | 0/6 |
| 320 × 568 | 32 px | 6/6 | 0/6 |
| 360 × 800 | 32 px | 6/6 | 0/6 |
| 640 × 320 | 32 px | 6/6 | 0/6 |
| 1280 × 800 | 16 px | 0/6 | 0/6 |

The Spanish panel at 320 × 568 with a doubled root font used to start at
−253 px and end at 821 px. It now spans 13 to 555 px with internal scrolling.
A separate check caught Cancel partly outside the panel after the font
loaded. Reserving scroll margin below each button kept it visible.

The second matrix covered 36 combinations of ordinary and destructive
actions across the three languages and two themes at 320 × 568 and
640 × 320 with enlarged text and 1280 × 800 at normal size. All passed
initial focus, Tab and Shift+Tab visibility within the panel, minimum
44 × 44 button bounds, scroll access to the heading and text contrast.
The minimum measured ratio was 4.83:1. These are isolated component checks.
Integrated routes and physical devices remain untested.

## Captures

Spanish after Tab. Each saved preference against the opposite system theme
matched the corresponding system-only screenshot byte for byte.

| Viewport and theme | Before | After |
| --- | --- | --- |
| 360 light, enlarged | [Before](tg352/360-light-before.png) | [After](tg352/360-light-after.png) |
| 360 dark, enlarged | [Before](tg352/360-dark-before.png) | [After](tg352/360-dark-after.png) |
| 1280 light | [Before](tg352/1280-light-before.png) | [After](tg352/1280-light-after.png) |
| 1280 dark | [Before](tg352/1280-dark-before.png) | [After](tg352/1280-dark-after.png) |
