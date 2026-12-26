# TG-10 — Keyboard focus in the web guest form with forced colors

## Goal

A keyboard user should be able to identify the name and phone fields after choosing another passenger with system high contrast enabled. Preserve the current normal-mode appearance and the distinct passenger choice buttons.

## Scope and risks

- Inspect the web guest form and the shared `.input-base` style. The ordinary focus treatment uses a border color and shadow. In forced colors the browser can suppress the shadow and replace the border with a nearly identical system color.
- Verify the keyboard cue in Chromium with synthetic, isolated guest form markup. Check both fields, forward and reverse traversal, three languages and both system schemes. Include the existing shared style on a select and verify normal colors separately. The CSS check in the screen suite cannot measure browser paint.
- If the issue is confirmed, limit the change to a visible focus outline for that CSS class under forced colors. Use system colors and preserve browser overrides. Review spacing around the outline on a narrow screen. Do not change HTML, form actions, submission, booking, tracking, identity, payment or notifications. No services or real data.
- Verify the web screen suite, type check, lint, locale parity, nearby booking tests and keyboard regressions. Check the combined CSS with any other pending change to the stylesheet.

## TG-414 reproduction and results

The web route imports access, money and dispatch services. Only the presentation rule and a test change here. The shared style is also used on public search, identity, profile, ride and wallet fields. Their logic and all service calls stay untouched.

1. In an isolated browser context, render the selected guest form with an empty name and phone, both local stylesheets and a neighboring `.input-base` select. Use a 320 px viewport, system font and no network access. Disable transitions to compare settled styles. Set Chromium's `forcedColors` to `active`, then `none`, with light and dark `colorScheme` and matching document theme.
2. Tab past both choices, through the text, telephone and select fields and onto the next control. Use Shift+Tab to revisit all three. Check `:focus-visible`, outline width, style and offset, horizontal bounds, shadow and border color. Repeat with Spanish, English and Portuguese labels. This gives 36 observations per color mode.
3. On `f60c0ff7` all 36 forced-color observations lacked an outline or shadow. The remaining one-pixel border on the name field went from black to #37336D in the light palette and white to #00B8CC in the dark palette. The contrast **between those border states** was 1.86:1 and 2.41:1 respectively. This does not measure text contrast.
4. With the fix all 36 had a two-pixel outline and two-pixel offset within the viewport. The 36 ordinary-mode observations were unchanged. The new test failed on the base with no matching forced-color rule and checks the focused guest fields against the media rule. Only the separate Chromium check measures paint.

| Palette | Before | After |
| --- | --- | --- |
| Light | ![Name field with only a thin border](../../qa/tg10-web-booking/tg414-before-light.png) | ![Name field with a distinct outer ring](../../qa/tg10-web-booking/tg414-after-light.png) |
| Dark | ![Name field with only a thin cyan border](../../qa/tg10-web-booking/tg414-before-dark.png) | ![Name field with a cyan outer ring](../../qa/tg10-web-booking/tg414-after-dark.png) |

Run from `apps/web` with `../../node_modules/.bin/vitest run --maxWorkers=1 --no-cache guestRideChoice bookRideRequested rideHelpKeyboard webTheme theme.screen disabledButtonContrast textContrast untranslatedText`. A native high-contrast check on the full page and its surrounding layout is still pending.
