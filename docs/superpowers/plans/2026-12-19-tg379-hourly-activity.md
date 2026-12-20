# TG-379 Accessible driver activity by hour

## Plan

1. Render the existing 24-hour grid with zero, one and two trips in different Cuban hours. Check that each hour is a named button and that opening, switching and closing details exposes the correct expanded state in Spanish, English and Portuguese.
2. Reuse the existing visible detail text for the accessible name. Give each hour a button role and expose the open state to native accessibility. Preserve the grid, timestamps, trip counts, peak ranking and screen layout.
3. Run the existing Cuba time regression, the new interaction cases, translation checks, driver types and lint. Confirm the changes are limited to the presentation component, tests and plan.

## Scope

The parent Earnings route is a money review area. The heatmap imports no services and its component and test have no sensitive review area. No amount, payout, service request or ride logic changes.

## Results

- On 5f505512 the three new language cases found zero buttons where they expected 24. The existing test for Cuba time passed.
- After the change, all four heatmap cases passed. The tests press a midnight hour with no trips, a 4pm hour with one trip and a 2pm hour with two trips. The visible detail and expanded state follow each tap, then clear together when the last button is pressed again.
- The driver Vitest run passed all 30 cases across the heatmap, Earnings, movements, tips, Home earnings parity, i18n keys and untranslated text. Scoped ESLint and the locale parity script passed.

## Device check pending

The screen tests use jsdom and synthetic timestamps. React Native 0.83.4 Pressable maps aria-expanded to the expanded accessibility state. Verify actual announcements on Android with TalkBack and iOS with VoiceOver. With a test fixture in Earnings, move focus across empty and populated hours. Check that each is announced as a button with its hour and localized count. Activate one, then another and finally the same hour again. Check the announced open state against the visible detail in Spanish, English and Portuguese.
