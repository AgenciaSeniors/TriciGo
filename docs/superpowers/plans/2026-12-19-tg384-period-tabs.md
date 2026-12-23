# TG-384 Driver earnings period labels

## Plan

1. Render the real period selector with local state and press Week, Month and Today. Measure each label on its own tab at every step using the shared WCAG helper. Confirm the selected surface stays brand orange and the other tabs keep their neutral surface.
2. Reuse the brand black text token for the active label. Keep the orange background, inactive colors, sizing, selection handler and all earnings calculations unchanged.
3. Run the driver interaction, related Earnings and contrast tests, language checks, scoped lint and driver types. Recheck the review areas for the final diff.

## Boundaries

The selector takes the current period and a callback. It imports no services. The Earnings route and its data hooks include money, access and dispatch review areas and are outside this change. The active and inactive color pairs are explicit inline styles shared by both themes. The other open changes to Earnings leave this selector untouched.

## Evidence

- The new test failed on 5f505512 with 3.326:1 for the selected Today label (#FFFFFF on #FF4D00).
- Brand black (#111111) on the unchanged orange gives 5.677:1. The inactive pair (#475569 on #F1F5F9) stays at 6.917:1.
- The same test passed through Today, Week, Month and back to Today. It measures all three labels against their own tab surfaces after each transition. The related driver suite passed 36 tests across eight files.

## Device validation pending

The jsdom interaction test reads explicit colors. On a 360 dp device with test data, open Earnings in light and dark mode and switch periods. Verify the selected label remains readable, only the selected tab is orange and the three labels fit. Capture both themes and check the rendered contrast on device.
