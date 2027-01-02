# TG-304 · Reading the cookie notice with large text

On the Spanish first visit at 360 × 640 and 32 px root text, the heading
started 242 px above the screen. Scrolling the document left it there
because the notice is fixed. The same happened in Portuguese. Now the
notice starts 16 px from the top, the heading starts at 49 px and the
notice itself scrolls through the remaining 291 px to the actions.

## How to reproduce

1. Use a fresh local session with no recorded choice. Set the viewport
   to 360 × 640 and the root font size to 32 px. Wait for Montserrat
   and the entrance animation to finish. Read from the heading down.
2. Scroll the page behind the notice. Compare the top of the heading
   with the viewport edge. Scroll inside the notice to both ends.
   Tab to the policy link and both buttons and check their bounds.
3. Simulate a failed storage write, choose essential cookies only and
   repeat the checks on the warning and its dismissal button. Try
   Portuguese at 320 × 568, where the heading used to start at −113 px.

## Results

Local Chromium 156 on Linux, compared with base `1f02fec4`. Each run
covered Spanish, English and Portuguese, the initial and failed-save states,
16, 24 and 32 px root text, and four theme configurations (system light
and dark, each with and without a saved preference for the opposite theme).
Viewport sizes were 320 × 568, 360 × 640, 390 × 844, 640 × 360, 768 × 1024
and 1366 × 768. Text enlargement here changes the root size only.

| Measurement | Before | After |
| --- | ---: | ---: |
| Notice starts above the viewport | 68/432 | 0/432 |
| Heading clipped on first visit | 40/216 | 0/216 |
| Heading clipped after a failed save | 8/216 | 0/216 |
| Policy link or action unreachable by scrolling | 0/432 | 0/432 |
| Horizontal overflow inside the notice | 0/432 | 0/432 |

At 32 px, Tab brought all 90 controls into view across 36 mobile cases
(320, 360 and 640 px wide, both system themes, both states, all locales).
Wheel scrolling reached both ends in all 36. The minimum measured text
contrast stayed at 5.74:1 in light and 6.09:1 in dark. Lighthouse
accessibility scored 100 on the Spanish prompt in both themes with
mobile and desktop presets.

These browser checks used isolated HTML captured from the rendered
component with mocked account, routing and analytics dependencies. The
fixture loaded the web stylesheet, theme script, font and translations
over loopback with a blank, scrollable background. Vitest covered the
interactive choices, blocked storage and dismissal separately. This
does not verify a full page, mobile browser chrome or a physical device.

## Screenshots

The last column shows the bottom of the notice when scrolling was needed.

| State, viewport, root size and system theme | Before | After | After scrolling |
| --- | --- | --- | --- |
| ES prompt, 360 × 640, 32 px, light | [Before](ask-es-360-32-light-before.png) | [After](ask-es-360-32-light-after.png) | [Actions](ask-es-360-32-light-after-end.png) |
| ES prompt, 360 × 640, 32 px, dark | [Before](ask-es-360-32-dark-before.png) | [After](ask-es-360-32-dark-after.png) | [Actions](ask-es-360-32-dark-after-end.png) |
| PT warning, 320 × 568, 32 px, light | [Before](failure-pt-320-32-light-before.png) | [After](failure-pt-320-32-light-after.png) | [Actions](failure-pt-320-32-light-after-end.png) |
| PT warning, 320 × 568, 32 px, dark | [Before](failure-pt-320-32-dark-before.png) | [After](failure-pt-320-32-dark-after.png) | [Actions](failure-pt-320-32-dark-after-end.png) |
| EN prompt, 640 × 360, 32 px, light | [Before](ask-en-640-32-light-before.png) | [After](ask-en-640-32-light-after.png) | [Actions](ask-en-640-32-light-after-end.png) |
| EN prompt, 640 × 360, 32 px, dark | [Before](ask-en-640-32-dark-before.png) | [After](ask-en-640-32-dark-after.png) | [Actions](ask-en-640-32-dark-after-end.png) |
| ES prompt, 360 × 640, 16 px, light | [Before](ask-es-360-16-light-before.png) | [After](ask-es-360-16-light-after.png) | — |
| ES prompt, 360 × 640, 16 px, dark | [Before](ask-es-360-16-dark-before.png) | [After](ask-es-360-16-dark-after.png) | — |
| ES prompt, 1366 × 768, 16 px, light | [Before](ask-es-1366-16-light-before.png) | [After](ask-es-1366-16-light-after.png) | — |
| ES prompt, 1366 × 768, 16 px, dark | [Before](ask-es-1366-16-dark-before.png) | [After](ask-es-1366-16-dark-after.png) | — |
